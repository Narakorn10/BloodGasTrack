import { AlertCircle } from "lucide-react";
import { cloneElement, isValidElement, useId, type ReactElement, type ReactNode } from "react";

export interface ControlProps {
  id: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
}

interface FieldProps {
  label: string;
  hint?: string;
  error?: string;
  /** คำเตือนที่ไม่บล็อกการบันทึก */
  warning?: string;
  /** ช่องกรอกตัวเดียว (ใส่ id/aria ให้เอง) หรือฟังก์ชัน เมื่อช่องอยู่ในกล่องห่ออื่น */
  children: ReactElement<Partial<ControlProps>> | ((props: ControlProps) => ReactNode);
  /** ข้อความเล็กด้านขวาของ label เช่น "ค่าเดิม" */
  aside?: ReactNode;
}

/** label อยู่บนช่องเสมอ ข้อช่วยและข้อผิดอยู่ใต้ช่อง (ไม่ใช้ placeholder แทน label) */
export function Field({ label, hint, error, warning, aside, children }: FieldProps) {
  const id = useId();
  const noteId = `${id}-note`;
  const note = error ?? warning ?? hint;
  const props: ControlProps = { id, "aria-describedby": note ? noteId : undefined, "aria-invalid": error ? true : undefined };
  const control = typeof children === "function" ? children(props) : isValidElement(children) ? cloneElement(children, props) : children;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-sm font-semibold text-foreground">
          {label}
        </label>
        {aside}
      </div>
      {control}
      {note && (
        <p id={noteId} role={error ? "alert" : undefined} className={error ? "flex items-start gap-1.5 text-sm text-danger-text" : warning ? "flex items-start gap-1.5 text-sm text-warn" : "text-sm text-muted-foreground"}>
          {(error || warning) && <AlertCircle aria-hidden size={16} className="mt-1 shrink-0" />}
          <span>{note}</span>
        </p>
      )}
    </div>
  );
}

export const inputClass =
  "min-h-11 w-full rounded-control border border-input bg-card px-3.5 py-2 text-base text-foreground placeholder:text-muted-foreground aria-[invalid=true]:border-danger aria-[invalid=true]:bg-danger-soft";
