"use client";

import { Eye, EyeOff } from "lucide-react";
import { useState, type InputHTMLAttributes } from "react";
import { Field, inputClass } from "@/components/ui/Field";

interface PasswordInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "onChange" | "value"> {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  error?: string;
  autoComplete: "current-password" | "new-password";
}

/** ช่องรหัสผ่านมีปุ่มแสดง/ซ่อน (เป้ากด 44px) label อยู่บนช่อง ข้อกำหนดอยู่ใต้ช่อง */
export function PasswordInput({ label, hint, error, value, onChange, ...rest }: PasswordInputProps) {
  const [shown, setShown] = useState(false);
  return (
    <Field label={label} hint={hint} error={error || undefined}>
      {(control) => (
        <div className="relative">
          <input
            {...rest}
            {...control}
            className={`${inputClass} pr-14`}
            type={shown ? "text" : "password"}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
          />
          <button
            type="button"
            onClick={() => setShown((v) => !v)}
            aria-label={shown ? `ซ่อน${label}` : `แสดง${label}`}
            aria-pressed={shown}
            className="absolute right-0 top-0 grid size-11 place-items-center text-muted-foreground"
          >
            {shown ? <EyeOff aria-hidden size={20} /> : <Eye aria-hidden size={20} />}
          </button>
        </div>
      )}
    </Field>
  );
}
