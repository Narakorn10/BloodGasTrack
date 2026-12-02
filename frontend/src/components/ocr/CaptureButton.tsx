"use client";

import { Camera } from "lucide-react";
import { useId, type ChangeEvent, type Ref } from "react";
import { buttonClass } from "../ui/Button";

interface CaptureButtonProps {
  onFile: (file: File) => void;
  disabled?: boolean;
  inputRef?: Ref<HTMLInputElement>;
}

/** ปุ่มถ่ายรูปหน้าจอ: <input type=file capture> ให้กล้องของระบบจัดการโฟกัส/แฟลชเอง (ไม่ใช้ getUserMedia) */
export function CaptureButton({ onFile, disabled = false, inputRef }: CaptureButtonProps) {
  const id = useId();
  function onChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // เลือกรูปเดิมซ้ำได้ และไม่ค้างอ้างอิงไฟล์
    if (file) onFile(file);
  }
  return (
    <>
      <input ref={inputRef} id={id} type="file" accept="image/*" capture="environment" disabled={disabled} onChange={onChange} className="sr-only peer" />
      <label
        htmlFor={id}
        className={`${buttonClass("secondary", true, "cursor-pointer peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary")} ${disabled ? "pointer-events-none opacity-60" : ""}`}
      >
        <Camera aria-hidden size={20} />
        ถ่ายรูปหน้าจอ
      </label>
    </>
  );
}
