"use client";

import { Pencil, Power, PowerOff } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { formatDateTime } from "@/lib/format";
import type { AdminWard } from "@/lib/settingsTypes";

interface Props {
  wards: AdminWard[];
  onRename: (w: AdminWard) => void;
  onClose: (w: AdminWard) => void;
  onReopen: (w: AdminWard) => void;
}

function WardCard({ w, children }: { w: AdminWard; children: React.ReactNode }) {
  return (
    <li className="flex flex-col gap-3 rounded-card border border-border bg-card p-4" aria-label={w.name}>
      <div className="flex flex-col gap-1">
        <p className="font-semibold">{w.name}</p>
        <p>
          ผู้ใช้หอ {w.wardUserCount} คน · ช่าง {w.technicianCount} คน
        </p>
        <p className="text-sm text-muted-foreground">{w.lastRecordAt ? `บันทึกล่าสุด ${formatDateTime(w.lastRecordAt)}` : "ยังไม่มีบันทึก"}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <StatusBadge level={w.active ? "ok" : "unknown"} label={w.active ? "ใช้งาน" : "ปิดหอแล้ว"} />
      </div>
      <div className="flex flex-wrap gap-2">{children}</div>
    </li>
  );
}

/** หอที่เปิดอยู่ แล้วตามด้วยหอที่ปิดแล้ว (แยกด้านล่าง พร้อมปุ่มเปิดกลับ) */
export function WardList({ wards, onRename, onClose, onReopen }: Props) {
  const open = wards.filter((w) => w.active);
  const closed = wards.filter((w) => !w.active);
  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="open-h" className="flex flex-col gap-3">
        <h2 id="open-h" className="text-xl">หอที่ใช้งาน ({open.length})</h2>
        {open.length === 0 && <p className="rounded-card border border-border bg-card p-5">ยังไม่มีหอที่ใช้งาน เพิ่มหอด้านบนได้เลย</p>}
        <ul className="flex flex-col gap-3">
          {open.map((w) => (
            <WardCard key={w.id} w={w}>
              <Button variant="secondary" onClick={() => onRename(w)} aria-label={`เปลี่ยนชื่อ ${w.name}`}>
                <Pencil aria-hidden size={18} />
                เปลี่ยนชื่อ
              </Button>
              <Button variant="secondary" onClick={() => onClose(w)} aria-label={`ปิดหอ ${w.name}`}>
                <PowerOff aria-hidden size={18} />
                ปิดหอ
              </Button>
            </WardCard>
          ))}
        </ul>
      </section>

      {closed.length > 0 && (
        <section aria-labelledby="closed-h" className="flex flex-col gap-3">
          <h2 id="closed-h" className="text-xl">หอที่ปิดแล้ว ({closed.length})</h2>
          <ul className="flex flex-col gap-3">
            {closed.map((w) => (
              <WardCard key={w.id} w={w}>
                <Button variant="secondary" onClick={() => onReopen(w)} aria-label={`เปิดกลับ ${w.name}`}>
                  <Power aria-hidden size={18} />
                  เปิดกลับ
                </Button>
              </WardCard>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
