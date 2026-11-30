"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { Field, inputClass } from "@/components/ui/Field";
import { api } from "@/lib/api";
import { thaiError } from "@/lib/messages";
import { ROLE_LABEL } from "@/lib/roles";
import type { AdminUser } from "@/lib/settingsTypes";
import { useRequestId } from "@/lib/useRequestId";
import { USERNAME_MAX_LENGTH, USERNAME_MIN_LENGTH, USERNAME_PATTERN } from "@/server/admin/policy";

type Role = "admin" | "ward" | "technician";
const ROLES: Role[] = ["ward", "technician", "admin"];

export interface UserFormResult {
  kind: "created" | "updated";
  fullName: string;
  username: string;
  temporaryPassword: string | null;
}

interface Props {
  /** ไม่มี = เพิ่มผู้ใช้ใหม่ · มี = แก้ผู้ใช้นี้ */
  user?: AdminUser;
  /** ชื่อหอที่เปิดอยู่ */
  wardNames: string[];
  /** บัญชีของตัวเอง: เปลี่ยนบทบาทไม่ได้ */
  isSelf?: boolean;
  onDone: (r: UserFormResult) => void;
  onCancel: () => void;
}

export function UserForm({ user, wardNames, isSelf = false, onDone, onCancel }: Props) {
  const editing = !!user;
  const [username, setUsername] = useState("");
  const [fullName, setFullName] = useState(user?.fullName ?? "");
  const [role, setRole] = useState<Role>((user?.role as Role | undefined) ?? "ward");
  const [ward, setWard] = useState(user?.role === "ward" ? user.ward : "");
  const [wards, setWards] = useState<string[]>(user?.role === "technician" ? user.wards : []);
  const [company, setCompany] = useState(user?.company ?? "");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRequestId();

  const uname = username.trim();
  const errors = {
    username: editing ? "" : uname.length < USERNAME_MIN_LENGTH || uname.length > USERNAME_MAX_LENGTH || !USERNAME_PATTERN.test(uname)
      ? `ชื่อผู้ใช้ยาว ${USERNAME_MIN_LENGTH}–${USERNAME_MAX_LENGTH} ตัว ใช้ตัวพิมพ์เล็ก a–z ตัวเลข . _ - เท่านั้น` : "",
    fullName: fullName.trim() === "" ? "กรุณากรอกชื่อ-นามสกุล" : "",
    ward: role === "ward" && ward === "" ? "กรุณาเลือกหอ" : "",
    wards: role === "technician" && wards.length === 0 ? "ต้องเลือกอย่างน้อย 1 หอ" : "",
  };
  const show = (k: keyof typeof errors) => (touched ? errors[k] || undefined : undefined);

  function payload() {
    const placement = role === "ward" ? { ward } : role === "technician" ? { wards: [...wards].sort() } : {};
    const base = { fullName: fullName.trim(), role, company: role === "technician" ? company.trim() : editing ? (user?.company ?? "") : "", ...placement };
    return editing ? { ...base, userId: user.id } : { ...base, username: uname };
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setTouched(true);
    setError("");
    if (Object.values(errors).some(Boolean)) return;
    setBusy(true);
    const body = payload();
    const res = await api.post(editing ? "adminUpdateUser" : "adminCreateUser", { ...body, requestId: requestId.get(JSON.stringify(body)) });
    if (!res.success) {
      setError(thaiError(res.message));
      setBusy(false);
      return;
    }
    requestId.renew();
    setBusy(false);
    onDone({
      kind: editing ? "updated" : "created",
      fullName: fullName.trim(),
      username: editing ? user.username : uname,
      temporaryPassword: typeof res.temporaryPassword === "string" ? res.temporaryPassword : null,
    });
  }

  const toggleWard = (w: string) => setWards((cur) => (cur.includes(w) ? cur.filter((x) => x !== w) : [...cur, w]));

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5 rounded-card border border-border bg-card p-5">
      <h2 className="text-xl">{editing ? "แก้ไขผู้ใช้" : "เพิ่มผู้ใช้"}</h2>

      {editing ? (
        <p className="text-muted-foreground">
          ชื่อผู้ใช้ <span className="font-semibold text-foreground">{user.username}</span> (เปลี่ยนไม่ได้)
        </p>
      ) : (
        <Field label="ชื่อผู้ใช้" hint={`ตัวพิมพ์เล็ก a–z ตัวเลข . _ - ยาว ${USERNAME_MIN_LENGTH}–${USERNAME_MAX_LENGTH} ตัว เปลี่ยนไม่ได้หลังสร้าง`} error={show("username")}>
          <input className={inputClass} name="username" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
        </Field>
      )}

      <Field label="ชื่อ-นามสกุล" error={show("fullName")}>
        <input className={inputClass} name="fullName" value={fullName} onChange={(e) => setFullName(e.target.value)} autoComplete="off" />
      </Field>

      <Field label="บทบาท" hint={isSelf ? "แก้บทบาทของบัญชีตัวเองไม่ได้ (กันไม่ให้ระบบไม่เหลือผู้ดูแล)" : undefined}>
        <select className={inputClass} value={role} onChange={(e) => setRole(e.target.value as Role)} disabled={isSelf}>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]}
            </option>
          ))}
        </select>
      </Field>

      {role === "ward" && (
        <Field label="หอ" error={show("ward")}>
          <select className={inputClass} value={ward} onChange={(e) => setWard(e.target.value)}>
            <option value="">เลือกหอ</option>
            {wardNames.map((w) => (
              <option key={w} value={w}>
                {w}
              </option>
            ))}
          </select>
        </Field>
      )}

      {role === "technician" && (
        <>
          <fieldset className="flex flex-col gap-1.5" aria-describedby={show("wards") ? "wards-err" : undefined}>
            <legend className="mb-1.5 text-sm font-semibold">หอที่ดูแล (เลือกได้หลายหอ)</legend>
            {wardNames.map((w) => (
              <label key={w} className="flex min-h-11 items-center gap-3 rounded-control border border-input bg-card px-3.5">
                <input type="checkbox" className="size-5 accent-primary" checked={wards.includes(w)} onChange={() => toggleWard(w)} />
                {w}
              </label>
            ))}
            {show("wards") && (
              <p id="wards-err" role="alert" className="text-sm text-danger-text">
                {show("wards")}
              </p>
            )}
          </fieldset>
          <Field label="บริษัท (ไม่บังคับ)">
            <input className={inputClass} name="company" value={company} onChange={(e) => setCompany(e.target.value)} autoComplete="off" />
          </Field>
        </>
      )}

      {role === "admin" && <p className="text-muted-foreground">ผู้ดูแลระบบเห็นทุกหอ ไม่ต้องผูกกับหอ</p>}
      {!editing && <p className="text-muted-foreground">ระบบจะสุ่มรหัสชั่วคราวให้ แสดงครั้งเดียวหลังบันทึก</p>}

      {error && (
        <p role="alert" className="rounded-control border border-danger bg-danger-soft px-3.5 py-2.5 text-danger-text">
          {error}
        </p>
      )}
      <div className="flex gap-3">
        <Button variant="secondary" onClick={onCancel} disabled={busy} className="flex-1">
          ยกเลิก
        </Button>
        <Button type="submit" loading={busy} loadingText="กำลังบันทึก…" className="flex-[2]">
          {editing ? "บันทึกการแก้ไข" : "เพิ่มผู้ใช้"}
        </Button>
      </div>
    </form>
  );
}
