import type { Metadata, Viewport } from "next";
import { IBM_Plex_Sans_Thai_Looped } from "next/font/google";
import "./globals.css";

// ฝังฟอนต์กับเว็บตอน build (ไม่โหลดจาก Google ตอนเปิดหน้า)
const plexThai = IBM_Plex_Sans_Thai_Looped({
  weight: ["400", "600"],
  subsets: ["thai", "latin"],
  display: "swap",
  variable: "--font-plex-thai",
});

export const metadata: Metadata = {
  title: "BloodGasTrack",
  description: "บันทึกสถานะน้ำยาเครื่อง Blood Gas ของหอผู้ป่วย",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0e7490",
  interactiveWidget: "resizes-content",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="th" className={`${plexThai.variable} h-full`}>
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
