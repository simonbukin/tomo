import type { ReactNode } from "react";
import { useGlide } from "../../glide";
import { cx } from "./cx";

export interface SegmentedOption<T> {
  value: T;
  label: ReactNode;
  /** The accessible name, when the label holds more than words. */
  name?: string;
}

export interface SegmentedProps<T> {
  label: string;
  /** `tablist` when the choice shows another view, `radiogroup` when it sets a value. */
  role: "tablist" | "radiogroup";
  options: readonly SegmentedOption<T>[];
  value: T;
  onPick: (value: T) => void;
  className?: string;
}

/** One row of choices. The selection slides from one choice to the next. */
export function Segmented<T>({ label, role, options, value, onPick, className }: SegmentedProps<T>) {
  const ref = useGlide<HTMLSpanElement>(".seg-active");
  return (
    <span ref={ref} className={cx("segmented", className)} role={role} aria-label={label}>
      <span className="glide" aria-hidden />
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <button
            key={i}
            type="button"
            role={role === "tablist" ? "tab" : "radio"}
            aria-label={o.name}
            aria-selected={role === "tablist" ? on : undefined}
            aria-checked={role === "radiogroup" ? on : undefined}
            className={cx("seg", on && "seg-active")}
            onClick={() => onPick(o.value)}
          >
            {o.label}
          </button>
        );
      })}
    </span>
  );
}
