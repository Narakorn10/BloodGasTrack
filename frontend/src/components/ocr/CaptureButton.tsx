"use client";

import { Camera, Images } from "lucide-react";
import { useId, type ChangeEvent, type ReactNode, type Ref } from "react";
import { Button, buttonClass } from "../ui/Button";

interface CaptureButtonProps {
  onFile: (file: File) => void;
  disabled?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  /** มีค่า = ปุ่มถ่ายรูปเปิดกล้องในแอป (มีกรอบเล็ง) แทนกล้องของเครื่อง */
  onCamera?: () => void;
  cameraRef?: Ref<HTMLButtonElement>;
}

interface PickerProps {
  onFile: (file: File) => void;
  disabled: boolean;
  inputRef?: Ref<HTMLInputElement>;
  /** true = เปิดกล้องหลังทันที; false = ไม่ใส่ capture เพื่อให้ iOS/Android เปิดคลังรูป (หรือให้เลือกกล้อง/คลัง) */
  camera: boolean;
  children: ReactNode;
}

function FilePicker({ onFile, disabled, inputRef, camera, children }: PickerProps) {
  const id = useId();
  function onChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // เลือกรูปเดิมซ้ำได้ และไม่ค้างอ้างอิงไฟล์
    if (file) onFile(file);
  }
  return (
    // ห่อเป็นคู่ ๆ เพื่อให้ peer-focus ของแต่ละปุ่มไม่ปนกัน
    <div>
      <input
        ref={inputRef}
        id={id}
        type="file"
        accept="image/*"
        {...(camera ? { capture: "environment" as const } : {})}
        disabled={disabled}
        onChange={onChange}
        className="sr-only peer"
      />
      <label
        htmlFor={id}
        className={`${buttonClass(camera ? "secondary" : "ghost", true, "cursor-pointer peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary")} ${disabled ? "pointer-events-none opacity-60" : ""}`}
      >
        {children}
      </label>
    </div>
  );
}

/**
 * ปุ่มรับรูปหน้าจอ 2 ทาง:
 * - ถ่ายรูป: กล้องในแอปที่มีกรอบเล็ง; เบราว์เซอร์ที่ไม่รองรับใช้ <input type=file capture> เปิดกล้องของเครื่อง
 * - เลือกจากคลังรูปภาพ: <input type=file> ไม่มี capture (บน iOS ถ้าใส่ capture จะข้ามคลังรูปไปเปิดกล้องเลย)
 */
export function CaptureButton({ onFile, disabled = false, inputRef, onCamera, cameraRef }: CaptureButtonProps) {
  return (
    <div className="flex flex-col gap-2">
      {onCamera ? (
        <Button ref={cameraRef} variant="secondary" disabled={disabled} onClick={onCamera}>
          <Camera aria-hidden size={20} />
          ถ่ายรูปหน้าจอ
        </Button>
      ) : (
        <FilePicker onFile={onFile} disabled={disabled} inputRef={inputRef} camera>
          <Camera aria-hidden size={20} />
          ถ่ายรูปหน้าจอ
        </FilePicker>
      )}
      <FilePicker onFile={onFile} disabled={disabled} camera={false}>
        <Images aria-hidden size={20} />
        เลือกรูปจากคลังรูปภาพ
      </FilePicker>
    </div>
  );
}
