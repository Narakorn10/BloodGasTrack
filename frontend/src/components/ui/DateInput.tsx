import type { InputHTMLAttributes } from "react";
import type { FieldSource } from "@/lib/draft";
import { cn } from "@/lib/utils";
import { inputClass } from "./Field";
import { focusCenter } from "./PercentInput";

interface DateInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "value" | "type"> {
  /** yyyy-mm-dd หรือว่าง */
  value: string;
  source: FieldSource;
  onChange: (value: string) => void;
}

/** วันหมดอายุ: ใช้ตัวเลือกวันที่ของเครื่อง (ได้ yyyy-mm-dd ตรงกับที่ API รับ) */
export function DateInput({ value, source, onChange, className, ...rest }: DateInputProps) {
  return (
    <input
      {...rest}
      type="date"
      value={value}
      data-source={source}
      onChange={(e) => onChange(e.target.value)}
      onFocus={focusCenter}
      className={cn(inputClass, "data-[source=previous]:text-muted-foreground", className)}
    />
  );
}
