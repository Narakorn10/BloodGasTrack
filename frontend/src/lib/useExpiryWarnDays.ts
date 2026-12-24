"use client";

import { useEffect, useState } from "react";
import { api } from "./api";
import { DEFAULT_WARN_DAYS, isWarnDay, type ExpiryWarnDays } from "./expiryWarn";

/** จำนวนวันเตือนที่ตั้งไว้ · ระหว่างโหลดหรือโหลดไม่ได้ใช้ค่าเริ่มต้น (คำเตือนต้องไม่หาย) */
export function useExpiryWarnDays(): ExpiryWarnDays {
  const [days, setDays] = useState(DEFAULT_WARN_DAYS);
  useEffect(() => {
    let stale = false;
    void api.post("getExpiryWarnDays").then((res) => {
      const d = res.days as Partial<ExpiryWarnDays> | undefined;
      if (stale || !res.success || !d || !isWarnDay(d.reagent) || !isWarnDay(d.wash) || !isWarnDay(d.qc)) return;
      setDays({ reagent: d.reagent, wash: d.wash, qc: d.qc });
    });
    return () => {
      stale = true;
    };
  }, []);
  return days;
}
