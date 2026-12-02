// ใช้แทน mockApi.ts ตอน build ปกติ (ไม่ตั้ง NEXT_PUBLIC_MOCK=1) เพื่อไม่ให้โค้ดและข้อมูลจำลองติดไปกับ bundle; ดู next.config.ts
export function mockPost(): never {
  throw new Error("โหมด mock ปิดอยู่ (ตั้ง NEXT_PUBLIC_MOCK=1 ตอน build เพื่อเปิด)");
}
