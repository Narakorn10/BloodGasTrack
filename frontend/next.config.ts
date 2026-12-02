import type { NextConfig } from "next";
import { APP_CSP, OCR_ASSET_CSP } from "./src/lib/csp";

const mock = process.env.NEXT_PUBLIC_MOCK === "1";

const nextConfig: NextConfig = {
  // build ปกติสลับ mockApi เป็นตัวเปล่า โค้ดจำลองจึงไม่อยู่ใน bundle (ตรวจซ้ำหลัง build โดย scripts/check-no-mock-bundle.mjs)
  turbopack: mock ? {} : { resolveAlias: { "@/lib/mockApi": "./src/lib/mockApi.stub.ts" } },
  // CSP กันรูปรั่ว (เหตุผลอยู่ใน src/lib/csp.ts): หน้าเว็บทั้งหมด + ไฟล์ Worker ของ OCR แยกกัน (Worker ใช้ CSP ของไฟล์ตัวเอง)
  async headers() {
    return [
      { source: "/((?!ocr/).*)", headers: [{ key: "Content-Security-Policy", value: APP_CSP }] },
      {
        source: "/ocr/:path*",
        headers: [
          { key: "Content-Security-Policy", value: OCR_ASSET_CSP },
          // ไฟล์ OCR (~5 MB) ชื่อไม่มี hash: แคช 1 วัน (+ ใช้ของเก่าระหว่างโหลดใหม่ได้ 7 วัน) ไม่ใช้ immutable เพื่อให้ไฟล์ใหม่ถึงผู้ใช้ภายในวันเดียว
          { key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" },
        ],
      },
    ];
  },
};

export default nextConfig;
