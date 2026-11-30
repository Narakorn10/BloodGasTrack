export const ROLE_LABEL: Record<string, string> = { admin: "ผู้ดูแลระบบ", technician: "ช่างบริการ", ward: "ผู้ใช้หอ" };

const norm = (role: string) => role.trim().toLowerCase();

export const roleLabel = (role: string): string => ROLE_LABEL[norm(role)] ?? "ผู้ใช้";
export const isAdmin = (role: string): boolean => norm(role) === "admin";
