import { Terminal } from "@xterm/xterm";
import { useEffect, useRef } from "react";
import { attachEchoLayer } from "../echoLayer";
import { useResolvedTheme, xtermTheme } from "../theme";
import "@xterm/xterm/css/xterm.css";

const PROMPT = "studio $ ";
const RTT_MS = 150;

type Shell = { line: string; pos: number; password: boolean };

function shellReply(shell: Shell, data: string): { shell: Shell; out: string } {
  const { line, pos } = shell;
  const tail = (rest: string, back: number) => (back > 0 ? `${rest}\x1b[${back}D` : rest);
  if (data === "\r") {
    const sudo = !shell.password && /^sudo\b/.test(line);
    return { shell: { line: "", pos: 0, password: sudo }, out: sudo ? "\r\nPassword: " : `\r\n${PROMPT}` };
  }
  if (shell.password) return { shell, out: "" };
  if (data === "\x7f") return pos === 0 ? { shell, out: "" } : { shell: { ...shell, line: line.slice(0, pos - 1) + line.slice(pos), pos: pos - 1 }, out: "\b" + tail(line.slice(pos) + " ", line.length - pos + 1) };
  if (data === "\x1b[D") return pos === 0 ? { shell, out: "" } : { shell: { ...shell, pos: pos - 1 }, out: "\x1b[D" };
  if (data === "\x1b[C") return pos === line.length ? { shell, out: "" } : { shell: { ...shell, pos: pos + 1 }, out: "\x1b[C" };
  if (data.length === 1 && data >= " ") return { shell: { ...shell, line: line.slice(0, pos) + data + line.slice(pos), pos: pos + 1 }, out: tail(data + line.slice(pos), line.length - pos) };
  return { shell, out: "" };
}

declare global {
  interface Window {
    echoLab?: { type: (keys: string[], gapMs: number) => Promise<void>; term: Terminal };
  }
}

/**
 * Dev-only fixture: a terminal on a fake machine with a round trip of 150 ms and a shell that echoes, so
 * predictive echo shows. Open the dev server with `#echo-lab`. `sudo` and Enter gives a prompt with no echo.
 */
export function EchoLab() {
  const host = useRef<HTMLDivElement>(null);
  const theme = useResolvedTheme();
  useEffect(() => {
    if (!host.current) return;
    const term = new Terminal({ allowProposedApi: true, fontFamily: "Menlo, monospace", fontSize: 14, cols: 60, rows: 8, theme: xtermTheme(theme) });
    term.open(host.current);
    const echo = attachEchoLayer(term, () => ({ on: true, rttMs: RTT_MS }));
    let shell: Shell = { line: "", pos: 0, password: false };
    term.write(PROMPT);
    term.onData((data) => {
      echo.key(data);
      window.setTimeout(() => {
        const reply = shellReply(shell, data);
        shell = reply.shell;
        if (reply.out) window.setTimeout(() => term.write(reply.out, echo.output), RTT_MS / 2);
      }, RTT_MS / 2);
    });
    const pause = (ms: number) => new Promise((r) => window.setTimeout(r, ms));
    window.echoLab = {
      term,
      type: async (keys, gapMs) => {
        for (const k of keys) {
          term.input(k, true);
          await pause(gapMs);
        }
      },
    };
    term.focus();
    return () => {
      echo.dispose();
      term.dispose();
    };
  }, [theme]);
  return (
    <div style={{ padding: 24, background: "var(--bg)", height: "100vh" }}>
      <div ref={host} className="echo-lab" style={{ width: 560 }} />
    </div>
  );
}
