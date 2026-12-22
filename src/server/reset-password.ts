import { eq } from "drizzle-orm";
import { randomInt } from "node:crypto";
import type { Db } from "./db/client";
import { rateLimitHits, sessions, users } from "./db/schema";
import { hashPassword } from "./routes/auth";

// ตัดตัวที่อ่านสับสนออก (0/o, 1/l/i) เพราะต้องพิมพ์ตามหรือบอกต่อกัน
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

/** รหัสชั่วคราวแบบ xxxx-xxxx-xxxx */
export function temporaryPassword(): string {
  const chars = Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  return chars.match(/.{4}/g)!.join("-");
}

/** ตั้งรหัสผ่านใหม่และออกจากระบบทุกเครื่อง คืน null ถ้าไม่มีบัญชีนี้ */
export async function resetPassword(db: Db, rawEmail: string): Promise<{ email: string; password: string } | null> {
  const email = rawEmail.trim().toLowerCase();
  const password = temporaryPassword();
  const passwordHash = await hashPassword(password);
  return db.transaction(async (tx) => {
    const [user] = await tx.update(users).set({ passwordHash }).where(eq(users.email, email)).returning({ id: users.id });
    if (!user) return null;
    await tx.delete(sessions).where(eq(sessions.userId, user.id));
    // คนที่ลืมรหัสมักลองผิดจนถูกพักไว้ ล้างให้เข้าด้วยรหัสใหม่ได้ทันที
    await tx.delete(rateLimitHits).where(eq(rateLimitHits.key, `login:email:${email}`));
    return { email, password };
  });
}
