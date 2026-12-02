// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BloodGasRecord } from "./types";
import { DRAFT_PREFIX, setSession } from "./session";
import {
  applyOcrReadings, applyReadings, diffDraft, editDraft, markDraftSent, draftFromLastRecord, draftToSavePayload, loadDraftLocally, parsePercent,
  saveDraftLocally, setDraftField, validateDraft, warnDraft, DRAFT_TTL_MS,
} from "./draft";

const WARD = "หอทดสอบ A";
const last: BloodGasRecord = {
  timestamp: "2026-11-01T03:00:00.000Z", ward: WARD, worker: "ผู้ใช้ทดสอบ 1",
  reagent: 80, reagentExpiry: "2027-01-31", reagentLot: "LOT-R1",
  wash: 60, washExpiry: "2027-02-28", washLot: "LOT-W1",
  qc: 40, qcExpiry: "2027-03-31", qcLot: "LOT-Q1",
  comment: "", deprotein: false, condition: false, waste: "ไม่ได้ทิ้ง Waste",
};
const login = (username = "user-test-1") =>
  setSession({ token: "t", user: { username, fullName: "ผู้ใช้ทดสอบ", role: "ward", company: "", wards: [WARD] } });

beforeEach(() => {
  localStorage.clear();
  login();
});

describe("draftFromLastRecord", () => {
  it("เติมค่าเดิมเป็น source:previous และ needsReview:false", () => {
    const d = draftFromLastRecord(WARD, last);
    expect(d.reagent).toEqual({ value: 80, source: "previous", needsReview: false });
    expect(d.washExpiry).toEqual({ value: "2027-02-28", source: "previous", needsReview: false });
    expect(d.qcLot).toEqual({ value: "LOT-Q1", source: "previous", needsReview: false });
    expect(d.reagentPackChanged).toBe(false);
    expect(d.waste).toBe("ไม่ได้ทิ้ง Waste");
    expect(d.requestId).toMatch(/^[0-9a-f-]{36}$/);
  });
  it("ยังไม่เคยบันทึก → ทุกช่องว่าง source:manual", () => {
    const d = draftFromLastRecord(WARD, null);
    expect(d.reagent).toEqual({ value: null, source: "manual", needsReview: false });
    expect(d.reagentLot.value).toBeNull();
  });
  it("แต่ละร่างได้ requestId ใหม่", () => {
    expect(draftFromLastRecord(WARD, last).requestId).not.toBe(draftFromLastRecord(WARD, last).requestId);
  });
});

describe("applyReadings (ระยะ 2: OCR)", () => {
  it("ocr ตั้ง needsReview:true เฉพาะช่องที่ได้ค่า ช่องอื่นไม่ถูกแตะ", () => {
    const d = applyReadings(draftFromLastRecord(WARD, last), { reagent: 72, washLot: "LOT-W9" }, "ocr");
    expect(d.reagent).toEqual({ value: 72, source: "ocr", needsReview: true });
    expect(d.washLot).toEqual({ value: "LOT-W9", source: "ocr", needsReview: true });
    expect(d.wash).toEqual({ value: 60, source: "previous", needsReview: false });
  });
  it("ค่า null/undefined/ว่าง จาก OCR ไม่ล้างค่าเดิม", () => {
    const d = applyReadings(draftFromLastRecord(WARD, last), { reagent: null, wash: undefined, qc: "" }, "ocr");
    expect(d.reagent.source).toBe("previous");
    expect(d.wash.value).toBe(60);
    expect(d.qc.value).toBe(40);
  });
  it("ไม่แก้ร่างเดิม (คืนอ็อบเจกต์ใหม่)", () => {
    const d0 = draftFromLastRecord(WARD, last);
    applyReadings(d0, { reagent: 1.5 }, "ocr");
    expect(d0.reagent.value).toBe(80);
  });
});

