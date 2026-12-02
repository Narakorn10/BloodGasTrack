"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { api } from "@/lib/api";
import { passwordRuleText, thaiError } from "@/lib/messages";
import { useRequestId } from "@/lib/useRequestId";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/server/admin/policy";
import { PasswordInput } from "./PasswordInput";

interface Props {
  username: string;
  /** เปลี่ยนสำเร็จ (ฟอร์มล้างช่องรหัสทั้งหมดก่อนเรียก) */
  onChanged: () => void | Promise<void>;
}

const len = (s: string) => [...s].length;

/** ฟอร์มเปลี่ยนรหัสของตัวเอง ใช้ทั้งหน้าบัญชีของฉันและหน้าบังคับเปลี่ยนรหัส · รหัสอยู่ใน state ของฟอร์มเท่านั้น (ไม่เขียน storage/URL) */
export function ChangePasswordForm({ username, onChanged }: Props) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [touched, setTouched] = useState(false);
  // รหัสไม่เข้า payloadKey: ครั้งที่ล้มเหลวไม่เขียนอะไร ใช้ id เดิมซ้ำได้ · สำเร็จแล้ว renew
  const requestId = useRequestId();

  const newError = !touched
    ? ""
    : next.trim() === ""
      ? "กรุณากรอกรหัสผ่านใหม่"
      : len(next) < PASSWORD_MIN_LENGTH || len(next) > PASSWORD_MAX_LENGTH
        ? passwordRuleText()
        : next.trim().toLowerCase() === username.trim().toLowerCase()
          ? "รหัสผ่านใหม่ต้องไม่เหมือนชื่อผู้ใช้"
          : next === current
            ? "รหัสผ่านใหม่ต้องไม่ซ้ำรหัสเดิม"
            : "";
  const currentError = touched && current === "" ? "กรุณากรอกรหัสผ่านปัจจุบัน" : "";
  const confirmError = touched && confirm !== next ? "รหัสผ่านใหม่สองช่องไม่ตรงกัน" : "";

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setTouched(true);
    setError("");
    const invalid =
      current === "" || next.trim() === "" || len(next) < PASSWORD_MIN_LENGTH || len(next) > PASSWORD_MAX_LENGTH ||
      next.trim().toLowerCase() === username.trim().toLowerCase() || next === current || confirm !== next;
    if (invalid) return;
    setBusy(true);
    const res = await api.post("changePassword", { currentPassword: current, newPassword: next, requestId: requestId.get("change-password") });
    if (!res.success) {
      // หน้านี้ "Invalid credentials" แปลว่ารหัสปัจจุบันผิดเท่านั้น (หน้า login ใช้ข้อความเดิมจาก thaiError)
      setError(res.message === "Invalid credentials" ? "รหัสผ่านปัจจุบันไม่ถูกต้อง" : thaiError(res.message));
      setBusy(false);
      return;
    }
    requestId.renew();
    setCurrent("");
    setNext("");
    setConfirm("");
    setTouched(false);
    setBusy(false);
    await onChanged();
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      <PasswordInput label="รหัสผ่านปัจจุบัน" name="current-password" autoComplete="current-password" value={current} onChange={setCurrent} error={currentError} />
      <PasswordInput label="รหัสผ่านใหม่" name="new-password" autoComplete="new-password" value={next} onChange={setNext} hint={passwordRuleText()} error={newError} />
      <PasswordInput label="ยืนยันรหัสผ่านใหม่" name="confirm-password" autoComplete="new-password" value={confirm} onChange={setConfirm} error={confirmError} />
      {error && (
        <p role="alert" className="rounded-control border border-danger bg-danger-soft px-3.5 py-2.5 text-danger-text">
          {error}
        </p>
      )}
      <Button type="submit" block loading={busy} loadingText="กำลังเปลี่ยนรหัสผ่าน…">
        เปลี่ยนรหัสผ่าน
      </Button>
    </form>
  );
}
