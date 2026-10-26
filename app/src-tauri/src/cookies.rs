use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2_foundation::{
    ns_string, NSDate, NSHTTPCookie, NSHTTPCookieDomain, NSHTTPCookieExpires, NSHTTPCookieName, NSHTTPCookiePath, NSHTTPCookiePropertyKey, NSHTTPCookieSameSiteLax, NSHTTPCookieSameSitePolicy,
    NSHTTPCookieSameSiteStrict, NSHTTPCookieSecure, NSHTTPCookieValue, NSMutableDictionary, NSString,
};
use objc2_web_kit::WKWebView;
use serde::Serialize;
use std::cell::Cell;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::rc::Rc;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Webview};

struct Browser {
    name: &'static str,
    dir: &'static str,
    keychain: &'static str,
}

const BROWSERS: [Browser; 6] = [
    Browser { name: "Chrome", dir: "Google/Chrome", keychain: "Chrome Safe Storage" },
    Browser { name: "Arc", dir: "Arc/User Data", keychain: "Arc Safe Storage" },
    Browser { name: "Brave", dir: "BraveSoftware/Brave-Browser", keychain: "Brave Safe Storage" },
    Browser { name: "Edge", dir: "Microsoft Edge", keychain: "Microsoft Edge Safe Storage" },
    Browser { name: "Chromium", dir: "Chromium", keychain: "Chromium Safe Storage" },
    Browser { name: "Helium", dir: "net.imput.helium", keychain: "Helium Storage Key" },
];

/// Seconds from 1601-01-01, the epoch of Chromium time, to 1970-01-01.
/// <https://source.chromium.org/chromium/chromium/src/+/main:base/time/time.h>
const WINDOWS_TO_UNIX_SECS: i64 = 11_644_473_600;

#[derive(Serialize)]
pub struct Imported {
    browser: &'static str,
    profile: String,
    count: usize,
}

struct Store {
    browser: &'static Browser,
    profile: String,
    path: PathBuf,
}

struct Row {
    host: String,
    name: String,
    encrypted: Vec<u8>,
    path: String,
    expires_us: i64,
    secure: bool,
    http_only: bool,
    same_site: i64,
}

#[link(name = "System", kind = "dylib")]
extern "C" {
    fn CCKeyDerivationPBKDF(algorithm: u32, password: *const u8, password_len: usize, salt: *const u8, salt_len: usize, prf: u32, rounds: u32, derived: *mut u8, derived_len: usize) -> i32;
    fn CCCrypt(op: u32, alg: u32, options: u32, key: *const u8, key_len: usize, iv: *const u8, data_in: *const u8, data_in_len: usize, data_out: *mut u8, data_out_avail: usize, data_out_moved: *mut usize) -> i32;
}

const CC_DECRYPT: u32 = 1;

/// The key of Chromium on macOS: PBKDF2-HMAC-SHA1 of the Keychain password, salt "saltysalt", 1003 rounds, 16 bytes.
/// <https://source.chromium.org/chromium/chromium/src/+/main:components/os_crypt/sync/os_crypt_mac.mm>
fn derive_key(password: &str) -> Option<[u8; 16]> {
    let salt = b"saltysalt";
    let mut key = [0u8; 16];
    let status = unsafe { CCKeyDerivationPBKDF(2, password.as_ptr(), password.len(), salt.as_ptr(), salt.len(), 1, 1003, key.as_mut_ptr(), key.len()) };
    (status == 0).then_some(key)
}

/// AES-128-CBC with PKCS7 padding and an IV of 16 spaces, as Chromium does on macOS (the `os_crypt_mac.mm` link above).
fn aes(op: u32, key: &[u8; 16], data: &[u8]) -> Option<Vec<u8>> {
    let iv = [b' '; 16];
    let mut out = vec![0u8; data.len() + 16];
    let mut moved = 0usize;
    let status = unsafe { CCCrypt(op, 0, 1, key.as_ptr(), key.len(), iv.as_ptr(), data.as_ptr(), data.len(), out.as_mut_ptr(), out.len(), &mut moved) };
    (status == 0).then(|| {
        out.truncate(moved);
        out
    })
}

/// From database version 24, the plain text starts with the SHA-256 of the host, 32 bytes.
/// <https://source.chromium.org/chromium/chromium/src/+/main:net/extras/sqlite/sqlite_persistent_cookie_store.cc>
fn cookie_value(key: &[u8; 16], db_version: i64, encrypted: &[u8]) -> Option<String> {
    let plain = aes(CC_DECRYPT, key, encrypted.strip_prefix(b"v10")?)?;
    let value = if db_version >= 24 { plain.get(32..)? } else { &plain[..] };
    String::from_utf8(value.to_vec()).ok()
}

