import { Loader2 } from "lucide-react";
import Link from "next/link";
import type { AnchorHTMLAttributes, ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

type Variant = "primary" | "secondary" | "ghost" | "danger";

const VARIANT: Record<Variant, string> = {
  primary: "bg-primary text-primary-foreground hover:brightness-95 active:brightness-90",
  secondary: "border border-input bg-card text-foreground hover:bg-muted",
  ghost: "text-primary hover:bg-primary-soft",
  danger: "bg-danger text-primary-foreground hover:brightness-95",
};

export function buttonClass(variant: Variant = "primary", block = false, className?: string) {
  return cn(
    "inline-flex min-h-11 items-center justify-center gap-2 rounded-control px-5 py-2 font-semibold transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-60",
    VARIANT[variant],
    block && "w-full",
    className,
  );
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  /** กำลังทำงาน: ล็อกปุ่ม (กันกดซ้ำ) และแสดงข้อความ loadingText */
  loading?: boolean;
  loadingText?: string;
  block?: boolean;
}

export function Button({ variant = "primary", loading = false, loadingText, block = false, className, children, disabled, type = "button", ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClass(variant, block, className)}
      {...rest}
    >
      {loading && <Loader2 aria-hidden size={18} className="animate-spin motion-reduce:animate-none" />}
      {loading && loadingText ? loadingText : children}
    </button>
  );
}

interface ButtonLinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> {
  href: string;
  variant?: Variant;
  block?: boolean;
}

/** ลิงก์หน้าตาเป็นปุ่ม (ไปหน้าอื่น) */
export function ButtonLink({ href, variant = "primary", block = false, className, ...rest }: ButtonLinkProps) {
  return <Link href={href} className={buttonClass(variant, block, className)} {...rest} />;
}
