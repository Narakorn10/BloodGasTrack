import type { InputHTMLAttributes } from "react";
import type { FieldSource } from "@/lib/draft";
import { inputClass } from "./Field";
import { cn } from "@/lib/utils";

export const focusCenter = (e: { currentTarget: HTMLElement }) => {
  const el = e.currentTarget;
  // คีย์บอร์ดมือถือเปิดแล้วช่องต้องไม่ถูกบัง
  setTimeout(() => el.scrollIntoView?.({ block: "center" }), 250);
};

interface PercentInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "value" | "type"> {
  value: string;
  source: FieldSource;
  onChange: (value: string) => void;
}

/** ช่อง % (แป้นตัวเลขทศนิยม) ค่าเดิมแสดงตัวจาง แตะแล้วพิมพ์ทับได้ */
export function PercentInput({ value, source, onChange, className, ...rest }: PercentInputProps) {
  return (
    <div className="relative">
      <input
        {...rest}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={value}
        data-source={source}
        onChange={(e) => onChange(e.target.value)}
        onFocus={(e) => {
          e.currentTarget.select();
          focusCenter(e);
        }}
        className={cn(inputClass, "pr-10 tabular-nums data-[source=previous]:text-muted-foreground", className)}
      />
      <span aria-hidden className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-muted-foreground">
        %
      </span>
    </div>
  );
}
