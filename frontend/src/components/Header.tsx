"use client";

import { CircleHelp, Droplets, LogOut, Settings } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { helpHref } from "@/components/help/categories";
import { roleLabel } from "@/lib/roles";
import type { SessionUser } from "@/lib/session";

interface HeaderProps {
  user: SessionUser;
  onLogout: () => void;
  loggingOut?: boolean;
}

export function Header({ user, onLogout, loggingOut = false }: HeaderProps) {
  const role = roleLabel(user.role);
  const pathname = usePathname();
  return (
    <header className="border-b border-border bg-card">
      <div className="mx-auto flex w-full max-w-3xl items-center justify-between gap-3 px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-control bg-primary text-primary-foreground">
            <Droplets aria-hidden size={22} />
          </span>
          <div className="min-w-0">
            <p className="truncate font-semibold leading-tight">{user.fullName || user.username}</p>
            <p className="truncate text-sm leading-tight text-muted-foreground">{user.company || role}</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Link
            href={helpHref(pathname ?? "")}
            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-control border border-primary bg-primary-soft px-3 font-semibold text-primary"
          >
            <CircleHelp aria-hidden size={20} />
            วิธีใช้
          </Link>
          <Link
            href="/dashboard/settings"
            aria-label="ตั้งค่า"
            className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-control border border-input px-3 font-semibold text-foreground"
          >
            <Settings aria-hidden size={20} />
            <span className="hidden sm:inline">ตั้งค่า</span>
          </Link>
          <button
            type="button"
            onClick={onLogout}
            disabled={loggingOut}
            aria-label="ออกจากระบบ"
            className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-control border border-input px-3 font-semibold text-foreground disabled:opacity-60"
          >
            <LogOut aria-hidden size={20} />
            <span className="hidden sm:inline">ออกจากระบบ</span>
          </button>
        </div>
      </div>
    </header>
  );
}