describe("setDraftField", () => {
  it("ผู้ใช้พิมพ์ทับ → source:manual needsReview:false (ถือว่าคนตรวจแล้ว)", () => {
    const ocr = applyReadings(draftFromLastRecord(WARD, last), { reagent: 72 }, "ocr");
    const d = setDraftField(ocr, "reagent", "75");
    expect(d.reagent).toEqual({ value: "75", source: "manual", needsReview: false });
  });
});

describe("parsePercent", () => {
  it.each([
    ["85", 85], ["85%", 85], [" 85 % ", 85], ["85,5", 85.5], ["85.5", 85.5], ["0", 0], ["100", 100], [85, 85],
  ])("%j → %j", (raw, expected) => expect(parsePercent(raw)).toEqual({ ok: true, value: expected }));
  it.each([["abc"], ["8 5"], ["85%%"], ["--5"], ["1e2"], ["105"], ["-1"], ["100.5"]])("%j → ไม่ผ่าน", (raw) =>
    expect(parsePercent(raw).ok).toBe(false),
  );
});

describe("validateDraft", () => {
  const withReagent = (v: unknown) => setDraftField(draftFromLastRecord(WARD, last), "reagent", v as string);
  it("ร่างจากค่าเดิมไม่มีข้อผิด", () => expect(validateDraft(draftFromLastRecord(WARD, last))).toEqual({}));
  it('"85%" และ "85,5" ใช้ได้', () => {
    expect(validateDraft(withReagent("85%"))).toEqual({});
    expect(validateDraft(withReagent("85,5"))).toEqual({});
  });
  it('"105" → ต้องอยู่ระหว่าง 0–100', () => expect(validateDraft(withReagent("105")).reagent).toBe("ต้องอยู่ระหว่าง 0–100"));
  it("พิมพ์ไม่ใช่ตัวเลข → ข้อความไทยใต้ช่องนั้น", () => expect(validateDraft(withReagent("abc")).reagent).toBe("กรุณาใส่ตัวเลข เช่น 85"));
  it('"" ไม่ผิด (= ใช้ค่าเดิม)', () => expect(validateDraft(withReagent(""))).toEqual({}));
  it("ค่า 0 < n ≤ 1 ใช้ได้ เป็นเปอร์เซ็นต์ตรง ๆ (เซิร์ฟเวอร์ไม่คูณ 100)", () => {
    for (const v of ["1", "0.5", "0,5", "0", "2"]) expect(validateDraft(withReagent(v))).toEqual({});
    expect(draftToSavePayload(withReagent("0,5")).reagent).toBe(0.5);
    expect(draftToSavePayload(withReagent("1")).reagent).toBe(1);
  });
  it("วันที่ไม่ใช่วันจริง → ข้อผิด; รูปแบบ yyyy-mm-dd เท่านั้น", () => {
    const d = setDraftField(draftFromLastRecord(WARD, last), "washExpiry", "2027-02-30");
    expect(validateDraft(d).washExpiry).toBe("วันที่ไม่ถูกต้อง");
    expect(validateDraft(setDraftField(d, "washExpiry", "30/01/2027")).washExpiry).toBe("วันที่ไม่ถูกต้อง");
    expect(validateDraft(setDraftField(d, "washExpiry", ""))).toEqual({});
  });
  it("lot ยาวเกิน 100 ตัวอักษร → ข้อผิด", () => {
    expect(validateDraft(setDraftField(draftFromLastRecord(WARD, last), "qcLot", "x".repeat(101))).qcLot).toBe("ยาวเกินไป (ไม่เกิน 100 ตัวอักษร)");
  });
});

describe("warnDraft", () => {
  it("วันหมดอายุที่ผ่านไปแล้ว → คำเตือน (ไม่ใช่ข้อผิด ไม่บล็อก)", () => {
    const d = setDraftField(draftFromLastRecord(WARD, last), "reagentExpiry", "2026-01-01");
    expect(validateDraft(d)).toEqual({});
    expect(warnDraft(d, new Date("2026-11-30T00:00:00+07:00")).reagentExpiry).toBe("หมดอายุไปแล้ว");
  });
  it("วันนี้ยังไม่ถือว่าหมดอายุ", () => {
    const d = setDraftField(draftFromLastRecord(WARD, last), "reagentExpiry", "2026-11-30");
    expect(warnDraft(d, new Date("2026-11-30T20:00:00+07:00"))).toEqual({});
  });
});

