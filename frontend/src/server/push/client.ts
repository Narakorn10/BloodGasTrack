// ส่ง Web Push ฝั่งเซิร์ฟเวอร์เท่านั้น · กุญแจอ่านจาก env ไม่เก็บในฐาน ไม่พิมพ์ลง log
import webpush from "web-push";

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}
export type PushSender = {
  /** "gone" = เครื่องยกเลิกรับแล้ว (404/410) ให้ปิดการลงทะเบียน */
  push(to: PushTarget, payload: { title: string; body: string; url: string }): Promise<"sent" | "gone">;
};

export const vapidPublicKey = (): string => (process.env.VAPID_PRIVATE_KEY ? (process.env.VAPID_PUBLIC_KEY ?? "") : "");

export function getPushSender(): PushSender | null {
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT;
  if (!publicKey || !privateKey || !subject) return null;
  return {
    push: async (to, payload) => {
      try {
        await webpush.sendNotification({ endpoint: to.endpoint, keys: { p256dh: to.p256dh, auth: to.auth } }, JSON.stringify(payload), {
          vapidDetails: { subject, publicKey, privateKey },
          TTL: 12 * 3600,
          timeout: 8_000,
        });
        return "sent";
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) return "gone";
        throw new Error("Push send failed");
      }
    },
  };
}
