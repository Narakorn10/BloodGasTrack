"use client";

import { ClipboardPen, History, Home, Wrench, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

interface Tab {
  href: string;
  label: string;
  icon: LucideIcon;
}

const WARD_TABS: Tab[] = [
  { href: "/dashboard", label: "ภาพรวม", icon: Home },
  { href: "/dashboard/record", label: "บันทึก", icon: ClipboardPen },
  { href: "/dashboard/history", label: "ประวัติ", icon: History },
];
const TECHNICIAN_TABS: Tab[] = [
  { href: "/dashboard/service", label: "รายงานช่าง", icon: Wrench },
  { href: "/dashboard/history", label: "ประวัติ", icon: History },
];

export function NavTabs({ role }: { role: string }) {
  const pathname = usePathname();
  const tabs = role.trim().toLowerCase() === "technician" ? TECHNICIAN_TABS : WARD_TABS;
  return (
    <nav aria-label="เมนูหลัก" className="border-b border-border bg-card">
      <ul className="mx-auto flex w-full max-w-3xl px-2">
        {tabs.map(({ href, label, icon: Icon }) => {
          const active = href === "/dashboard" ? pathname === href : pathname.startsWith(href);
          return (
            <li key={href} className="flex-1">
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-12 items-center justify-center gap-2 border-b-[3px] px-2 font-semibold",
                  active ? "border-primary text-primary" : "border-transparent text-muted-foreground",
                )}
              >
                <Icon aria-hidden size={20} />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