describe("draftToSavePayload", () => {
  it("ช่องว่างส่งเป็น \"\" เพื่อให้เซิร์ฟเวอร์ใช้ค่าเดิม", () => {
    const p = draftToSavePayload(draftFromLastRecord(WARD, null));
    expect(p).toMatchObject({ ward: WARD, reagent: "", reagentExpiry: "", reagentLot: "", wash: "", qc: "", comment: "" });
  });
  it("แปลง % เป็นตัวเลข ตัดช่องว่างรอบ lot และส่ง requestId กับธง", () => {
    let d = setDraftField(draftFromLastRecord(WARD, last), "reagent", "85,5%");
    d = setDraftField(d, "qcLot", "  LOT-Q9 ");
    d = { ...d, reagentPackChanged: true, deprotein: true, waste: "ทิ้ง Waste", comment: " ล้างหัววัดแล้ว " };
    expect(draftToSavePayload(d)).toMatchObject({
      reagent: 85.5, wash: 60, qcLot: "LOT-Q9", reagentPackChanged: true, deprotein: true, condition: false,
      waste: "ทิ้ง Waste", comment: "ล้างหัววัดแล้ว", requestId: d.requestId,
    });
  });
});

describe("diffDraft (หน้ายืนยัน)", () => {
  it("ไม่แก้อะไร → ไม่มีรายการเปลี่ยน", () => expect(diffDraft(draftFromLastRecord(WARD, last), last)).toEqual([]));
  it("รายการเปลี่ยน: ค่าเดิม → ค่าใหม่ พร้อม needsReview ของช่อง", () => {
    const d = applyReadings(draftFromLastRecord(WARD, last), { reagent: 72 }, "ocr");
    expect(diffDraft(d, last)).toEqual([
      { key: "reagent", label: "Reagent (%)", before: "80", after: "72", needsReview: true },
    ]);
  });
  it("ช่องที่พิมพ์ซ้ำค่าเดิม (85 vs 85.0) ไม่นับว่าเปลี่ยน", () => {
    expect(diffDraft(setDraftField(draftFromLastRecord(WARD, last), "reagent", "80.0"), last)).toEqual([]);
  });
  it("ธงเปลี่ยนแพ็ก ทิ้ง Waste หมายเหตุ นับเป็นรายการเปลี่ยน; หอใหม่ไม่มีค่าเดิม แสดง —", () => {
    const d = { ...draftFromLastRecord(WARD, null), reagentPackChanged: true, comment: "ทดสอบ" };
    const keys = diffDraft(d, null).map((c) => c.key);
    expect(keys).toEqual(["reagentPackChanged", "comment"]);
    expect(diffDraft(setDraftField(draftFromLastRecord(WARD, null), "wash", "50"), null)[0]).toMatchObject({ before: "—", after: "50" });
  });
});

