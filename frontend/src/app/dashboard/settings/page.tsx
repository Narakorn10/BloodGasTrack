"use client";

import { BellRing, CalendarCheck, ChevronRight, CircleUser, HelpCircle, Hospital, MessageCircle, Smartphone, Users, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { isAdmin } from "@/lib/roles";
import { useSession } from "@/lib/sessionContext";

interface Item {
  href: string;
  title: string;
  desc: string;
  icon: LucideIcon;
  adminOnly?: boolean;
}

const ITEMS: Item[] = [
  { href: "/dashboard/settings/account", title: "บัญชีของฉัน", desc: "ดูข้อมูลบัญชีและเปลี่ยนรหัสผ่าน", icon: CircleUser },
  { href: "/dashboard/settings/users", title: "จัดการผู้ใช้", desc: "เพิ่มผู้ใช้ แก้บทบาท รีเซ็ตรหัสผ่าน ปิดใช้งาน", icon: Users, adminOnly: true },
  { href: "/dashboard/settings/wards", title: "จัดการหอ", desc: "เพิ่มหอ เปลี่ยนชื่อ ปิดหอที่ไม่ใช้แล้ว", icon: Hospital, adminOnly: true },
  { href: "/dashboard/settings/maintenance", title: "ตารางบำรุงรักษา", desc: "กำหนดว่าวันไหนต้องบำรุงรักษาที่หอไหน", icon: CalendarCheck, adminOnly: true },
  { href: "/dashboard/settings/expiry", title: "เตือนวันหมดอายุน้ำยา", desc: "กำหนดว่าเตือนก่อนหมดอายุกี่วัน", icon: BellRing, adminOnly: true },
  { href: "/dashboard/settings/line", title: "แจ้งเตือนผ่านไลน์", desc: "กลุ่มไลน์เจ้าหน้าที่ Lab รับแจ้งเตือนของทุกหอ", icon: MessageCircle, adminOnly: true },
  { href: "/dashboard/settings/notifications", title: "การแจ้งเตือนบนเครื่องนี้", desc: "ให้มือถือเครื่องนี้เด้งเตือนของหอ", icon: Smartphone },
  { href: "/dashboard/help", title: "คู่มือและช่วยเหลือ", desc: "วิธีใช้งานทีละขั้น", icon: HelpCircle },
];

export default function SettingsPage() {
  const { user } = useSession();
  const items = ITEMS.filter((i) => !i.adminOnly || isAdmin(user.role));
  return (
    <>
      <h1 className="text-2xl">ตั้งค่า</h1>
      <ul className="flex flex-col gap-3">
        {items.map(({ href, title, desc, icon: Icon }) => (
          <li key={href}>
            <Link href={href} className="flex min-h-16 items-center gap-4 rounded-card border border-border bg-card p-4 hover:bg-muted">
              <span className="grid size-11 shrink-0 place-items-center rounded-control bg-primary-soft text-primary">
                <Icon aria-hidden size={22} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{title}</span>
                <span className="block text-sm text-muted-foreground">{desc}</span>
              </span>
              <ChevronRight aria-hidden size={20} className="shrink-0 text-muted-foreground" />
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
