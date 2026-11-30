// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { clearSession, DRAFT_PREFIX, expireSession, getSession, purgeLegacyKeys, setSession, takeReturnTo } from "./session";

const user = { username: "user-test-1", fullName: "ผู้ใช้ทดสอบ 1", role: "ward", company: "", wards: ["หอทดสอบ A"] };

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe("session", () => {
  it("setSession แล้ว getSession ได้ค่าเดิม และเก็บใต้คีย์ bgt_session คีย์เดียว", () => {
    setSession({ token: "tok-1", user });
    expect(getSession()).toEqual({ token: "tok-1", user });
    expect(localStorage.getItem("bgt_session")).not.toBeNull();
  });

  it("ไม่เก็บรหัสผ่านใน localStorage ทุกคีย์", () => {
    setSession({ token: "tok-1", user });
    const all = Object.keys(localStorage).map((k) => `${k}=${localStorage.getItem(k)}`).join("\n");
    expect(all.toLowerCase()).not.toContain("password");
  });

  it("ข้อมูลเสียหรือไม่ครบ → null ไม่ throw", () => {
    localStorage.setItem("bgt_session", "{not json");
    expect(getSession()).toBeNull();
    localStorage.setItem("bgt_session", JSON.stringify({ token: "", user }));
    expect(getSession()).toBeNull();
    localStorage.setItem("bgt_session", JSON.stringify({ token: "t", user: { username: "x" } }));
    expect(getSession()).toBeNull();
  });

  it("clearSession ลบ session และร่างของผู้ใช้คนนั้นทั้งหมด แต่ไม่แตะร่างของคนอื่น", () => {
    setSession({ token: "tok-1", user });
    localStorage.setItem(`${DRAFT_PREFIX}user-test-1:หอทดสอบ A`, "{}");
    localStorage.setItem(`${DRAFT_PREFIX}user-test-1:หอทดสอบ B`, "{}");
    localStorage.setItem(`${DRAFT_PREFIX}user-test-2:หอทดสอบ A`, "{}");
    clearSession();
    expect(getSession()).toBeNull();
    expect(localStorage.getItem(`${DRAFT_PREFIX}user-test-1:หอทดสอบ A`)).toBeNull();
    expect(localStorage.getItem(`${DRAFT_PREFIX}user-test-1:หอทดสอบ B`)).toBeNull();
    expect(localStorage.getItem(`${DRAFT_PREFIX}user-test-2:หอทดสอบ A`)).not.toBeNull();
  });

  it("ชื่อผู้ใช้ที่เป็นคำนำหน้าของอีกคน ไม่ถูกลบพ่วง (user-1 vs user-10)", () => {
    setSession({ token: "tok-1", user: { ...user, username: "user-1" } });
    localStorage.setItem(`${DRAFT_PREFIX}user-10:หอทดสอบ A`, "{}");
    clearSession();
    expect(localStorage.getItem(`${DRAFT_PREFIX}user-10:หอทดสอบ A`)).not.toBeNull();
  });

  it("expireSession (session หมดอายุ) ลบแค่ session เก็บร่างไว้ และจำหน้าที่จะกลับมา", () => {
    setSession({ token: "tok-1", user });
    localStorage.setItem(`${DRAFT_PREFIX}user-test-1:หอทดสอบ A`, "{}");
    expireSession("/dashboard/record?ward=A");
    expect(getSession()).toBeNull();
    expect(localStorage.getItem(`${DRAFT_PREFIX}user-test-1:หอทดสอบ A`)).not.toBeNull();
    expect(takeReturnTo()).toBe("/dashboard/record?ward=A");
    expect(takeReturnTo()).toBeNull();
  });

  it("takeReturnTo รับเฉพาะพาธภายในเว็บ (กัน open redirect)", () => {
    sessionStorage.setItem("bgt_return_to", "https://evil.example/x");
    expect(takeReturnTo()).toBeNull();
    sessionStorage.setItem("bgt_return_to", "//evil.example/x");
    expect(takeReturnTo()).toBeNull();
  });

  it("purgeLegacyKeys ลบคีย์เก่า cred, user, sessionToken", () => {
    for (const k of ["cred", "user", "sessionToken"]) localStorage.setItem(k, "x");
    setSession({ token: "tok-1", user });
    purgeLegacyKeys();
    for (const k of ["cred", "user", "sessionToken"]) expect(localStorage.getItem(k)).toBeNull();
    expect(getSession()).not.toBeNull();
  });
});
