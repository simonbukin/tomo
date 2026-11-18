//! Binary pane frames on the line between two daemons. See docs/machines.md, "The line".
//!
//! A frame is `tag | u32 length | body`, big-endian. The body of a `RAW` frame is the payload. The body of a `ZSTD`
//! frame is the payload through the zstd stream of the line, flushed at the end of the frame. The payload is
//! `u8 id length | pane id | u64 offset | output bytes`. A JSON line never starts with a tag byte, so one reader
//! takes both.

use std::io::{self, Write};
use std::sync::Arc;
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncReadExt};

pub const RAW: u8 = 0x00;
pub const ZSTD: u8 = 0x01;
const ZSTD_LEVEL: i32 = 3;
/// The holder reads at most 64 KiB at a time, and a paint is a few MiB at most. A larger frame is a broken line.
const MAX_BODY: usize = 64 << 20;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PaneBytes {
    pub pane_id: String,
    pub offset: u64,
    pub bytes: Arc<[u8]>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Packing {
    Raw,
    Zstd,
}

fn payload(p: &PaneBytes) -> Option<Vec<u8>> {
    let id_len = u8::try_from(p.pane_id.len()).ok()?;
    Some([&[id_len][..], p.pane_id.as_bytes(), &p.offset.to_be_bytes(), &p.bytes].concat())
}

fn parse(payload: &[u8]) -> Option<PaneBytes> {
    let (&id_len, rest) = payload.split_first()?;
    let (id, rest) = rest.split_at_checked(usize::from(id_len))?;
    let (offset, bytes) = rest.split_at_checked(8)?;
    Some(PaneBytes { pane_id: std::str::from_utf8(id).ok()?.to_string(), offset: u64::from_be_bytes(offset.try_into().ok()?), bytes: bytes.into() })
}

fn invalid(what: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, what.to_string())
}

/// The sending end of one line. With zstd, one stream carries all frames, so a prompt or a redraw that repeats
/// costs little.
pub struct Packer {
    zstd: Option<zstd::stream::write::Encoder<'static, Vec<u8>>>,
}

impl Packer {
    pub fn new(packing: Packing) -> io::Result<Self> {
        let zstd = match packing {
            Packing::Raw => None,
            Packing::Zstd => Some(zstd::stream::write::Encoder::new(Vec::new(), ZSTD_LEVEL)?),
        };
        Ok(Packer { zstd })
    }

    /// `None` for a pane id that is longer than 255 bytes: its output goes as JSON.
    pub fn frame(&mut self, p: &PaneBytes) -> io::Result<Option<Vec<u8>>> {
        let Some(payload) = payload(p) else { return Ok(None) };
        let (tag, body) = match self.zstd.as_mut() {
            None => (RAW, payload),
            Some(zstd) => {
                zstd.write_all(&payload)?;
                zstd.flush()?;
                (ZSTD, std::mem::take(zstd.get_mut()))
            }
        };
        let len = u32::try_from(body.len()).map_err(|_| invalid("a pane frame larger than 4 GiB"))?;
        Ok(Some([&[tag][..], &len.to_be_bytes(), &body].concat()))
    }
}

/// The receiving end of one line.
pub struct Unpacker {
    zstd: zstd::stream::write::Decoder<'static, Vec<u8>>,
}

impl Unpacker {
    pub fn new() -> io::Result<Self> {
        Ok(Unpacker { zstd: zstd::stream::write::Decoder::new(Vec::new())? })
    }

