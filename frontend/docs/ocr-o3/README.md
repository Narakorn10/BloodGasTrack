# ภาพหน้าจอ OCR O3 — **ไม่มีไฟล์รูปใน repo**

`frontend/.gitignore` กันไฟล์รูปทุกชนิด (`*.png`, `*.jpg` ฯลฯ — repo สาธารณะ ห้ามมีรูปจริง/ข้อมูลจริง) ภาพประกอบรายงานของ O3 จึง **ไม่ได้อยู่ใน repo**
(ภาพทั้งหมดมาจากรูปสังเคราะห์ที่วาดเอง `src/test/synth-screen.ts` ไม่มีข้อมูลจริง)

สร้างภาพขึ้นใหม่ได้ในเครื่อง (ไฟล์จะไปอยู่ที่โฟลเดอร์ที่ตั้งใน `E2E_SHOTS` นอก repo):

```
NEXT_PUBLIC_MOCK=1 npx next build && npx next start -p 4320 &
PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core/index.mjs E2E_SHOTS=/tmp/shots E2E_WIDTH=360 npx tsx scripts/e2e-browser.mts
```

ได้ภาพ: `landscape-1-picker` (วางกรอบ) · `landscape-2-reading` (กำลังอ่าน) · `landscape-3-form` (เติมฟอร์มแล้ว) ·
`landscape-4-review` (หน้ายืนยัน) · `failure-1-manual-ok` (อ่านล้มแล้วกรอกเองได้)
ถ้าไม่ตั้ง `E2E_SHOTS` สคริปต์จะไม่เขียนไฟล์ใด ๆ ลงโฟลเดอร์ปัจจุบัน
