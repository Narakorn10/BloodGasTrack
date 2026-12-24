"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { useEffect, type ReactNode, useMemo } from "react";
import { CATEGORIES } from "@/components/help/categories";
import { LessonCard } from "@/components/help/LessonCard";
import { buildLessons } from "@/components/help/tourLessons";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { isAdmin } from "@/lib/roles";
import { useSession } from "@/lib/sessionContext";
import { useExpiryWarnDays } from "@/lib/useExpiryWarnDays";
import { LOW_BELOW, REPLACE_BELOW } from "@/lib/status";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, TEMP_PASSWORD_TTL_HOURS } from "@/server/admin/policy";

// เนื้อหาเขียนใหม่จากหัวข้อของ guide.html (9858529) ให้ตรงหน้าจอปัจจุบัน · ภาพสอนใช้งานมาจากโหมดจำลองเท่านั้น (กันข้อมูลจริงหลุดใน repo public)

interface Topic {
  id: string;
  title: string;
  adminOnly?: boolean;
  body: ReactNode;
}

const Steps = ({ children }: { children: ReactNode }) => <ol className="list-decimal space-y-1.5 pl-6">{children}</ol>;
const Bullets = ({ children }: { children: ReactNode }) => <ul className="list-disc space-y-1.5 pl-6">{children}</ul>;
const Note = ({ children }: { children: ReactNode }) => <p className="rounded-control bg-primary-soft px-3.5 py-2.5">{children}</p>;
const B = ({ children }: { children: ReactNode }) => <strong className="font-semibold">{children}</strong>;

