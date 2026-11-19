import { Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { allActions } from "./actions";
import { builtins } from "./addons";
import { Dialog, DialogContent } from "./components/ui";
import { effectiveBindings, filterShortcuts, groupShortcuts, shortcutRows } from "./shortcuts";
import { setState, useStore } from "./store";
import { keyBindings } from "./bindings";

/** Every bound command as a palette: searchable, grouped, in two columns. Reads the same registry and bindings as the palette and menus. */
export function ShortcutReference() {
  const open = useStore((s) => s.shortcutsOpen);
  const bindings = useStore((s) => (s.shortcutsOpen ? keyBindings(s) : null));
  const bound = useStore((s) => (s.shortcutsOpen ? builtins.flatMap((a) => a.shortcuts?.(s) ?? []) : []));
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) setQuery("");
  }, [open]);

  const rows = useMemo(() => (bindings ? shortcutRows([...allActions(), ...bound], effectiveBindings(bindings)) : []), [bindings, bound]);
  const groups = groupShortcuts(filterShortcuts(rows, query));
  const close = () => setState({ shortcutsOpen: false });

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="palette shortcuts" initialFocus={inputRef} aria-label="Keyboard shortcuts">
        <label className="palette-input">
          <Search className="icon" />
          <input ref={inputRef} value={query} placeholder="Search shortcuts" aria-label="Search shortcuts" onChange={(e) => setQuery(e.target.value)} spellCheck={false} />
        </label>
        {groups.length > 0 ? (
          <div className="shortcuts-body">
            {groups.map((g) => (
              <section key={g.group} className="shortcuts-group" aria-label={g.group}>
                <div className="shortcuts-head">{g.group}</div>
                {g.rows.map((r) => (
                  <div key={r.id} className="shortcuts-row">
                    <span>{r.label}</span>
                    <kbd className="kbd">{r.chord}</kbd>
                  </div>
                ))}
              </section>
            ))}
          </div>
        ) : (
          <p className="shortcuts-empty">No shortcut matches "{query.trim()}"</p>
        )}
        <div className="palette-foot">
          <span>Rebind in Settings › Keyboard</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
