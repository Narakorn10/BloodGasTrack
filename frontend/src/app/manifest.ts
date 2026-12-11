import type { MetadataRoute } from "next";

// ให้กด "เพิ่มลงหน้าจอโฮม" แล้วเปิดเต็มจอเหมือนแอป
// ตั้งใจไม่มี service worker (ไม่ทำออฟไลน์): ข้อมูลที่บันทึกต้องส่งถึงเซิร์ฟเวอร์ทันที ไม่ค้างหรือส่งซ้ำจากเครื่อง
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "BloodGasTrack",
    short_name: "BloodGas",
    description: "บันทึกสถานะน้ำยาเครื่อง Blood Gas ของหอผู้ป่วย",
    lang: "th",
    start_url: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#0e7490",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
