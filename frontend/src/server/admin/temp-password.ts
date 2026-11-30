import { randomInt } from "node:crypto";
import { TEMP_PASSWORD_ALPHABET, TEMP_PASSWORD_LENGTH } from "./policy";

// สุ่มด้วย crypto.randomInt (ไม่เอนเอียง) · ผู้เรียกต้องไม่ log ค่านี้ และส่งกลับผู้ใช้ครั้งเดียว
export function generateTempPassword(): string {
  let out = "";
  for (let i = 0; i < TEMP_PASSWORD_LENGTH; i++) out += TEMP_PASSWORD_ALPHABET[randomInt(TEMP_PASSWORD_ALPHABET.length)];
  return out;
}
