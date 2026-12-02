import { AlertTriangle, CheckCircle2, HelpCircle, OctagonAlert, type LucideIcon } from "lucide-react";
import type { StatusLevel } from "@/lib/status";
import { cn } from "@/lib/utils";

const STYLE: Record<StatusLevel, { icon: LucideIcon; box: string }> = {
  ok: { icon: CheckCircle2, box: "bg-ok-soft text-ok-text" },
  low: { icon: AlertTriangle, box: "bg-warn-soft text-warn" },
  replace: { icon: OctagonAlert, box: "bg-danger-soft text-danger-text" },
  unknown: { icon: HelpCircle, box: "bg-muted text-muted-foreground" },
};

/** สถานะบอกด้วยสี + ไอคอน + คำเสมอ */
export function StatusBadge({ level, label }: { level: StatusLevel; label: string }) {
  const { icon: Icon, box } = STYLE[level];
  return (
    <span className={cn("inline-flex min-h-8 items-center gap-1.5 rounded-full px-3 text-sm font-semibold", box)}>
      <Icon aria-hidden size={16} />
      {label}
    </span>
  );
}

/** สีของแถบ % ตามสถานะ */
export const BAR_COLOR: Record<StatusLevel, string> = { ok: "bg-ok", low: "bg-warn", replace: "bg-danger", unknown: "bg-muted-foreground" };