fn expires_unix(chromium_us: i64) -> Option<i64> {
    (chromium_us > 0).then(|| chromium_us / 1_000_000 - WINDOWS_TO_UNIX_SECS)
}

fn chromium_now_us() -> i64 {
    let unix = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    (unix + WINDOWS_TO_UNIX_SECS) * 1_000_000
}

fn ns_cookie(row: &Row, value: &str) -> Option<Retained<NSHTTPCookie>> {
    let (name, value, path, domain) = (NSString::from_str(&row.name), NSString::from_str(value), NSString::from_str(&row.path), NSString::from_str(&row.host));
    let yes = ns_string!("TRUE");
    unsafe {
        let props: Retained<NSMutableDictionary<NSHTTPCookiePropertyKey, AnyObject>> =
            NSMutableDictionary::from_slices(&[NSHTTPCookieName, NSHTTPCookieValue, NSHTTPCookiePath, NSHTTPCookieDomain], &[&*name, &*value, &*path, &*domain]);
        if let Some(at) = expires_unix(row.expires_us) {
            props.insert(NSHTTPCookieExpires, &*NSDate::dateWithTimeIntervalSince1970(at as f64));
        }
        if row.secure {
            props.insert(NSHTTPCookieSecure, yes);
        }
        // Foundation has no constant for this key. <https://developer.apple.com/forums/thread/701770>
        if row.http_only {
            props.insert(ns_string!("HttpOnly"), yes);
        }
        let policy = match row.same_site {
            1 => Some(NSHTTPCookieSameSiteLax),
            2 => Some(NSHTTPCookieSameSiteStrict),
            _ => None,
        };
        if let Some(policy) = policy {
            props.insert(NSHTTPCookieSameSitePolicy, policy);
        }
        NSHTTPCookie::cookieWithProperties(&props)
    }
}

fn decrypted(key: &[u8; 16], db_version: i64, rows: Vec<Row>) -> Vec<(Row, String)> {
    rows.into_iter().filter_map(|row| cookie_value(key, db_version, &row.encrypted).map(|value| (row, value))).collect()
}

/// `Webview::set_cookie` waits on the main thread for each cookie, which freezes the window for seconds
/// (`wait_for_blocking_operation` in wry-0.55.1 `src/wkwebview/mod.rs`).
fn set_cookies(webview: &Webview, cookies: Vec<(Row, String)>) -> Result<usize, String> {
    let (tx, rx) = std::sync::mpsc::channel();
    let page = webview.clone();
    webview
        .with_webview(move |platform| {
            // SAFETY: `inner` is the live WKWebView of this webview, and `with_webview` runs on the main thread.
            let store = unsafe { (*platform.inner().cast::<WKWebView>()).configuration().websiteDataStore().httpCookieStore() };
            let made: Vec<_> = cookies.iter().filter_map(|(row, value)| ns_cookie(row, value)).collect();
            if made.is_empty() {
                let _ = page.reload();
            }
            let left = Rc::new(Cell::new(made.len()));
            let stored = RcBlock::new(move || {
                left.set(left.get() - 1);
                if left.get() == 0 {
                    let _ = page.reload();
                }
            });
            made.iter().for_each(|cookie| unsafe { store.setCookie_completionHandler(cookie, Some(&stored)) });
            let _ = tx.send(made.len());
        })
        .map_err(|e| e.to_string())?;
    rx.recv().map_err(|_| "the browser pane closed".to_string())
}

fn newest_store(app_support: &Path) -> Option<Store> {
    BROWSERS
        .iter()
        .filter_map(|browser| std::fs::read_dir(app_support.join(browser.dir)).ok().map(|dirs| (browser, dirs)))
        .flat_map(|(browser, dirs)| {
            dirs.flatten().filter_map(move |dir| {
                let path = dir.path().join("Cookies");
                let modified = path.metadata().and_then(|m| m.modified()).ok()?;
                Some((modified, Store { browser, profile: dir.file_name().to_string_lossy().into_owned(), path }))
            })
        })
        .max_by_key(|(modified, _)| *modified)
        .map(|(_, store)| store)
}

