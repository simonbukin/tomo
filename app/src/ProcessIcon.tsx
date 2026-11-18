import { Drama, TerminalSquare } from "lucide-react";
import type { CSSProperties } from "react";
import {
  siAnthropic,
  siBun,
  siClaudecode,
  siCmake,
  siDeno,
  siDocker,
  siGit,
  siGnubash,
  siGo,
  siNextdotjs,
  siNodedotjs,
  siNpm,
  siOpencode,
  siPnpm,
  siPython,
  siRuby,
  siRust,
  siStorybook,
  siTauri,
  siVim,
  siVite,
  siVitest,
  siYarn,
  siZsh,
} from "simple-icons";
import type { AgentKind } from "./types";

type Brand = { path: string; title: string };

/** Ordered: the first match wins. Command lines mention wrappers before the tool, so specific tools come first. */
const BY_COMMAND: [RegExp, Brand][] = [
  [/\bvitest\b/, siVitest],
  [/\bvite\b/, siVite],
  [/\bnext\b/, siNextdotjs],
  [/\bstorybook\b/, siStorybook],
  [/\btauri\b/, siTauri],
  [/\bpnpm\b/, siPnpm],
  [/\byarn\b/, siYarn],
  [/\bnpm\b|\bnpx\b/, siNpm],
  [/\bbun\b/, siBun],
  [/\bdeno\b/, siDeno],
  [/\bnode\b/, siNodedotjs],
  [/\bcargo\b|\brustc\b|\brust-analyzer\b/, siRust],
  [/\bpython3?\b|\buvicorn\b|\bpytest\b|\bpip3?\b|\buv\b/, siPython],
  [/\bruby\b|\bbundle\b|\brails\b/, siRuby],
  [/\bgo\b/, siGo],
  [/\bdocker\b|\bcompose\b/, siDocker],
  [/\bcmake\b/, siCmake],
  [/\bgit\b|\bgh\b/, siGit],
  [/\bn?vim\b/, siVim],
  [/\bzsh\b/, siZsh],
  [/\bbash\b|\bsh\b/, siGnubash],
];

const BY_AGENT: Record<AgentKind, Brand | null> = { claude: siClaudecode ?? siAnthropic, codex: null, pi: null, opencode: siOpencode };

function brandFor(agent: AgentKind | null | undefined, cmd: string | null | undefined): Brand | null {
  if (agent) return BY_AGENT[agent];
  const text = (cmd ?? "").toLowerCase();
  return BY_COMMAND.find(([re]) => re.test(text))?.[1] ?? null;
}

type MarkProps = { cls: string; box: CSSProperties };

/* The Pi mark of the pi coding agent, from github.com/badlogic/pi-mono (apps/p2/public/icons/favicon.svg), MIT,
   Copyright (c) 2025 Mario Zechner; the notice is in assets/icons/LICENSE-pi.txt. Its three parts take the
   --agent-pi-1 to --agent-pi-3 tokens, so a look can give them the colors of the mark. */
function PiMark({ cls, box }: MarkProps) {
  return (
    <svg className={`${cls} agent-mark-pi`} viewBox="0 0 4 4" role="img" aria-label="Pi" style={box} shapeRendering="crispEdges">
      <path className="agent-mark-pi-1" d="M0 0H3V2H2V1H0Z" />
      <path className="agent-mark-pi-2" d="M0 1H1V2H2V3H1V4H0Z" />
      <path className="agent-mark-pi-3" d="M3 2H4V4H3Z" />
    </svg>
  );
}

/* The Codex mark from LobeHub icons (github.com/lobehub/lobe-icons), MIT, Copyright (c) 2023 LobeHub; the notice
   is in assets/icons/LICENSE-LobeHub.txt. The prompt inside the cloud is cut out, so it reads in one color. */
const CODEX_PATH =
  "M9.064 3.344a4.578 4.578 0 012.285-.312c1 .115 1.891.54 2.673 1.275.01.01.024.017.037.021a.09.09 0 00.043 0 4.55 4.55 0 013.046.275l.047.022.116.057a4.581 4.581 0 012.188 2.399c.209.51.313 1.041.315 1.595a4.24 4.24 0 01-.134 1.223.123.123 0 00.03.115c.594.607.988 1.33 1.183 2.17.289 1.425-.007 2.71-.887 3.854l-.136.166a4.548 4.548 0 01-2.201 1.388.123.123 0 00-.081.076c-.191.551-.383 1.023-.74 1.494-.9 1.187-2.222 1.846-3.711 1.838-1.187-.006-2.239-.44-3.157-1.302a.107.107 0 00-.105-.024c-.388.125-.78.143-1.204.138a4.441 4.441 0 01-1.945-.466 4.544 4.544 0 01-1.61-1.335c-.152-.202-.303-.392-.414-.617a5.81 5.81 0 01-.37-.961 4.582 4.582 0 01-.014-2.298.124.124 0 00.006-.056.085.085 0 00-.027-.048 4.467 4.467 0 01-1.034-1.651 3.896 3.896 0 01-.251-1.192 5.189 5.189 0 01.141-1.6c.337-1.112.982-1.985 1.933-2.618.212-.141.413-.251.601-.33.215-.089.43-.164.646-.227a.098.098 0 00.065-.066 4.51 4.51 0 01.829-1.615 4.535 4.535 0 011.837-1.388zm3.482 10.565a.637.637 0 000 1.272h3.636a.637.637 0 100-1.272h-3.636zM8.462 9.23a.637.637 0 00-1.106.631l1.272 2.224-1.266 2.136a.636.636 0 101.095.649l1.454-2.455a.636.636 0 00.005-.64L8.462 9.23z";

function CodexMark({ cls, box }: MarkProps) {
  return (
    <svg className={`${cls} agent-mark-codex`} viewBox="2.4 2.4 19.2 19.2" role="img" aria-label="Codex" style={box}>
      <path d={CODEX_PATH} fillRule="evenodd" />
    </svg>
  );
}

/** A small brand mark for whatever runs in a pane: the agent, or the newest child of the shell. */
export function ProcessIcon({ agent, cmd, size = 12, className }: { agent?: AgentKind | null; cmd?: string | null; size?: number; className?: string }) {
  const box = { width: size, height: size };
  const cls = className ? `icon proc-icon ${className}` : "icon proc-icon";
  if (agent === "pi") return <PiMark cls={cls} box={box} />;
  if (agent === "codex") return <CodexMark cls={cls} box={box} />;
  if (/\bplaywright\b/.test((cmd ?? "").toLowerCase())) return <Drama className={cls} style={box} aria-label="Playwright" />;
  const brand = brandFor(agent, cmd);
  if (!brand) return <TerminalSquare className={cls} style={box} aria-hidden />;
  return (
    <svg className={agent ? `${cls} agent-mark-${agent}` : cls} viewBox="0 0 24 24" width={size} height={size} role="img" aria-label={brand.title} style={box}>
      <path d={brand.path} fill="currentColor" />
    </svg>
  );
}
