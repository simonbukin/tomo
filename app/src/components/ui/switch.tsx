import { Switch as S } from "@base-ui/react/switch";
import { cx } from "./cx";

export interface SwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  /** Accessible name, when no visible label points at the switch. */
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  disabled?: boolean;
  className?: string;
}

/** An on and off control that takes effect at once. Use a checkbox when the choice waits for a Save. */
export function Switch({ checked, onCheckedChange, className, ...rest }: SwitchProps) {
  return (
    <S.Root className={cx("switch", className)} checked={checked} onCheckedChange={(next) => onCheckedChange(next)} {...rest}>
      <S.Thumb className="switch-thumb" />
    </S.Root>
  );
}
