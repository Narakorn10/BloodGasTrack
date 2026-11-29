import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import type { Db } from "./db";
import { dispatch } from "./rpc";
import { newServerDb } from "@/test/pglite-db";
import { seedUser } from "@/test/seed";

let pg: PGlite;
let db: Db;
beforeAll(async () => ({ pg, db } = await newServerDb()));
afterAll(() => pg.close());

describe("dispatch (รูปแบบเดียวกับ doPost ของ Code.js)", () => {
  it("action ที่ไม่รู้จัก -> Invalid Action", async () => {
    expect(await dispatch(db, { action: "nope" })).toEqual({ success: false, message: "Invalid Action" });
  });
  it("action ที่ต้องล็อกอินแต่ไม่มี/ใช้ token ไม่ได้ -> Unauthorized (ทุก action ที่ต้องล็อกอิน)", async () => {
    for (const action of ["getWards", "getLastRecord", "getWardDataBatch", "getLogs", "saveRecord", "saveServiceReport"]) {
      expect(await dispatch(db, { action })).toEqual({ success: false, message: "Unauthorized" });
      expect(await dispatch(db, { action, sessionToken: "bogus" })).toEqual({ success: false, message: "Unauthorized" });
      expect(await dispatch(db, { action, sessionToken: { x: 1 } })).toEqual({ success: false, message: "Unauthorized" });
    }
  });
  it("body ที่ไม่ใช่อ็อบเจ็กต์ -> success:false ไม่โยน error", async () => {
    for (const body of [null, undefined, "text", 42, [], [1]]) {
      const res = (await dispatch(db, body)) as { success: boolean };
      expect(res.success).toBe(false);
    }
  });
  it("error ภายในที่ไม่ใช่ error ของโดเมน ไม่รั่วรายละเอียดออกไป", async () => {
    const broken: Db = { query: async () => { throw new Error("connect postgres://secret-host/db failed"); }, transaction: async () => { throw new Error("x"); } };
    const res = (await dispatch(broken, { action: "getWards", sessionToken: "t" })) as { success: boolean; message: string };
    expect(res.success).toBe(false);
    expect(res.message).not.toMatch(/secret|postgres/);
  });
  it("login เป็น action ที่ไม่ต้องมี session และส่ง sessionToken กลับ (รูปแบบเดิม)", async () => {
    await seedUser(db, { username: "rpcuser", password: "pw-rpc-1" });
    const res = (await dispatch(db, { action: "login", username: "rpcuser", password: "pw-rpc-1" })) as { success: boolean; sessionToken?: string; user?: { username: string } };
    expect(res.success).toBe(true);
    expect(res.user?.username).toBe("rpcuser");
    expect(typeof res.sessionToken).toBe("string");
    expect(await dispatch(db, { action: "login", username: "rpcuser", password: "wrong" })).toEqual({ success: false, message: "Invalid credentials" });
    expect(await dispatch(db, { action: "login" })).toEqual({ success: false, message: "Invalid credentials" });
  });
});
