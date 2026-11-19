import { WifiOff } from "lucide-react";
import type { RowState, StateWord } from "./rowModel";
import { StateMark } from "./StateMark";

/** The word under the glyph: a run time, a state word, an age, or the diff of a quiet space with changes. */
export function StateWordView({ word }: { word: StateWord }) {
  if (word.kind === "diff")
    return (
      <span className="state-word state-diff">
        <span className="word-ok">+{word.add}</span> <span className="word-bad">−{word.del}</span>
      </span>
    );
  return <span className={`state-word word-${word.tone}`}>{word.text}</span>;
}

/** The glyph of the state column: the state mark of the lead agent, or the machine-down mark. */
export function StateGlyph({ state, title }: { state: RowState; title?: string }) {
  if (state.offline)
    return (
      <span className="state-offline" title="machine offline" role="img" aria-label="machine offline">
        <WifiOff aria-hidden />
      </span>
    );
  return <StateMark mark={state.mark} waking={state.waking} title={title} />;
}
