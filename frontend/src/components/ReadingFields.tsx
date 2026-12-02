import type { ReadingKey, RecordDraft } from "@/lib/draft";
import { DateInput } from "./ui/DateInput";
import { Field, inputClass } from "./ui/Field";
import { focusCenter, PercentInput } from "./ui/PercentInput";

type Keys = { pct: ReadingKey; expiry: ReadingKey; lot: ReadingKey };
const SOURCE_HINT = { previous: "ค่าเดิม", ocr: "อ่านจากรูป", manual: "" } as const;

interface ReadingFieldsProps {
  title: string;
  keys: Keys;
  draft: RecordDraft;
  errors: Partial<Record<ReadingKey, string>>;
  warnings: Partial<Record<ReadingKey, string>>;
  onChange: (key: ReadingKey, value: string) => void;
}

const text = (v: string | number | null) => (v === null ? "" : String(v));

/** ชุดช่องของน้ำยา 1 ชนิด: % เหลือ, วันหมดอายุ, Lot */
export function ReadingFields({ title, keys, draft, errors, warnings, onChange }: ReadingFieldsProps) {
  const aside = (k: ReadingKey) => {
    const s = draft[k].source;
    return SOURCE_HINT[s] ? <span className="text-sm text-muted-foreground">{SOURCE_HINT[s]}</span> : null;
  };
  return (
    <fieldset className="flex flex-col gap-4 rounded-card border border-border bg-card p-4">
      <legend className="px-1 text-lg font-semibold">{title}</legend>
      <Field label={`${title} เหลือ (%)`} error={errors[keys.pct]} warning={warnings[keys.pct]} aside={aside(keys.pct)}>
        <PercentInput name={keys.pct} value={text(draft[keys.pct].value)} source={draft[keys.pct].source} onChange={(v) => onChange(keys.pct, v)} />
      </Field>
      <Field label={`${title} วันหมดอายุ`} error={errors[keys.expiry]} warning={warnings[keys.expiry]} aside={aside(keys.expiry)}>
        <DateInput name={keys.expiry} value={text(draft[keys.expiry].value)} source={draft[keys.expiry].source} onChange={(v) => onChange(keys.expiry, v)} />
      </Field>
      <Field label={`${title} Lot`} error={errors[keys.lot]} aside={aside(keys.lot)}>
        <input
          name={keys.lot}
          type="text"
          autoComplete="off"
          autoCapitalize="characters"
          value={text(draft[keys.lot].value)}
          data-source={draft[keys.lot].source}
          onChange={(e) => onChange(keys.lot, e.target.value)}
          onFocus={focusCenter}
          className={`${inputClass} data-[source=previous]:text-muted-foreground`}
        />
      </Field>
    </fieldset>
  );
}
