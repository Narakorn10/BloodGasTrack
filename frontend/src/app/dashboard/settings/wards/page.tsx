"use client";

import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { WardForm } from "@/components/settings/WardForm";
import { WardList } from "@/components/settings/WardList";
import { Button } from "@/components/ui/Button";
import { Sheet } from "@/components/ui/Sheet";
import { Toast } from "@/components/ui/Toast";
import { api } from "@/lib/api";
import { thaiError } from "@/lib/messages";
import { isAdmin } from "@/lib/roles";
import { useSession } from "@/lib/sessionContext";
import type { AdminWard } from "@/lib/settingsTypes";
import { useRequestId } from "@/lib/useRequestId";

type Confirm = { kind: "rename"; ward: AdminWard; name: string } | { kind: "close"; ward: AdminWard };

export default function WardsPage() {
  const { user } = useSession();
  if (!isAdmin(user.role)) {
    return (
      <>
        <h1 className="text-2xl">จัดการหอ</h1>
        <p role="alert" className="rounded-card border border-border bg-card p-5">เฉพาะผู้ดูแลระบบ</p>
        <Link href="/dashboard/settings" className="inline-flex min-h-11 items-center font-semibold text-primary">กลับไปเมนูตั้งค่า</Link>
      </>
    );
  }
  return <WardsAdmin />;
}

/** ข้อผิดของการปิดหอที่ยังมีผู้ใช้: บอกจำนวนที่ต้องย้ายก่อน */
const usersBlock = (n: number) => `ปิดหอนี้ไม่ได้ เพราะยังมีผู้ใช้หอที่ใช้งานอยู่ ${n} คน ต้องย้ายหรือปิดใช้งานผู้ใช้เหล่านั้นก่อน`;

