import { CircleAlert, Info, TriangleAlert, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { playMask } from "../glyphMaskPlay";
import { GlyphText } from "../GlyphText";
import { Button, IconButton } from "../components/ui";
import { dismissToast, useStore, type Toast, type ToastLevel } from "../store";
import { toastActions, toastStack } from "./toastStack";
import { useDaemonHealth } from "./useDaemonHealth";

const LIFETIME_MS: Record<ToastLevel, number> = { info: 4000, warning: 7000, error: 12000 };
const EXIT_MS = 100;
const LEVEL_ICON = { info: Info, warning: TriangleAlert, error: CircleAlert } as const;
const LEVEL_NAME: Record<ToastLevel, string> = { info: "Note", warning: "Warning", error: "Error" };

/** App warnings and errors, bottom right, newest at the bottom. Three show; the rest wait behind "N more". */
export function ToastDock() {
  useDaemonHealth();
  const toasts = useStore((s) => s.toasts);
  const [open, setOpen] = useState(false);
  const { shown, more } = toastStack(toasts, open);
  useEffect(() => {
    if (toasts.length === 0) setOpen(false);
  }, [toasts.length]);
  return (
    <section className="toast-dock" aria-label="Notifications" aria-live="polite">
      {more > 0 && (
        <Button variant="ghost" size="sm" className="toast-more" onClick={() => setOpen(true)}>
          {more} more
        </Button>
      )}
      {shown.map((t) => (
        <ToastCard key={t.id} toast={t} />
      ))}
    </section>
  );
}

function ToastCard({ toast: t }: { toast: Toast }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const remaining = useRef(LIFETIME_MS[t.level]);
  const card = useRef<HTMLDivElement>(null);
  const paused = hovered || focused;

  useLayoutEffect(() => {
    const el = card.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    playMask(el, { style: "iris", mode: "reveal", origin: { x: r.right, y: r.bottom }, ms: 380 });
  }, []);

  useEffect(() => {
    if (t.sticky || paused || leaving) return;
    const started = Date.now();
    const timer = window.setTimeout(() => setLeaving(true), remaining.current);
    return () => {
      window.clearTimeout(timer);
      remaining.current = Math.max(0, remaining.current - (Date.now() - started));
    };
  }, [paused, leaving]);

  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => dismissToast(t.id), EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [leaving]);

  const close = () => setLeaving(true);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    close();
  };
  const Icon = LEVEL_ICON[t.level];
  const actions = toastActions(t.actions);

  return (
    <div
      ref={card}
      className={`toast toast-${t.level}`}
      data-leaving={leaving || undefined}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setFocused(false)}
      onKeyDown={onKeyDown}
    >
      <Icon className="toast-icon" role="img" aria-label={LEVEL_NAME[t.level]} />
      <div className="toast-body">
        <GlyphText className="toast-title" text={t.title} effect="hitsujun" enter />
        {t.detail && (
          <div className="toast-detail" title={t.detail}>
            {t.detail}
          </div>
        )}
        {actions.length > 0 && (
          <div className="toast-actions">
            {actions.map(({ action, fix }) => (
              <Button
                key={action.label}
                size="sm"
                variant={fix ? "subtle" : "ghost"}
                className="toast-action"
                onClick={() => {
                  action.run();
                  close();
                }}
              >
                {action.label}
              </Button>
            ))}
          </div>
        )}
      </div>
      <IconButton label="Dismiss" className="toast-close" onClick={close}>
        <X className="icon" />
      </IconButton>
    </div>
  );
}
