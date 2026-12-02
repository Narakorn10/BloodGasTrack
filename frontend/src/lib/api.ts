import axios from "axios";
import { expireSession, getSession } from "./session";

// โหมดจำลองสำหรับ dev เท่านั้น (ห้ามเปิดใน Vercel); ไม่เปิดเองจากค่า env อื่น
export const isMockMode = process.env.NEXT_PUBLIC_MOCK === "1";

const ENDPOINT = "/api/rpc";
const TIMEOUT_MS = 20_000;
/** ข้อความที่ api.post คืนเมื่อติดต่อเซิร์ฟเวอร์ไม่ได้ (ให้หน้าจอแปลเป็นภาษาไทย ดู lib/messages.ts) */
export const NETWORK_ERROR = "NETWORK_ERROR";

export type ApiResponse = {
  success?: boolean;
  message?: string;
  sessionToken?: string;
  [key: string]: unknown;
};

interface ApiPayload {
  ward?: string;
  username?: string;
  password?: string;
  sessionToken?: string;
  data?: Record<string, unknown>;
  [key: string]: unknown;
}

// session หมดอายุ: เก็บร่างที่กรอกค้างไว้ ลบ session แล้วไปหน้าล็อกอิน (กลับมาที่หน้าเดิมหลังล็อกอินใหม่)
function onUnauthorized() {
  try {
    const here = window.location.pathname;
    if (here === "/login") return;
    expireSession(`${here}${window.location.search}`);
    window.location.assign("/login");
  } catch {
    // ไม่มีหน้าต่าง (ฝั่งเซิร์ฟเวอร์): ไม่ต้องทำอะไร
  }
}

export const api = {
  async post(action: string, payload: ApiPayload = {}): Promise<ApiResponse> {
    // password ส่งเฉพาะตอน login; action อื่นส่ง sessionToken และ field อื่นตามที่ส่งมา (รวม username เช่น adminCreateUser)
    const { password, sessionToken: given, ...rest } = payload;
    const request =
      action === "login"
        ? { action, password, ...rest }
        : { action, sessionToken: given ?? getSession()?.token, ...rest };

    // อ่าน env ตรงนี้เพื่อให้ตอน build ปกติ เงื่อนไขเป็น false และโค้ด mock ไม่ถูกรวมใน bundle (ตรวจโดย scripts/check-no-mock-bundle.mjs)
    if (process.env.NEXT_PUBLIC_MOCK === "1") {
      const { mockPost } = await import("@/lib/mockApi");
      return mockPost(action, payload);
    }

    try {
      const response = await axios.post(ENDPOINT, request, { timeout: TIMEOUT_MS });
      const data = response.data as ApiResponse;
      if (action !== "login" && action !== "logout" && data?.message === "Unauthorized") onUnauthorized();
      return data;
    } catch {
      return { success: false, message: NETWORK_ERROR };
    }
  },
};
