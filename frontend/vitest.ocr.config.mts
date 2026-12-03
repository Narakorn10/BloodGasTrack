import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// เทสต์ OCR จริง: `npm run test:ocr` (แยกจาก `npm test` เพราะหนัก)
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: { environment: "node", include: ["src/**/*.real.ts"], fileParallelism: false },
});
