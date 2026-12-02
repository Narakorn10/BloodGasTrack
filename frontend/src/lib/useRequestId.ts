import { useState } from "react";

export interface RequestId {
  /** id ของคำขอปัจจุบัน: ข้อมูลเดิม → id เดิม (กดซ้ำ/ลองใหม่เซิร์ฟเวอร์ไม่ทำซ้ำ) · ข้อมูลเปลี่ยน → id ใหม่ */
  get: (payloadKey: string) => string;
  /** เรียกเมื่อคำขอสำเร็จแล้ว: คำขอถัดไปที่ข้อมูลเหมือนเดิมต้องเป็นคำขอใหม่ ไม่ใช่การส่งซ้ำ */
  renew: () => void;
}

function createRequestId(): RequestId {
  let current: { key: string; id: string } | null = null;
  return {
    get(payloadKey) {
      if (current?.key !== payloadKey) current = { key: payloadKey, id: crypto.randomUUID() };
      return current.id;
    },
    renew() {
      current = null;
    },
  };
}

/**
 * requestId สำหรับ action ที่เขียนข้อมูล · ถ้าข้อมูลที่ส่งเปลี่ยนต้องได้ id ใหม่
 * (ไม่งั้นคำขอที่แก้แล้วจะถูกมองเป็นคำขอเดิมและถูกข้ามเงียบ ๆ) · payloadKey ห้ามมีรหัสผ่าน
 */
export function useRequestId(): RequestId {
  return useState(createRequestId)[0];
}
