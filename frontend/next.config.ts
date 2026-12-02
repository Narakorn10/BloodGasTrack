import type { NextConfig } from "next";

const mock = process.env.NEXT_PUBLIC_MOCK === "1";

const nextConfig: NextConfig = {
  // build ปกติสลับ mockApi เป็นตัวเปล่า โค้ดจำลองจึงไม่อยู่ใน bundle (ตรวจซ้ำหลัง build โดย scripts/check-no-mock-bundle.mjs)
  turbopack: mock ? {} : { resolveAlias: { "@/lib/mockApi": "./src/lib/mockApi.stub.ts" } },
};

export default nextConfig;
