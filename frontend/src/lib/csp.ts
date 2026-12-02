// Content-Security-Policy ของเว็บ (ใช้ใน next.config.ts) — ให้เบราว์เซอร์บล็อกการส่งรูปออกนอกเครื่อง แม้โค้ดหรือไลบรารีจะพยายาม
// เหตุผลแต่ละข้อ:
// - connect-src 'self': fetch/XHR/sendBeacon/WebSocket ไปได้เฉพาะเว็บตัวเอง (/api/rpc)
// - worker-src 'self': Web Worker ของ OCR โหลดจาก /ocr/worker.min.js ตรง ๆ (ตั้ง workerBlobURL:false) ไม่ต้องใช้ blob:
// - script-src ... 'wasm-unsafe-eval': ถ้ามี script-src ต้องมีค่านี้ ไม่งั้น WebAssembly ของ OCR ถูกบล็อกเงียบ ๆ
//   'unsafe-inline' จำเป็นเพราะ Next ฝังสคริปต์เริ่มต้นหน้า (ถ้าจะตัดต้องใช้ nonce ซึ่งบังคับให้ทุกหน้า render ตอนขอ)
// - img-src/form-action: ปิดช่องส่งข้อมูลทางรูป (beacon) และฟอร์ม ไปโดเมนอื่น
// ข้อควรระวัง: เบราว์เซอร์ใช้ CSP จาก "คำตอบของหน้า" ที่โหลดครั้งแรก (ไม่ใช่หน้าที่ไปต่อด้วย client navigation) จึงตั้งทุกหน้า
// และ Worker ใช้ CSP จากคำตอบของไฟล์ worker เอง ไม่ใช่ของหน้า จึงต้องตั้งให้ /ocr/* ด้วย (OCR_ASSET_CSP)
export const APP_CSP = [
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
  "connect-src 'self'",
  "worker-src 'self'",
  "img-src 'self' data:",
  "form-action 'self'",
].join("; ");

export const OCR_ASSET_CSP = ["script-src 'self' 'wasm-unsafe-eval'", "connect-src 'self'"].join("; ");
