"use client";

import { ChevronLeft, UserPlus } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { TempPasswordSheet } from "@/components/settings/TempPasswordSheet";
import { UserForm, type UserFormResult } from "@/components/settings/UserForm";
import { UserList } from "@/components/settings/UserList";
import { Button } from "@/components/ui/Button";
import { Sheet } from "@/components/ui/Sheet";
import { Toast } from "@/components/ui/Toast";
import { api } from "@/lib/api";
import { thaiError } from "@/lib/messages";
import { isAdmin } from "@/lib/roles";
import type { AdminUser, AdminWard } from "@/lib/settingsTypes";
import { useSession } from "@/lib/sessionContext";
import { useRequestId } from "@/lib/useRequestId";

type View = { type: "list" } | { type: "create" } | { type: "edit"; user: AdminUser };
type Confirm = { kind: "reset" | "deactivate" | "activate"; user: AdminUser };
type Temp = { kind: "created" | "reset"; fullName: string; username: string; password: string | null };

const CONFIRM_TEXT: Record<Confirm["kind"], { title: string; confirm: string; effects: string[] }> = {
  reset: {
    title: "รีเซ็ตรหัสผ่านของ",
    confirm: "รีเซ็ตรหัสผ่าน",
    effects: ["ผู้ใช้นี้จะออกจากระบบทุกเครื่องทันที", "รหัสเดิมใช้ไม่ได้อีก", "ระบบจะสุ่มรหัสชั่วคราวให้ แสดงครั้งเดียว และผู้ใช้ต้องตั้งรหัสใหม่ตอนเข้าระบบ"],
  },
  deactivate: {
    title: "ปิดใช้งาน",
    confirm: "ปิดใช้งาน",
    effects: ["ผู้ใช้นี้จะออกจากระบบทุกเครื่องทันที", "เข้าสู่ระบบไม่ได้จนกว่าจะเปิดใช้งานกลับ", "ประวัติที่เคยบันทึกยังอยู่ครบ"],
  },
  activate: {
    title: "เปิดใช้งาน",
    confirm: "เปิดใช้งาน",
    effects: ["ผู้ใช้นี้เข้าสู่ระบบได้อีกครั้งด้วยรหัสผ่านเดิม", "เครื่องที่เคยออกจากระบบไปแล้วต้องล็อกอินใหม่"],
  },
};

export default function UsersPage() {
  const { user: me } = useSession();
  if (!isAdmin(me.role)) {
    return (
      <>
        <h1 className="text-2xl">จัดการผู้ใช้</h1>
        <p role="alert" className="rounded-card border border-border bg-card p-5">เฉพาะผู้ดูแลระบบ</p>
        <Link href="/dashboard/settings" className="inline-flex min-h-11 items-center font-semibold text-primary">กลับไปเมนูตั้งค่า</Link>
      </>
    );
  }
  return <UsersAdmin selfUsername={me.username} />;
}