describe("ร่างในเครื่อง", () => {
  it("save แล้ว load ได้ค่าเดิม ภายใต้คีย์ bgt_draft:<username>:<ward>", () => {
    const d = setDraftField(draftFromLastRecord(WARD, last), "reagent", "55");
    saveDraftLocally(d);
    expect(localStorage.getItem(`${DRAFT_PREFIX}user-test-1:${WARD}`)).not.toBeNull();
    expect(loadDraftLocally(WARD)).toEqual(d);
  });
  it("หมดอายุหลัง 12 ชม. (และลบทิ้ง)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-30T00:00:00Z"));
    saveDraftLocally(draftFromLastRecord(WARD, last));
    vi.setSystemTime(Date.now() + DRAFT_TTL_MS - 1000);
    expect(loadDraftLocally(WARD)).not.toBeNull();
    vi.setSystemTime(Date.now() + 2000);
    expect(loadDraftLocally(WARD)).toBeNull();
    expect(localStorage.getItem(`${DRAFT_PREFIX}user-test-1:${WARD}`)).toBeNull();
    vi.useRealTimers();
  });
  it("ผูกกับ username: คนอื่นล็อกอินแล้วไม่เห็นร่างของคนก่อน", () => {
    saveDraftLocally(draftFromLastRecord(WARD, last));
    login("user-test-2");
    expect(loadDraftLocally(WARD)).toBeNull();
  });
  it("ข้อมูลเสียหรือรูปไม่ตรง → null ไม่ throw", () => {
    localStorage.setItem(`${DRAFT_PREFIX}user-test-1:${WARD}`, "{bad");
    expect(loadDraftLocally(WARD)).toBeNull();
    localStorage.setItem(`${DRAFT_PREFIX}user-test-1:${WARD}`, JSON.stringify({ savedAt: Date.now(), draft: { ward: WARD } }));
    expect(loadDraftLocally(WARD)).toBeNull();
  });
  it("ไม่ได้ล็อกอิน → ไม่บันทึกและไม่โหลด", () => {
    localStorage.clear();
    saveDraftLocally(draftFromLastRecord(WARD, last));
    expect(Object.keys(localStorage)).toEqual([]);
    expect(loadDraftLocally(WARD)).toBeNull();
  });
});

describe("requestId หมุนเมื่อแก้ค่าหลังเคยส่งแล้ว (กันค่าที่แก้หายเงียบหลังบันทึกล้มแบบกำกวม)", () => {
  const fresh = () => draftFromLastRecord(WARD, last);
  it("markDraftSent เก็บ requestId เดิม และทำเครื่องหมายว่าเคยส่ง", () => {
    const d = fresh();
    expect(markDraftSent(d)).toMatchObject({ requestId: d.requestId, sent: true });
    expect(markDraftSent(markDraftSent(d)).requestId).toBe(d.requestId);
  });
  it("แก้ค่าก่อนส่งครั้งแรก requestId ไม่เปลี่ยน", () => {
    const d = fresh();
    expect(setDraftField(d, "reagent", "70").requestId).toBe(d.requestId);
    expect(editDraft(d, { comment: "x" }).requestId).toBe(d.requestId);
  });
  it("แก้ช่องตัวเลข/วันที่/Lot หลังเคยส่ง → requestId ใหม่ และล้างเครื่องหมายส่งแล้ว", () => {
    const sent = markDraftSent(fresh());
    const edited = setDraftField(sent, "reagent", "70");
    expect(edited.requestId).not.toBe(sent.requestId);
    expect(edited.sent).toBeFalsy();
    expect(setDraftField(edited, "wash", "10").requestId).toBe(edited.requestId);
  });
  it("แก้ธง/หมายเหตุ/Waste ผ่าน editDraft หลังเคยส่ง → หมุนเช่นกัน", () => {
    const sent = markDraftSent(fresh());
    expect(editDraft(sent, { comment: "แก้" }).requestId).not.toBe(sent.requestId);
    expect(editDraft(sent, { reagentPackChanged: true }).requestId).not.toBe(sent.requestId);
    expect(editDraft(sent, { comment: "แก้" }).comment).toBe("แก้");
  });
  it("applyReadings (OCR) หลังเคยส่ง → หมุนเช่นกัน", () => {
    const sent = markDraftSent(fresh());
    expect(applyReadings(sent, { reagent: 72 }, "ocr").requestId).not.toBe(sent.requestId);
  });
  it("เครื่องหมายส่งแล้วอยู่รอดการเก็บ/กู้ร่างในเครื่อง (รีเฟรชหน้าแล้วแก้ ก็ยังหมุน)", () => {
    const sent = markDraftSent(fresh());
    saveDraftLocally(sent);
    const loaded = loadDraftLocally(WARD)!;
    expect(loaded.sent).toBe(true);
    expect(setDraftField(loaded, "reagent", "70").requestId).not.toBe(sent.requestId);
  });
});

