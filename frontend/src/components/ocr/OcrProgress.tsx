import { Loader2 } from "lucide-react";
import { Button } from "../ui/Button";

/** ขั้น "กำลังอ่าน": บอกชัดว่าทำงานในเครื่องนี้ ไม่ส่งรูปออก */
export function OcrProgress({ onCancel }: { onCancel: () => void }) {
  return (
    <div role="status" className="flex flex-col items-center gap-4 rounded-card border border-border bg-card p-6 text-center">
      <Loader2 aria-hidden size={32} className="animate-spin text-primary motion-reduce:animate-none" />
      <div>
        <p className="text-lg font-semibold">กำลังอ่าน…</p>
        <p className="text-muted-foreground">ทำงานในเครื่องนี้ ไม่ส่งรูปออก</p>
      </div>
      <Button variant="secondary" onClick={onCancel}>
        ยกเลิก
      </Button>
    </div>
  );
}
