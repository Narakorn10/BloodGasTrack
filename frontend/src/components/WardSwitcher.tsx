import { Field, inputClass } from "./ui/Field";

interface WardSwitcherProps {
  wards: string[];
  value: string;
  onChange: (ward: string) => void;
  label?: string;
}

/** ตัวเลือกหอ: มีเมื่อเลือกได้มากกว่า 1 หอเท่านั้น (ใช้ตัวเลือกของเครื่อง จอเล็กกดง่าย) */
export function WardSwitcher({ wards, value, onChange, label = "หอ" }: WardSwitcherProps) {
  if (wards.length < 2) return null;
  return (
    <Field label={label}>
      <select className={inputClass} value={value} onChange={(e) => onChange(e.target.value)}>
        {wards.map((w) => (
          <option key={w} value={w}>
            {w}
          </option>
        ))}
      </select>
    </Field>
  );
}
