export type TermLink =
  | { kind: "url"; start: number; end: number; url: string }
  | { kind: "file"; start: number; end: number; path: string; line: number | null; col: number | null };

const URL_RE = /https?:\/\/[^\s"'`<>()[\]{}]+/g;
const FILE_RE = /(^|[\s"'`([{<=,])((?:~\/|\.{1,2}\/|\/)?[\w.@+-]+(?:\/[\w.@+-]+)*)(?::(\d+)(?::(\d+))?)?(?!\w|:\d)/g;

const looksLikePath = (path: string): boolean => path.includes("/") || /\.[A-Za-z]\w*$/.test(path);

/** URLs and `path[:line[:col]]` spans in one line of terminal text. Offsets are string indexes, end exclusive. */
export function findLinks(text: string): TermLink[] {
  const urls: TermLink[] = [...text.matchAll(URL_RE)].map((m) => {
    const url = m[0].replace(/[.,;:!?'"]+$/, "");
    const start = m.index ?? 0;
    return { kind: "url", start, end: start + url.length, url };
  });
  const insideUrl = (i: number) => urls.some((u) => i >= u.start && i < u.end);
  const files: TermLink[] = [...text.matchAll(FILE_RE)]
    .map((m) => {
      const start = (m.index ?? 0) + m[1].length;
      const path = m[3] ? m[2] : m[2].replace(/\.+$/, "");
      const end = m[3] ? (m.index ?? 0) + m[0].length : start + path.length;
      return { start, end, path, line: m[3] ? Number(m[3]) : null, col: m[4] ? Number(m[4]) : null };
    })
    .filter((f) => f.line !== 0 && looksLikePath(f.path) && !insideUrl(f.start))
    .map((f) => ({ kind: "file", ...f }));
  return [...urls, ...files].sort((a, b) => a.start - b.start);
}

/** An absolute, normalized path for a link. Relative paths resolve against `cwd`; `~/` needs `home`. */
export function resolvePath(path: string, cwd: string, home: string | null): string | null {
  const tilde = path.startsWith("~/");
  const base = path.startsWith("/") ? "" : tilde ? home : cwd;
  if (base == null) return null;
  const parts = `${base}/${tilde ? path.slice(2) : path}`
    .split("/")
    .reduce<string[]>((out, part) => (part === "" || part === "." ? out : part === ".." ? out.slice(0, -1) : [...out, part]), []);
  return `/${parts.join("/")}`;
}

/** The absolute paths that a file link can name, best first: from the pane cwd, then from the worktree root. */
export function candidatePaths(path: string, cwd: string, root: string | null, home: string | null): string[] {
  const bases = root && !path.startsWith("/") && !path.startsWith("~/") ? [cwd, root] : [cwd];
  const paths = bases.map((base) => resolvePath(path, base, home)).filter((p): p is string => p !== null);
  return [...new Set(paths)];
}

/** Where a ⌘-click on a link goes: the browser, a Tomo tab, the external editor here, or the editor on another machine. */
export type LinkTarget = { kind: "browser" } | { kind: "tomo" } | { kind: "editor"; editor: string } | { kind: "machine"; editor: string; machine: string };

const at = (link: TermLink): string => (link.kind === "file" && link.line ? `line ${link.line}` : "it");

/** The tip that shows while ⌘ is held over a link, such as `⌘-click opens line 42 in Zed`. */
export function linkTip(link: TermLink, target: LinkTarget): string {
  if (link.kind === "url" || target.kind === "browser") {
    const host = link.kind === "url" ? link.url.replace(/^https?:\/\//, "").split("/")[0] : "it";
    return `⌘-click opens ${host} ↗`;
  }
  if (target.kind === "tomo") return `⌘-click opens ${at(link)} in Tomo`;
  if (target.kind === "machine") return `⌘-click opens ${at(link)} in ${target.editor} on ${target.machine}`;
  return `⌘-click opens ${at(link)} in ${target.editor}`;
}
