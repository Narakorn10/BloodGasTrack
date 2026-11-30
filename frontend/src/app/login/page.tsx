"use client";

import { Droplets, Eye, EyeOff } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { Field, inputClass } from "@/components/ui/Field";
import { signIn } from "@/lib/auth";
import { getSession, purgeLegacyKeys, takeReturnTo } from "@/lib/session";

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    purgeLegacyKeys();
    const existing = getSession();
    if (existing) router.replace(existing.user.mustChangePassword ? "/change-password" : "/dashboard");
  }, [router]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    const result = await signIn(username, password);
    if (result.ok) {
      if (result.user.mustChangePassword) {
        router.replace("/change-password");
        return;
      }
      router.replace(takeReturnTo() ?? "/dashboard");
      return;
    }
    setError(result.message);
    setBusy(false);
  }

  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-8 px-4 py-10">
      <div className="flex items-center gap-3">
        <span className="grid size-12 place-items-center rounded-control bg-primary text-primary-foreground">
          <Droplets aria-hidden size={26} />
        </span>
        <div>
          <h1 className="text-2xl">BloodGasTrack</h1>
          <p className="text-muted-foreground">บันทึกน้ำยาเครื่อง Blood Gas</p>
        </div>
      </div>

      <form onSubmit={onSubmit} className="flex flex-col gap-5 rounded-card border border-border bg-card p-5" noValidate>
        <h2 className="text-xl">เข้าสู่ระบบ</h2>

        <Field label="ชื่อผู้ใช้">
          <input
            className={inputClass}
            name="username"
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            required
          />
        </Field>

        <Field label="รหัสผ่าน">
          {(control) => (
          <div className="relative">
            <input
              {...control}
              className={`${inputClass} pr-14`}
              name="password"
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? "ซ่อนรหัสผ่าน" : "แสดงรหัสผ่าน"}
              className="absolute right-0 top-0 grid size-11 place-items-center text-muted-foreground"
            >
              {showPassword ? <EyeOff aria-hidden size={20} /> : <Eye aria-hidden size={20} />}
            </button>
          </div>
          )}
        </Field>

        {error && (
          <p role="alert" className="rounded-control border border-danger bg-danger-soft px-3.5 py-2.5 text-danger-text">
            {error}
          </p>
        )}

        <Button type="submit" block loading={busy} loadingText="กำลังเข้าสู่ระบบ…">
          เข้าสู่ระบบ
        </Button>
      </form>
    </main>
  );
}
