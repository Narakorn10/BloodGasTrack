# public/ocr — self-hosted OCR assets (no CDN)

Served from our own origin so no image or request leaves the site. Do not edit these files by hand.

| File | Origin | sha256 |
|---|---|---|
| `worker.min.js` | npm `tesseract.js@5.1.1` → `dist/worker.min.js` | `aca1229639fc9907d86f96e825955a2b7c5716d17f3bc3acd71f9c7ab66181fc` |
| `tesseract-core-simd-lstm.js` | npm `tesseract.js-core@5.1.1` (same name) | `4135a3f6f1cccf3bc92058c1273c49bb4cff6356e1ba15d1b8b4e76e9890526b` |
| `tesseract-core-simd-lstm.wasm` | npm `tesseract.js-core@5.1.1` (same name) | `66b601224a0c4a8977bc9d92dd39841189f9ca22cc4122fcd7208cdb0961eeef` |
| `eng.traineddata.gz` | gzip of `eng.traineddata` from github.com/tesseract-ocr/tessdata_fast (Apache-2.0) | gz: `c29f4a5ebc4ef609dd18a7a188153ca99dc3eeda5180e354f9c5c41d15c29b01` |
| (inside the .gz) | `eng.traineddata`, checked equal to upstream | `7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2` |

Verify: `sha256sum *` ; `zcat eng.traineddata.gz | sha256sum` ;
compare the first three with the same files in `node_modules/tesseract.js(-core)` after `npm ci`
(the lockfile pins 5.1.1); compare the last with `curl -L https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/main/eng.traineddata | sha256sum`.
(gz bytes depend on the gzip tool/level, so only the decompressed hash is a stable check.)

## Licenses (all Apache-2.0, plus MIT/BSD notices bundled in the worker)
- `tesseract.js.LICENSE` — tesseract.js 5.1.1 (copied from the npm package `LICENSE.md`)
- `tesseract.js-core.LICENSE` — tesseract.js-core 5.1.1 (copied from the npm package `LICENSE`)
- `tessdata_fast.LICENSE` — tesseract-ocr/tessdata_fast (copied from upstream `LICENSE`)
- `worker.min.js.LICENSE.txt` — third-party notices bundled in the worker (buffer, ieee754, regenerator-runtime, zlib.js)

## ตอนอัปเกรดไฟล์ OCR (สำคัญ — เรื่องแคช)
`/ocr/*` ถูกตั้ง `Cache-Control: public, max-age=86400, stale-while-revalidate=604800` (`next.config.ts`) และชื่อไฟล์ไม่มี hash
ถ้าเขียนทับไฟล์เดิมด้วยเวอร์ชันใหม่ ผู้ใช้บางคนอาจได้ `worker.min.js`, core `.js` และ `.wasm` **ต่างเวอร์ชันปนกัน** (แต่ละไฟล์หมดอายุไม่พร้อมกัน, stale ได้ถึง 7 วัน) แล้ว OCR พังแบบเงียบ ๆ
ดังนั้นตอนอัปเกรด **ให้ย้ายไฟล์ไปโฟลเดอร์ที่มีเลขเวอร์ชัน (เช่น `/ocr/5.2.0/`) แล้วแก้ `OCR_ASSET_PATHS` ใน `src/lib/ocr/engine.ts` (และ `next.config.ts`/เทสต์ที่อ้างพาธ) ให้ชี้ที่นั่น — ห้ามเขียนทับชื่อเดิม**
ตอนนี้ยังไม่ต้องย้ายโครงสร้าง (ไฟล์ปัจจุบันคือ 5.1.1)