const TOPICS: Topic[] = [
  {
    id: "login",
    title: "การเข้าสู่ระบบ",
    body: (
      <>
        <p>ทุกคนเข้าสู่ระบบด้วยชื่อผู้ใช้และรหัสผ่านของตัวเอง เพื่อให้ระบบรู้ว่าใครเป็นผู้บันทึก</p>
        <Steps>
          <li>กรอก <B>ชื่อผู้ใช้</B> และ <B>รหัสผ่าน</B> (กดปุ่มรูปตาข้างช่องรหัสเพื่อดูรหัสที่พิมพ์)</li>
          <li>กด <B>เข้าสู่ระบบ</B></li>
          <li>เลิกใช้งานแล้วกด <B>ออกจากระบบ</B> ที่มุมขวาบน โดยเฉพาะเครื่องที่ใช้ร่วมกันในหอ</li>
        </Steps>
        <Bullets>
          <li>กรอกรหัสผิดหลายครั้ง ระบบจะให้รอ 15 นาทีก่อนลองใหม่</li>
          <li>ถ้าเข้าไม่ได้ ดูหัวข้อ “ลืมรหัสผ่าน”</li>
        </Bullets>
      </>
    ),
  },
  {
    id: "overview",
    title: "หน้าภาพรวมปริมาณน้ำยา",
    body: (
      <>
        <p>แท็บ <B>ภาพรวม</B> แสดงสถานะล่าสุดของหอที่เลือก แยกเป็น Reagent, Wash และ QC</p>
        <Bullets>
          <li>แต่ละการ์ดบอก <B>% ที่เหลือ</B> แถบความเหลือ ป้ายสถานะ วันหมดอายุ และ Lot</li>
          <li>ด้านบนบอกว่าบันทึกล่าสุดเมื่อไรและโดยใคร</li>
          <li>ถ้าดูแลหลายหอ จะมีตัวเลือกหอให้เปลี่ยน</li>
          <li>หอที่ยังไม่เคยบันทึกจะมีปุ่ม <B>บันทึกครั้งแรก</B></li>
        </Bullets>
      </>
    ),
  },
  {
    id: "status-badges",
    title: "ความหมายของป้ายสถานะ",
    body: (
      <>
        <p>ป้ายสถานะบอกด้วยคำและไอคอนเสมอ ไม่ได้ดูจากสีอย่างเดียว</p>
        <ul className="flex flex-col gap-3">
          <li className="flex flex-wrap items-center gap-3"><StatusBadge level="ok" label="ปกติ" /> เหลือตั้งแต่ {LOW_BELOW}% ขึ้นไป และยังไม่ใกล้หมดอายุ</li>
          <li className="flex flex-wrap items-center gap-3"><StatusBadge level="low" label="ใกล้หมด" /> เหลือน้อยกว่า {LOW_BELOW}% ควรเตรียมแพ็กใหม่</li>
          <li className="flex flex-wrap items-center gap-3"><StatusBadge level="replace" label="ต้องเปลี่ยน" /> เหลือน้อยกว่า {REPLACE_BELOW}% หรือใกล้หมดอายุ <ExpiryDaysText /> (รวมที่หมดอายุแล้ว)</li>
          <li className="flex flex-wrap items-center gap-3"><StatusBadge level="unknown" label="ไม่มีข้อมูล" /> ยังไม่มีค่าที่บันทึกไว้</li>
        </ul>
        <Note>ถ้าทั้งปริมาณและวันหมดอายุเข้าเงื่อนไข ระบบแสดงสถานะที่รุนแรงกว่า</Note>
      </>
    ),
  },
  {
    id: "shift-record",
    title: "กรณีที่ 1: บันทึกประจำเวร",
    body: (
      <>
        <p>ทำได้เร็ว: ระบบจำวันหมดอายุและ Lot เดิมให้ ปกติกรอกแค่ % ที่หน้าจอเครื่อง</p>
        <Steps>
          <li>ไปแท็บ <B>บันทึก</B> (ถ้าดูแลหลายหอ เลือกหอก่อน)</li>
          <li>กรอก <B>เหลือ (%)</B> ของ Reagent, Wash และ QC ตามหน้าจอเครื่อง ช่องที่เป็นค่าเดิมจะแสดงตัวจาง แตะแล้วพิมพ์ทับได้</li>
          <li>ถ้ามีเรื่องอื่น เปิด <B>รายการอื่น ๆ</B> เช่น Deprotein, Conditioning, ทิ้ง Waste หรือหมายเหตุ</li>
          <li>กด <B>ตรวจและบันทึก</B> แล้วตรวจในหน้ายืนยัน (ดูหัวข้อ “หน้ายืนยันก่อนบันทึก”)</li>
        </Steps>
        <Note>ถ้ากรอกค้างไว้แล้วออกจากหน้า ระบบเก็บร่างไว้ในเครื่องนี้ให้ 12 ชั่วโมง เข้ามาใหม่จะมีปุ่ม “ทิ้งร่าง”</Note>
      </>
    ),
  },
  {
    id: "photo-tips",
    title: "ถ่ายรูปอย่างไรให้อ่านค่าได้",
    body: (
      <>
        <p>ต้องเห็น <B>ขอบจอครบทั้ง 4 มุม</B> ระบบใช้มุมจอหาตำแหน่งตัวเลข ถ้ามุมขาด หรือซูมเฉพาะตัวเลข จะอ่านไม่ได้</p>
        <Steps>
          <li>เปิดหน้า <B>Cartridge Status</B> ที่เครื่อง</li>
          <li>ให้ขอบของ <B>หน้าจอแสดงผล</B> (ส่วนที่สว่าง ไม่ใช่ขอบตัวเครื่อง) พอดีกับกรอบ</li>
          <li>ถือกล้องตรง ขนานกับจอ และเลี่ยงแสงสะท้อนทับตัวเลข แล้วกด <B>ถ่าย</B></li>
          <li>ถ้าจุดทั้ง 4 ไม่ตรงมุมจอ ลากให้ตรงก่อนกด <B>ใช้กรอบนี้</B></li>
        </Steps>
        <Note>ถ้ายังอ่านไม่ได้ ลองกด “ใช้กล้องของเครื่อง” หรือกรอกค่าเองได้ตามปกติ</Note>
      </>
    ),
  },
  {
    id: "new-pack",
    title: "กรณีที่ 2: เปลี่ยนแพ็กใหม่",
    body: (
      <>
        <p>เมื่อเปิดน้ำยาแพ็กใหม่ ต้องอัปเดตข้อมูลชุดใหม่เพื่อให้ติดตามการใช้งานได้ถูกต้อง</p>
        <Steps>
          <li>ไปแท็บ <B>บันทึก</B> แล้วกรอก <B>เหลือ (%)</B> ของแพ็กใหม่ (ปกติ 100%)</li>
          <li>ใส่ <B>วันหมดอายุ</B> และ <B>Lot</B> ใหม่ของแพ็กนั้น</li>
          <li>เปิด <B>รายการอื่น ๆ</B> แล้วติ๊ก <B>เปลี่ยนแพ็ก … ใหม่</B> ของน้ำยาที่เปลี่ยน</li>
          <li>ใส่หมายเหตุถ้าต้องส่งต่อข้อมูล แล้วกด <B>ตรวจและบันทึก</B></li>
        </Steps>
      </>
    ),
  },
  {
    id: "review-sheet",
    title: "หน้ายืนยันก่อนบันทึก",
    body: (
      <>
        <p>หน้า <B>ตรวจก่อนบันทึก</B> ขึ้นมาก่อนบันทึกจริงทุกครั้ง ยังไม่มีอะไรถูกบันทึกจนกว่าจะกดยืนยัน</p>
        <Bullets>
          <li>แสดงเฉพาะค่าที่เปลี่ยน: ค่าเดิม (ขีดฆ่า) → ค่าใหม่</li>
          <li>รายการที่ควรดูซ้ำจะมีกรอบสีเหลืองและช่อง <B>ตรวจแล้ว</B> ต้องติ๊กครบก่อนจึงกดยืนยันได้</li>
          <li>คำเตือน เช่น วันหมดอายุใกล้ถึง จะแสดงด้านล่างรายการ</li>
          <li>กด <B>กลับไปแก้</B> (หรือปุ่ม Esc) เพื่อแก้ไข จะไม่มีการบันทึก</li>
          <li>ถ้าบันทึกไม่สำเร็จ จะมีข้อความบอกและปุ่ม <B>ลองอีกครั้ง</B> ข้อมูลที่กรอกยังอยู่</li>
        </Bullets>
      </>
    ),
  },
  {
    id: "change-password",
    title: "เปลี่ยนรหัสผ่าน",
    body: (
      <>
        <Steps>
          <li>กด <B>ตั้งค่า</B> ที่มุมขวาบน แล้วเลือก <B>บัญชีของฉัน</B></li>
          <li>กรอก <B>รหัสผ่านปัจจุบัน</B> แล้วกรอก <B>รหัสผ่านใหม่</B> สองครั้ง</li>
          <li>กด <B>เปลี่ยนรหัสผ่าน</B></li>
        </Steps>
        <Bullets>
          <li>รหัสผ่านใหม่ยาว {PASSWORD_MIN_LENGTH}–{PASSWORD_MAX_LENGTH} ตัวอักษร ต้องไม่เหมือนชื่อผู้ใช้ และไม่ซ้ำรหัสเดิม</li>
          <li>เปลี่ยนแล้ว เครื่องอื่นที่ล็อกอินบัญชีนี้อยู่จะถูกออกจากระบบ เครื่องที่ใช้เปลี่ยนยังใช้ต่อได้</li>
          <li>ถ้าเข้าด้วยรหัสชั่วคราว ระบบจะพาไปหน้า “ตั้งรหัสผ่านใหม่” ก่อน ใช้หน้าอื่นไม่ได้จนกว่าจะเปลี่ยนเสร็จ ช่อง “รหัสผ่านปัจจุบัน” ให้ใส่รหัสชั่วคราวที่ได้รับ</li>
        </Bullets>
      </>
    ),
  },
  {
    id: "forgot-password",
    title: "ลืมรหัสผ่าน",
    body: (
      <>
        <p>ระบบไม่มีหน้าลืมรหัสผ่านด้วยตัวเอง ให้ติดต่อ <B>ผู้ดูแลระบบ</B> เพื่อรีเซ็ตให้</p>
        <Steps>
          <li>แจ้งผู้ดูแลระบบว่าลืมรหัส ผู้ดูแลจะกด “รีเซ็ตรหัส” และบอกรหัสชั่วคราวให้คุณโดยตรง</li>
          <li>เข้าสู่ระบบด้วยรหัสชั่วคราวภายใน {TEMP_PASSWORD_TTL_HOURS} ชั่วโมง ถ้าเกินเวลา ให้ขอรีเซ็ตใหม่</li>
          <li>ตั้งรหัสผ่านใหม่ของตัวเองตามหน้าจอที่ขึ้นมา</li>
        </Steps>
        <Note>การรีเซ็ตทำให้ทุกเครื่องที่ล็อกอินบัญชีนี้อยู่ออกจากระบบทันที</Note>
      </>
    ),
  },
  {
    id: "technician",
    title: "สำหรับช่าง: เลือกหอและส่งรายงาน",
    body: (
      <>
        <p>บัญชีช่างใช้ส่งรายงานงานบริการเท่านั้น ดูข้อมูลน้ำยาของหอไม่ได้</p>
        <Steps>
          <li>ไปแท็บ <B>รายงานช่าง</B></li>
          <li>เลือก <B>หอ</B> ที่เข้าไปทำงาน (เลือกได้เฉพาะหอที่ผู้ดูแลระบบผูกให้บัญชีของคุณ)</li>
          <li>กรอก <B>งานที่ทำ</B> ติ๊กรายการที่ทำ (เช่น PM, เปลี่ยน Reagent/Wash/QC) และใส่หมายเหตุถ้ามี</li>
          <li>กดส่งแล้วตรวจในหน้ายืนยันเช่นเดียวกับการบันทึกปกติ</li>
        </Steps>
        <p>ถ้าไม่เห็นหอที่ต้องการ ให้แจ้งผู้ดูแลระบบเพิ่มหอให้บัญชีของคุณ</p>
      </>
    ),
  },
  {
    id: "admin-users",
    title: "สำหรับผู้ดูแลระบบ: จัดการผู้ใช้",
    adminOnly: true,
    body: (
      <>
        <p>ไปที่ <Link href="/dashboard/settings/users" className="font-semibold text-primary underline">ตั้งค่า → จัดการผู้ใช้</Link></p>
        <Bullets>
          <li><B>เพิ่มผู้ใช้:</B> ชื่อผู้ใช้ใช้ตัวพิมพ์เล็ก a–z ตัวเลข . _ - เปลี่ยนไม่ได้หลังสร้าง เลือกบทบาท: ผู้ใช้หอ (หอเดียว) · ช่าง (เลือกหลายหอ) · ผู้ดูแลระบบ (ไม่ผูกหอ)</li>
          <li><B>รหัสชั่วคราว:</B> หลังสร้างหรือรีเซ็ต ระบบแสดงรหัสครั้งเดียว กด “คัดลอก” หรือจดไว้ก่อนปิด ปิดแล้วดูซ้ำไม่ได้ ต้องกดรีเซ็ตใหม่</li>
          <li><B>รีเซ็ตรหัส:</B> ใช้เมื่อผู้ใช้ลืมรหัส หรือผู้ใช้ที่นำเข้ามาจากระบบเดิมซึ่งมีป้าย “ต้องรีเซ็ต” ผู้ใช้จะออกจากระบบทุกเครื่องทันที</li>
          <li><B>ปิดใช้งาน:</B> ผู้ใช้เข้าระบบไม่ได้และออกจากระบบทุกเครื่องทันที ประวัติยังอยู่ครบ เปิดกลับได้ ไม่มีการลบผู้ใช้</li>
          <li>ปิดใช้งานหรือแก้บทบาทของตัวเองไม่ได้ และต้องเหลือผู้ดูแลระบบที่ใช้งานอยู่อย่างน้อย 1 คนเสมอ</li>
        </Bullets>
      </>
    ),
  },
  {
    id: "admin-wards",
    title: "สำหรับผู้ดูแลระบบ: จัดการหอ",
    adminOnly: true,
    body: (
      <>
        <p>ไปที่ <Link href="/dashboard/settings/wards" className="font-semibold text-primary underline">ตั้งค่า → จัดการหอ</Link></p>
        <Bullets>
          <li><B>เพิ่มหอ:</B> พิมพ์ชื่อหอแล้วกด “เพิ่มหอ” หอใหม่ปรากฏให้เลือกทันที ชื่อซ้ำกับหอที่เปิดอยู่ไม่ได้</li>
          <li><B>เปลี่ยนชื่อ:</B> ประวัติเดิมยังอยู่ครบ แต่ร่างที่ยังไม่บันทึกในเครื่องของหอนั้นจะหาไม่เจอ</li>
          <li><B>ปิดหอ:</B> ปิดได้เมื่อไม่มีผู้ใช้หอที่ใช้งานอยู่ในหอนั้น (ต้องย้ายหรือปิดใช้งานผู้ใช้ก่อน) ช่างที่ผูกไว้จะไม่เห็นหอนั้นอีก ประวัติไม่ถูกลบ</li>
          <li><B>เปิดกลับ:</B> หอที่ปิดแล้วอยู่ด้านล่างของหน้า กด “เปิดกลับ” ได้ถ้าชื่อไม่ซ้ำกับหอที่เปิดอยู่</li>
        </Bullets>
      </>
    ),
  },
];