    pub fn open(&mut self, tag: u8, body: &[u8]) -> io::Result<PaneBytes> {
        let payload = match tag {
            RAW => body.to_vec(),
            _ => {
                self.zstd.write_all(body)?;
                self.zstd.flush()?;
                std::mem::take(self.zstd.get_mut())
            }
        };
        parse(&payload).ok_or_else(|| invalid("a pane frame that this Tomo cannot read"))
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum Item {
    Line(String),
    Frame { tag: u8, body: Vec<u8> },
}

/// The next JSON line or binary frame, or `None` at the end. A line loses its `\n` or `\r\n`, as with
/// `AsyncBufReadExt::lines`. A line that is not UTF-8, such as a banner, comes through lossy.
pub async fn next_item<R: AsyncBufRead + Unpin>(r: &mut R) -> io::Result<Option<Item>> {
    let first = match r.fill_buf().await?.first() {
        None => return Ok(None),
        Some(&b) => b,
    };
    if first == RAW || first == ZSTD {
        let mut head = [0u8; 5];
        r.read_exact(&mut head).await?;
        let len = u32::from_be_bytes([head[1], head[2], head[3], head[4]]) as usize;
        if len > MAX_BODY {
            return Err(invalid("a pane frame larger than the limit"));
        }
        let mut body = vec![0; len];
        r.read_exact(&mut body).await?;
        return Ok(Some(Item::Frame { tag: first, body }));
    }
    let mut line = Vec::new();
    r.read_until(b'\n', &mut line).await?;
    let end = line.strip_suffix(b"\r\n").or_else(|| line.strip_suffix(b"\n")).map_or(line.len(), <[u8]>::len);
    line.truncate(end);
    Ok(Some(Item::Line(String::from_utf8_lossy(&line).into_owned())))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn output(pane_id: &str, offset: u64, bytes: &[u8]) -> PaneBytes {
        PaneBytes { pane_id: pane_id.into(), offset, bytes: bytes.into() }
    }

    async fn read_all(wire: Vec<u8>) -> Vec<Item> {
        let mut r = tokio::io::BufReader::new(&wire[..]);
        let mut items = Vec::new();
        while let Some(item) = next_item(&mut r).await.unwrap() {
            items.push(item);
        }
        items
    }

    #[tokio::test]
    async fn json_lines_and_frames_of_both_kinds_share_one_line_and_come_back_the_same() {
        for packing in [Packing::Raw, Packing::Zstd] {
            let mut packer = Packer::new(packing).unwrap();
            let sent = [output("83e9a1b2c3d4", 7, b"$ ls\r\n"), output("83e9a1b2c3d4", 13, &[0u8, 1, 255, b'\n']), output("p", 99, b"")];
            let mut wire = b"Welcome to the box\r\n{\"id\":1}\n".to_vec();
            for p in &sent {
                wire.extend(packer.frame(p).unwrap().unwrap());
                wire.extend(b"{\"seq\":0}\n");
            }
            let items = read_all(wire).await;
            assert_eq!(items[..2], [Item::Line("Welcome to the box".into()), Item::Line("{\"id\":1}".into())]);
            let mut unpacker = Unpacker::new().unwrap();
            let got: Vec<PaneBytes> = items[2..]
                .iter()
                .filter_map(|item| match item {
                    Item::Frame { tag, body } => Some(unpacker.open(*tag, body).unwrap()),
                    Item::Line(line) => {
                        assert_eq!(line, "{\"seq\":0}");
                        None
                    }
                })
                .collect();
            assert_eq!(got, sent, "{packing:?}");
        }
    }

    #[test]
    fn the_zstd_stream_makes_a_repeated_screen_cheap() {
        let mut packer = Packer::new(Packing::Zstd).unwrap();
        let screen: Vec<u8> = (0..200).flat_map(|i| format!("line {i} of a screen that repeats\r\n").into_bytes()).collect();
        let first = packer.frame(&output("p", 0, &screen)).unwrap().unwrap().len();
        let again = packer.frame(&output("p", 1, &screen)).unwrap().unwrap().len();
        assert!(first < screen.len() / 3, "{first}");
        assert!(again < 64, "the second copy refers back to the first: {again}");
    }

    #[test]
    fn a_pane_id_longer_than_its_length_byte_does_not_fit_a_frame() {
        assert!(Packer::new(Packing::Raw).unwrap().frame(&output(&"x".repeat(256), 0, b"a")).unwrap().is_none());
    }

    #[tokio::test]
    async fn a_frame_that_claims_more_than_the_limit_is_an_error() {
        let wire = [&[RAW][..], &u32::MAX.to_be_bytes()].concat();
        assert!(next_item(&mut tokio::io::BufReader::new(&wire[..])).await.is_err());
    }
}
