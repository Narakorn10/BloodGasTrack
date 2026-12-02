"use client";

import { KeyRound, Pencil, Power, PowerOff, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Field, inputClass } from "@/components/ui/Field";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { formatDateTime } from "@/lib/format";
import { ROLE_LABEL, roleLabel } from "@/lib/roles";
import type { AdminUser } from "@/lib/settingsTypes";

interface Props {
  users: AdminUser[];
  /** ชื่อผู้ใช้ของตัวเอง (ปิด/แก้บทบาทตัวเองไม่ได้) */
  selfUsername: string;
  onEdit: (u: AdminUser) => void;
  onReset: (u: AdminUser) => void;
  onToggleActive: (u: AdminUser) => void;
}

const PASSWORD_BADGE = {
  temporary: { level: "low", label: "รหัสชั่วคราว" },
  needs_reset: { level: "replace", label: "ต้องรีเซ็ต" },
} as const;

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function UserList({ users, selfUsername, onEdit, onReset, onToggleActive }: Props) {
  const [query, setQuery] = useState("");
  const [role, setRole] = useState("");
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return users.filter((u) => (!role || u.role === role) && (!q || u.fullName.toLowerCase().includes(q) || u.username.toLowerCase().includes(q)));
  }, [users, query, role]);

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
        <Field label="ค้นหาชื่อ">
          {(control) => (
            <div className="relative">
              <Search aria-hidden size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input {...control} className={`${inputClass} pl-10`} type="search" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" />
            </div>
          )}
        </Field>
        <Field label="บทบาท">
          <select className={inputClass} value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="">ทั้งหมด</option>
            {Object.entries(ROLE_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
      </div>

      <p className="text-sm text-muted-foreground" aria-live="polite">
        แสดง {shown.length} จาก {users.length} คน
      </p>

      {shown.length === 0 && <p className="rounded-card border border-border bg-card p-5">ไม่พบผู้ใช้ที่ตรงกับที่ค้นหา</p>}

      <ul className="flex flex-col gap-3">
        {shown.map((u) => {
          const self = same(u.username, selfUsername);
          const pw = u.passwordStatus === "ok" ? null : PASSWORD_BADGE[u.passwordStatus];
          const placement = u.role === "admin" ? "เห็นทุกหอ" : u.wards.length > 0 ? u.wards.join(", ") : "ยังไม่ผูกหอ";
          return (
            <li key={u.id} className="flex flex-col gap-3 rounded-card border border-border bg-card p-4" aria-label={u.fullName}>
              <div className="flex flex-col gap-1">
                <p className="font-semibold">{u.fullName}{self && <span className="ml-2 text-sm font-normal text-muted-foreground">(คุณ)</span>}</p>
                <p className="break-all text-sm text-muted-foreground">{u.username}</p>
                <p>{roleLabel(u.role)}</p>
                <p className="text-muted-foreground">{placement}</p>
                {u.lastLoginAt && <p className="text-sm text-muted-foreground">เข้าระบบล่าสุด {formatDateTime(u.lastLoginAt)}</p>}
              </div>
              <div className="flex flex-wrap gap-2">
                <StatusBadge level={u.active ? "ok" : "unknown"} label={u.active ? "ใช้งาน" : "ปิดใช้งาน"} />
                {pw && <StatusBadge level={pw.level} label={pw.label} />}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => onEdit(u)} aria-label={`แก้ไข ${u.fullName}`}>
                  <Pencil aria-hidden size={18} />
                  แก้ไข
                </Button>
                <Button variant="secondary" onClick={() => onReset(u)} aria-label={`รีเซ็ตรหัสผ่าน ${u.fullName}`}>
                  <KeyRound aria-hidden size={18} />
                  รีเซ็ตรหัส
                </Button>
                <Button variant="secondary" disabled={self} onClick={() => onToggleActive(u)} aria-label={`${u.active ? "ปิดใช้งาน" : "เปิดใช้งาน"} ${u.fullName}`} aria-describedby={self ? `self-${u.id}` : undefined}>
                  {u.active ? <PowerOff aria-hidden size={18} /> : <Power aria-hidden size={18} />}
                  {u.active ? "ปิดใช้งาน" : "เปิดใช้งาน"}
                </Button>
              </div>
              {self && (
                <p id={`self-${u.id}`} className="text-sm text-muted-foreground">
                  ปิดใช้งานหรือแก้บทบาทบัญชีของตัวเองไม่ได้ (กันไม่ให้ระบบไม่เหลือผู้ดูแล) ให้ผู้ดูแลคนอื่นทำแทน
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
