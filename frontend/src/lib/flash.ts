// ข้อความสั้น ๆ ที่ฝากไว้แสดงในหน้าถัดไป (เช่น "บันทึกแล้ว" หลังกลับหน้าหลัก); อ่านแล้วลบ
const KEY = "bgt_flash";

export function setFlash(message: string): void {
  try {
    sessionStorage.setItem(KEY, message);
  } catch {
    // ไม่มี storage: ไม่แสดงข้อความ ไม่กระทบการบันทึก
  }
}

export function takeFlash(): string | null {
  try {
    const v = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return v;
  } catch {
    return null;
  }
}