function WardsAdmin() {
  const [wards, setWards] = useState<AdminWard[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [renaming, setRenaming] = useState<AdminWard | null>(null);
  const [createError, setCreateError] = useState("");
  const [renameError, setRenameError] = useState("");
  const [pageError, setPageError] = useState("");
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [confirmError, setConfirmError] = useState("");
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const requestId = useRequestId();

  const [attempt, setAttempt] = useState(0);
  const load = () => setAttempt((n) => n + 1);

  useEffect(() => {
    let stale = false;
    void api.post("adminListWards").then((res) => {
      if (stale) return;
      if (!res.success || !Array.isArray(res.wards)) return setLoadError(thaiError(res.message));
      setLoadError("");
      setWards(res.wards as AdminWard[]);
    });
    return () => {
      stale = true;
    };
  }, [attempt]);

  /** เรียก action เขียน: คืนข้อความผิด (ไทย) หรือ "" เมื่อสำเร็จ */
  async function run(action: string, body: Record<string, unknown>): Promise<string> {
    const res = await api.post(action, { ...body, requestId: requestId.get(`${action}:${JSON.stringify(body)}`) });
    if (!res.success) return thaiError(res.message);
    requestId.renew();
    load();
    return "";
  }

  async function create(name: string) {
    if (busy) return;
    setBusy(true);
    setCreateError("");
    const err = await run("adminCreateWard", { name });
    setBusy(false);
    if (err) return setCreateError(err);
    setToast("เพิ่มหอแล้ว");
  }

  async function runConfirm() {
    if (!confirm || busy) return;
    setBusy(true);
    setConfirmError("");
    const { ward } = confirm;
    const err =
      confirm.kind === "rename"
        ? await run("adminRenameWard", { wardId: ward.id, name: confirm.name })
        : await run("adminSetWardActive", { wardId: ward.id, active: false });
    setBusy(false);
    if (err) {
      setConfirmError(confirm.kind === "close" && err === thaiError("Ward has active users") ? usersBlock(ward.wardUserCount) : err);
      return;
    }
    setConfirm(null);
    setRenaming(null);
    setToast(confirm.kind === "rename" ? "เปลี่ยนชื่อหอแล้ว" : "ปิดหอแล้ว");
  }

  async function reopen(w: AdminWard) {
    if (busy) return;
    setBusy(true);
    setPageError("");
    const err = await run("adminSetWardActive", { wardId: w.id, active: true });
    setBusy(false);
    if (err) return setPageError(`เปิดหอ ${w.name} กลับไม่ได้: ${err}`);
    setToast("เปิดหอกลับแล้ว");
  }

  const blockedClose = confirm?.kind === "close" && confirm.ward.wardUserCount > 0;
  return (
    <>
      <div className="flex flex-col gap-1">
        <Link href="/dashboard/settings" className="inline-flex min-h-11 items-center gap-1 self-start font-semibold text-primary">
          <ChevronLeft aria-hidden size={20} />
          ตั้งค่า
        </Link>
        <h1 className="text-2xl">จัดการหอ</h1>
      </div>

      {loadError && (
        <div className="flex flex-col gap-3 rounded-card border border-danger bg-danger-soft p-4 text-danger-text">
          <p role="alert">{loadError}</p>
          <Button variant="secondary" onClick={load} className="self-start">ลองอีกครั้ง</Button>
        </div>
      )}
      {!wards && !loadError && <p className="text-muted-foreground" role="status">กำลังโหลด…</p>}

      {wards && (
        <>
          <WardForm key="create" label="ชื่อหอใหม่" submitLabel="เพิ่มหอ" busy={busy && !confirm} serverError={createError} onSubmit={(n) => void create(n)} />
          {pageError && <p role="alert" className="rounded-control border border-danger bg-danger-soft px-3.5 py-2.5 text-danger-text">{pageError}</p>}
          {renaming && (
            <WardForm
              key={renaming.id}
              label={`ชื่อใหม่ของ ${renaming.name}`}
              submitLabel="ต่อไป"
              initial={renaming.name}
              serverError={renameError}
              onSubmit={(name) => {
                setRenameError("");
                if (name === renaming.name) return setRenameError("ชื่อเหมือนเดิม");
                setConfirmError("");
                setConfirm({ kind: "rename", ward: renaming, name });
              }}
              onCancel={() => setRenaming(null)}
            />
          )}
          <WardList
            wards={wards}
            onRename={(w) => { setRenameError(""); setRenaming(w); }}
            onClose={(w) => { setConfirmError(""); setConfirm({ kind: "close", ward: w }); }}
            onReopen={(w) => void reopen(w)}
          />
        </>
      )}

      {confirm?.kind === "rename" && (
        <Sheet
          title="เปลี่ยนชื่อหอ"
          subtitle={`${confirm.ward.name} → ${confirm.name}`}
          busy={busy}
          error={confirmError}
          confirmLabel="เปลี่ยนชื่อ"
          busyLabel="กำลังบันทึก…"
          backLabel="กลับไปแก้"
          onBack={() => setConfirm(null)}
          onConfirm={() => void runConfirm()}
        >
          <ul className="list-disc pl-5">
            <li>ประวัติเดิมยังอยู่ครบ (ผูกกับหอ ไม่ได้ผูกกับชื่อ)</li>
            <li>ผู้ใช้ที่กำลังกรอกฟอร์มของหอนี้อาจต้องเลือกหอใหม่ และร่างที่ยังไม่บันทึกในเครื่องของหอนี้จะหายไป</li>
          </ul>
        </Sheet>
      )}
      {confirm?.kind === "close" && (
        <Sheet
          title={`ปิดหอ ${confirm.ward.name}`}
          busy={busy}
          error={confirmError}
          confirmDisabled={blockedClose}
          confirmLabel="ปิดหอ"
          busyLabel="กำลังปิดหอ…"
          backLabel="ยกเลิก"
          danger
          onBack={() => setConfirm(null)}
          onConfirm={() => void runConfirm()}
        >
          {blockedClose ? (
            <p role="alert" className="rounded-control border border-danger bg-danger-soft px-3.5 py-2.5 text-danger-text">
              {usersBlock(confirm.ward.wardUserCount)}
            </p>
          ) : (
            <ul className="list-disc pl-5">
              <li>ช่างที่ผูกกับหอนี้จะไม่เห็นหอนี้อีก และส่งรายงานของหอนี้ไม่ได้</li>
              <li>ประวัติทั้งหมดยังอยู่ครบ เปิดหอกลับได้ภายหลังถ้าชื่อไม่ซ้ำกับหอที่เปิดอยู่</li>
            </ul>
          )}
        </Sheet>
      )}
      {toast && <Toast message={toast} onClose={() => setToast(null)} />}
    </>
  );
}