function UsersAdmin({ selfUsername }: { selfUsername: string }) {
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [wardNames, setWardNames] = useState<string[]>([]);
  const [loadError, setLoadError] = useState("");
  const [view, setView] = useState<View>({ type: "list" });
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [confirmError, setConfirmError] = useState("");
  const [busy, setBusy] = useState(false);
  const [temp, setTemp] = useState<Temp | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const requestId = useRequestId();

  const [attempt, setAttempt] = useState(0);
  const load = () => setAttempt((n) => n + 1);

  useEffect(() => {
    let stale = false;
    void Promise.all([api.post("adminListUsers"), api.post("adminListWards")]).then(([u, w]) => {
      if (stale) return;
      if (!u.success || !Array.isArray(u.users)) return setLoadError(thaiError(u.message));
      if (!w.success || !Array.isArray(w.wards)) return setLoadError(thaiError(w.message));
      setLoadError("");
      setUsers(u.users as AdminUser[]);
      setWardNames((w.wards as AdminWard[]).filter((x) => x.active).map((x) => x.name));
    });
    return () => {
      stale = true;
    };
  }, [attempt]);

  function onFormDone(r: UserFormResult) {
    setView({ type: "list" });
    if (r.kind === "created") setTemp({ kind: "created", fullName: r.fullName, username: r.username, password: r.temporaryPassword });
    else setToast("บันทึกการแก้ไขแล้ว");
    load();
  }

  async function runConfirm() {
    if (!confirm || busy) return;
    const { kind, user } = confirm;
    setBusy(true);
    setConfirmError("");
    const body = kind === "reset" ? { userId: user.id } : { userId: user.id, active: kind === "activate" };
    const res = await api.post(kind === "reset" ? "adminResetPassword" : "adminSetUserActive", { ...body, requestId: requestId.get(`${kind}:${user.id}`) });
    setBusy(false);
    if (!res.success) return setConfirmError(thaiError(res.message));
    requestId.renew();
    setConfirm(null);
    if (kind === "reset") setTemp({ kind: "reset", fullName: user.fullName, username: user.username, password: typeof res.temporaryPassword === "string" ? res.temporaryPassword : null });
    else setToast(kind === "activate" ? "เปิดใช้งานแล้ว" : "ปิดใช้งานแล้ว");
    load();
  }

  const text = confirm && CONFIRM_TEXT[confirm.kind];
  return (
    <>
      <div className="flex flex-col gap-1">
        <Link href="/dashboard/settings" className="inline-flex min-h-11 items-center gap-1 self-start font-semibold text-primary">
          <ChevronLeft aria-hidden size={20} />
          ตั้งค่า
        </Link>
        <h1 className="text-2xl">จัดการผู้ใช้</h1>
      </div>

      {loadError && (
        <div className="flex flex-col gap-3 rounded-card border border-danger bg-danger-soft p-4 text-danger-text">
          <p role="alert">{loadError}</p>
          <Button variant="secondary" onClick={load} className="self-start">ลองอีกครั้ง</Button>
        </div>
      )}
      {!users && !loadError && <p className="text-muted-foreground" role="status">กำลังโหลด…</p>}

      {users && view.type === "list" && (
        <>
          <Button onClick={() => setView({ type: "create" })} className="self-start">
            <UserPlus aria-hidden size={18} />
            เพิ่มผู้ใช้
          </Button>
          <UserList
            users={users}
            selfUsername={selfUsername}
            onEdit={(user) => setView({ type: "edit", user })}
            onReset={(user) => { setConfirmError(""); setConfirm({ kind: "reset", user }); }}
            onToggleActive={(user) => { setConfirmError(""); setConfirm({ kind: user.active ? "deactivate" : "activate", user }); }}
          />
        </>
      )}
      {users && view.type !== "list" && (
        <UserForm
          key={view.type === "edit" ? view.user.id : "new"}
          user={view.type === "edit" ? view.user : undefined}
          isSelf={view.type === "edit" && view.user.username.trim().toLowerCase() === selfUsername.trim().toLowerCase()}
          wardNames={wardNames}
          onDone={onFormDone}
          onCancel={() => setView({ type: "list" })}
        />
      )}

      {confirm && text && (
        <Sheet
          title={`${text.title} ${confirm.user.fullName}`}
          subtitle={confirm.user.username}
          busy={busy}
          error={confirmError}
          confirmLabel={text.confirm}
          busyLabel="กำลังดำเนินการ…"
          backLabel="ยกเลิก"
          danger={confirm.kind !== "activate"}
          onBack={() => setConfirm(null)}
          onConfirm={() => void runConfirm()}
        >
          <ul className="list-disc pl-5">
            {text.effects.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </Sheet>
      )}

      {temp && <TempPasswordSheet {...temp} onClose={() => setTemp(null)} />}
      {toast && <Toast message={toast} onClose={() => setToast(null)} />}
    </>
  );
}