fn keychain_password(service: &str) -> Result<String, String> {
    let out = Command::new("/usr/bin/security").args(["find-generic-password", "-w", "-s", service]).output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(format!("the Keychain did not give the {service} password"));
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

fn read_rows(path: &Path) -> Result<(i64, Vec<Row>), String> {
    // `immutable` reads the file without a lock, because the browser keeps the database open.
    let uri = format!("file:{}?immutable=1", path.display());
    let db = rusqlite::Connection::open_with_flags(uri, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_URI).map_err(|e| e.to_string())?;
    let version: i64 = db.query_row("select value from meta where key = 'version'", [], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?.parse().map_err(|_| "the Cookies database has no version".to_string())?;
    let mut select = db
        .prepare("select host_key, name, encrypted_value, path, expires_utc, is_secure, is_httponly, samesite from cookies where expires_utc = 0 or expires_utc > ?1")
        .map_err(|e| e.to_string())?;
    let rows = select
        .query_map([chromium_now_us()], |r| {
            Ok(Row { host: r.get(0)?, name: r.get(1)?, encrypted: r.get(2)?, path: r.get(3)?, expires_us: r.get(4)?, secure: r.get(5)?, http_only: r.get(6)?, same_site: r.get(7)? })
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok((version, rows))
}

fn import(webview: &Webview) -> Result<Imported, String> {
    let app_support = dirs::data_dir().ok_or("no Application Support folder")?;
    let store = newest_store(&app_support).ok_or("found no Chrome, Arc, Brave, Edge, Chromium or Helium profile")?;
    let key = derive_key(&keychain_password(store.browser.keychain)?).ok_or("the key derivation failed")?;
    let (version, rows) = read_rows(&store.path)?;
    let count = set_cookies(webview, decrypted(&key, version, rows))?;
    Ok(Imported { browser: store.browser.name, profile: store.profile, count })
}

#[tauri::command]
pub async fn browser_import_cookies(app: AppHandle, pane_id: String) -> Result<Imported, String> {
    let webview = crate::browser::browser_webview(&app, &pane_id)?;
    tauri::async_runtime::spawn_blocking(move || import(&webview)).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    const CC_ENCRYPT: u32 = 0;

    fn row(host: &str, name: &str) -> Row {
        Row { host: host.into(), name: name.into(), encrypted: vec![], path: "/".into(), expires_us: 0, secure: true, http_only: true, same_site: 1 }
    }

    #[test]
    fn decrypts_a_value_and_drops_the_host_hash_from_version_24() {
        let key = derive_key("peanuts").unwrap();
        let sealed = |plain: &[u8]| [b"v10".as_slice(), &aes(CC_ENCRYPT, &key, plain).unwrap()].concat();
        let hashed = [[7u8; 32].as_slice(), b"session=abc"].concat();
        assert_eq!(cookie_value(&key, 24, &sealed(&hashed)).as_deref(), Some("session=abc"));
        assert_eq!(cookie_value(&key, 23, &sealed(b"session=abc")).as_deref(), Some("session=abc"));
        assert_eq!(cookie_value(&key, 24, b"v11abc"), None);
        assert_eq!(cookie_value(&derive_key("other").unwrap(), 23, &sealed(b"x")), None);
    }

    #[test]
    fn makes_a_webkit_cookie_and_keeps_a_domain_cookie_a_domain_cookie() {
        let cookie = ns_cookie(&row(".example.com", "a"), "1").unwrap();
        assert_eq!(cookie.domain().to_string(), ".example.com");
        assert!(cookie.isSecure() && cookie.isHTTPOnly());
        assert_eq!(cookie.sameSitePolicy().map(|p| p.to_string()).as_deref(), Some("lax"));
        assert!(cookie.isSessionOnly());
        assert_eq!(ns_cookie(&row("localhost", "a"), "1").unwrap().domain().to_string(), "localhost");
        assert!(ns_cookie(&row("localhost", ""), "1").is_none());
    }

    #[test]
    fn takes_the_cookies_that_a_browser_wrote_last() {
        let root = std::env::temp_dir().join(format!("tomo-cookies-{}", std::process::id()));
        let write = |dir: &str| {
            std::fs::create_dir_all(root.join(dir)).unwrap();
            std::fs::write(root.join(dir).join("Cookies"), b"").unwrap();
            std::thread::sleep(std::time::Duration::from_millis(20));
        };
        assert!(newest_store(&root).is_none());
        write("Google/Chrome/Default");
        write("Arc/User Data/Profile 2");
        std::fs::create_dir_all(root.join("Google/Chrome/Profile 1")).unwrap();
        let store = newest_store(&root).unwrap();
        assert_eq!((store.browser.name, store.profile.as_str()), ("Arc", "Profile 2"));
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn reads_chromium_time() {
        assert_eq!(expires_unix(0), None);
        assert_eq!(expires_unix(13_000_000_000_000_000), Some(1_355_526_400));
    }
}
