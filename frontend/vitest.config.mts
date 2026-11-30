import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const alias = { "@": fileURLToPath(new URL("./src", import.meta.url)) };

// เทสต์ฝั่งเซิร์ฟเวอร์/ตรรกะ (*.test.ts) รันบน node; เทสต์หน้าจอ (*.test.tsx) รันบน jsdom
export default defineConfig({
  resolve: { alias },
  test: {
    projects: [
      { extends: true, test: { name: "node", environment: "node", include: ["**/*.test.ts"] } },
      {
        extends: true,
        test: { name: "dom", environment: "jsdom", include: ["**/*.test.tsx"], setupFiles: ["./src/test/dom-setup.ts"] },
      },
    ],
  },
});