describe("applyOcrReadings (หน้าจอถ่ายรูป: ความมั่นใจต่อช่อง)", () => {
  const ok = (value: number | string) => ({ value, confident: true as const });
  const doubt = (value: number | string) => ({ value, confident: false as const, reason: "low_confidence" as const });

  it("มั่นใจ → needsReview:false · ไม่มั่นใจแต่มีค่า → needsReview:true · source เป็น ocr ทั้งคู่", () => {
    const d = applyOcrReadings(draftFromLastRecord(WARD, last), { reagent: ok(72), wash: doubt(55), washExpiry: ok("2026-12-15") });
    expect(d.reagent).toEqual({ value: 72, source: "ocr", needsReview: false });
    expect(d.wash).toEqual({ value: 55, source: "ocr", needsReview: true });
    expect(d.washExpiry).toEqual({ value: "2026-12-15", source: "ocr", needsReview: false });
  });
  it("อ่านไม่ได้ (value null) → คงค่าเดิมไว้ แต่ติดธง unread + needsReview:true (บังคับตรวจ ไม่บันทึกค่าเก่าเงียบ ๆ)", () => {
    const readings = { qc: { value: null, confident: false as const, reason: "unread" as const }, reagent: ok(70) };
    const d = applyOcrReadings(draftFromLastRecord(WARD, last), readings);
    expect(d.qc).toEqual({ value: 40, source: "previous", needsReview: true, unread: true });
    expect(d.reagent.unread).toBeUndefined();
  });
  it("ผู้ใช้พิมพ์ช่องที่อ่านไม่ได้เอง → ธง unread หาย ถือว่าตรวจแล้ว", () => {
    const d0 = applyOcrReadings(draftFromLastRecord(WARD, last), { qc: { value: null, confident: false as const, reason: "unread" as const } });
    expect(setDraftField(d0, "qc", "41").qc).toEqual({ value: "41", source: "manual", needsReview: false });
  });
  it("ไม่เขียนทับช่องที่ผู้ใช้พิมพ์เองแล้ว (manual ที่มีค่า) ทั้งค่าที่อ่านได้และอ่านไม่ได้", () => {
    const d0 = setDraftField(setDraftField(draftFromLastRecord(WARD, last), "reagent", "77"), "qc", "41");
    const d = applyOcrReadings(d0, { reagent: ok(70), qc: { value: null, confident: false as const, reason: "unread" as const } });
    expect(d.reagent).toEqual({ value: "77", source: "manual", needsReview: false });
    expect(d.qc).toEqual({ value: "41", source: "manual", needsReview: false });
  });
  it("ช่อง manual ที่ยังว่าง (ไม่มีครั้งก่อน) รับค่าจากรูปได้", () => {
    const d = applyOcrReadings(draftFromLastRecord(WARD, null), { reagent: ok(70) });
    expect(d.reagent).toEqual({ value: 70, source: "ocr", needsReview: false });
  });
  it("onlyOcrSourced: คำนวณใหม่เฉพาะช่องที่ยังเป็นค่าจากรูป ช่องที่ผู้ใช้พิมพ์ทับแล้วไม่ถูกแตะ", () => {
    let d = applyOcrReadings(draftFromLastRecord(WARD, last), { reagent: doubt(90), wash: doubt(55) });
    d = setDraftField(d, "wash", "58"); // ผู้ใช้แก้เอง
    d = applyOcrReadings(d, { reagent: ok(90), wash: ok(55) }, { onlyOcrSourced: true });
    expect(d.reagent).toEqual({ value: 90, source: "ocr", needsReview: false });
    expect(d.wash).toEqual({ value: "58", source: "manual", needsReview: false });
  });
});