/** เปิดหัวข้อที่ลิงก์ตรงมา (/dashboard/help#change-password) และเลื่อนไปที่หัวข้อนั้น */
function ExpiryDaysText() {
  const d = useExpiryWarnDays();
  return <>ภายใน Reagent {d.reagent} · Wash {d.wash} · QC {d.qc} วัน</>;
}

function openFromHash() {
  const id = decodeURIComponent(window.location.hash.slice(1));
  if (!id) return;
  const el = document.getElementById(id);
  if (!el) return;
  if (el instanceof HTMLDetailsElement) el.open = true;
  el.scrollIntoView?.({ block: "start" });
}

export default function HelpPage() {
  const { user } = useSession();
  const warnDays = useExpiryWarnDays();
  const lessons = useMemo(() => buildLessons(warnDays), [warnDays]);
  const admin = isAdmin(user.role);
  const categories = CATEGORIES.filter((c) => admin || !c.adminOnly);

  useEffect(() => {
    openFromHash();
    window.addEventListener("hashchange", openFromHash);
    return () => window.removeEventListener("hashchange", openFromHash);
  }, []);

  return (
    <>
      <h1 className="text-2xl">คู่มือและช่วยเหลือ</h1>
      <nav aria-label="หมวดคู่มือ">
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {categories.map((c) => (
            <li key={c.id}>
              <a href={`#${c.id}`} className="flex min-h-11 items-center justify-center rounded-control border border-input bg-card px-3 text-center text-sm font-semibold text-primary">
                {c.title}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      {categories.map((c) => (
        <section key={c.id} id={c.id} aria-labelledby={`${c.id}-title`} className="flex scroll-mt-4 flex-col gap-3">
          <div className="border-b-2 border-primary pb-1">
            <h2 id={`${c.id}-title`} className="text-xl">{c.title}</h2>
            <p className="text-sm text-muted-foreground">{c.where}</p>
          </div>
          {lessons.filter((l) => c.lessons.includes(l.id)).map((l) => (
            <LessonCard key={l.id} lesson={l} />
          ))}
          {TOPICS.filter((t) => c.topics.includes(t.id) && (admin || !t.adminOnly)).map((t) => (
            <details key={t.id} id={t.id} className="group scroll-mt-4 rounded-card border border-border bg-card">
              <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-2 font-semibold [&::-webkit-details-marker]:hidden">
                {t.title}
                <ChevronDown aria-hidden size={20} className="shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
              </summary>
              <div className="flex flex-col gap-3 border-t border-border p-4">{t.body}</div>
            </details>
          ))}
        </section>
      ))}
    </>
  );
}
