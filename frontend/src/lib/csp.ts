// Content-Security-Policy ของเว็บ (ใช้ใน next.config.ts)
// ขอบเขตจริงของมัน (อย่าเข้าใจผิด): เป็นเกราะกัน "ไลบรารี/โค้ดของเราเผลอส่งรูปหรือข้อมูลออกนอกเว็บ" ด้วย fetch/XHR/sendBeacon/WebSocket/
// รูป/ฟอร์ม/Worker ภายนอก — ไม่ใช่เกราะกัน XSS (script-src ต้องมี 'unsafe-inline' เพราะ Next ฝังสคริปต์เริ่มต้นหน้า ถ้าไม่ใช้ nonce)
// และไม่กัน "การนำทางหน้า" ไปเว็บอื่น (เช่น location.href ที่แนบข้อมูลใน URL) เพราะ CSP ไม่มีคำสั่งคุม navigation
// เหตุผลแต่ละข้อ:
// - connect-src 'self': fetch/XHR/sendBeacon/WebSocket ไปได้เฉพาะเว็บตัวเอง (/api/rpc)
// - worker-src 'self': Web Worker ของ OCR โหลดจาก /ocr/worker.min.js ตรง ๆ (ตั้ง workerBlobURL:false) ไม่ต้องใช้ blob:
// - script-src ... 'wasm-unsafe-eval': ถ้ามี script-src ต้องมีค่านี้ ไม่งั้น WebAssembly ของ OCR ถูกบล็อกเงียบ ๆ
// - img-src/form-action/font-src: ปิดช่องส่งข้อมูลทางรูป (beacon) ฟอร์ม และฟอนต์ ไปโดเมนอื่น
// - frame-src/object-src 'none', base-uri 'self': ไม่มี iframe/plugin ภายนอก และไม่ให้เปลี่ยนฐาน URL ของลิงก์
// - frame-ancestors 'none': ไม่ให้เว็บอื่นฝังหน้านี้
// ข้อควรระวัง: เบราว์เซอร์ใช้ CSP จาก "คำตอบของหน้า" ที่โหลดครั้งแรก (ไม่ใช่หน้าที่ไปต่อด้วย client navigation) จึงตั้งทุกหน้า
// และ Worker ใช้ CSP จากคำตอบของไฟล์ worker เอง ไม่ใช่ของหน้า จึงต้องตั้งให้ /ocr/* ด้วย (OCR_ASSET_CSP)
export const APP_CSP = [
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
  "connect-src 'self'",
  "worker-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "form-action 'self'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join("; ");

export const OCR_ASSET_CSP = ["script-src 'self' 'wasm-unsafe-eval'", "connect-src 'self'"].join("; ");
