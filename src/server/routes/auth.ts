import { getConnInfo } from "@hono/node-server/conninfo";
import { and, desc, eq, gt, lt, ne } from "drizzle-orm";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { bmi } from "../../shared/calc";
import { changePasswordSchema, loginSchema, registerSchema, type Me } from "../../shared/schemas";
import type { Db } from "../db/client";
import { sessions, users, weightLogs, type UserRow } from "../db/schema";
import { createLimiter, HttpError, parseBody, type AppEnv, type Deps } from "../http";

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
const COOKIE = "sid";

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, 64);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [, saltHex, hashHex] = stored.split("$");
  const expected = Buffer.from(hashHex, "hex");
  const actual = await scryptAsync(password, Buffer.from(saltHex, "hex"), expected.length);
  return timingSafeEqual(actual, expected);
}

const tokenId = (token: string) => createHash("sha256").update(token).digest("hex");

export function latestWeight(db: Db, userId: string) {
  return db
    .select()
    .from(weightLogs)
    .where(eq(weightLogs.userId, userId))
    .orderBy(desc(weightLogs.date))
    .limit(1)
    .get();
}

export function toMe({ db, config }: Deps, u: UserRow): Me {
  // น้ำหนักปัจจุบันคือรายการน้ำหนักล่าสุดเสมอ ไม่เก็บซ้ำในโปรไฟล์
  const weightKg = latestWeight(db, u.id)?.weightKg ?? null;
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    sex: u.sex,
    age: u.age,
    heightCm: u.heightCm,
    weightKg,
    bmi: weightKg != null && u.heightCm != null ? bmi(weightKg, u.heightCm) : null,
    goal:
      u.goalKcal != null && u.goalSettings
        ? {
            kcal: u.goalKcal,
            carbG: u.goalCarbG ?? 0,
            proteinG: u.goalProteinG ?? 0,
            fatG: u.goalFatG ?? 0,
            settings: u.goalSettings,
          }
        : null,
    aiEnabled: config.ai != null,
  };
}

export function registerAuthRoutes(api: Hono<AppEnv>, deps: Deps): MiddlewareHandler<AppEnv> {
  const { db, config } = deps;
  const allow = createLimiter(config.loginLimit);
  let dummyHash: Promise<string> | null = null;

  const setSessionCookie = (c: Context, token: string) =>
    setCookie(c, COOKIE, token, {
      httpOnly: true,
      sameSite: "Lax",
      path: "/api",
      secure: config.secureCookies,
      maxAge: config.sessionTtlMs / 1000,
    });

  const startSession = (c: Context, userId: string) => {
    const token = randomBytes(32).toString("base64url");
    db.delete(sessions).where(lt(sessions.expiresAt, Date.now())).run();
    db.insert(sessions)
      .values({ id: tokenId(token), userId, expiresAt: Date.now() + config.sessionTtlMs })
      .run();
    setSessionCookie(c, token);
  };

  const throttle = (c: Context, email: string) => {
    let ip = "unknown";
    try {
      ip = getConnInfo(c).remote.address ?? ip;
    } catch {
      // ไม่มีข้อมูลการเชื่อมต่อ (เช่น ตอนทดสอบ)
    }
    const okIp = allow(`ip:${ip}`);
    const okEmail = allow(`email:${email}`);
    if (!okIp || !okEmail)
      throw new HttpError(429, "too-many-attempts", "ลองหลายครั้งเกินไป กรุณารอ 15 นาทีแล้วลองใหม่");
  };

  api.post("/auth/register", async (c) => {
    const input = await parseBody(c, registerSchema);
    throttle(c, input.email);
    if (db.select({ id: users.id }).from(users).where(eq(users.email, input.email)).get())
      throw new HttpError(409, "email-taken", "อีเมลนี้ถูกใช้แล้ว");
    const user = db
      .insert(users)
      .values({
        id: randomUUID(),
        email: input.email,
        passwordHash: await hashPassword(input.password),
        name: input.name,
        createdAt: Date.now(),
      })
      .returning()
      .get();
    startSession(c, user.id);
    return c.json(toMe(deps, user), 201);
  });

  api.post("/auth/login", async (c) => {
    const input = await parseBody(c, loginSchema);
    throttle(c, input.email);
    const user = db.select().from(users).where(eq(users.email, input.email)).get();
    // ไม่พบอีเมลก็ยัง hash รหัสปลอม เพื่อให้เวลาตอบเท่ากัน
    const stored = user?.passwordHash ?? (await (dummyHash ??= hashPassword(randomUUID())));
    const ok = await verifyPassword(input.password, stored);
    if (!user || !ok) throw new HttpError(401, "bad-credentials", "อีเมลหรือรหัสผ่านไม่ถูกต้อง");
    startSession(c, user.id);
    return c.json(toMe(deps, user));
  });

  const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
    const token = getCookie(c, COOKIE);
    const id = token ? tokenId(token) : null;
    const now = Date.now();
    const row = id
      ? db
          .select({ user: users, expiresAt: sessions.expiresAt })
          .from(sessions)
          .innerJoin(users, eq(users.id, sessions.userId))
          .where(and(eq(sessions.id, id), gt(sessions.expiresAt, now)))
          .get()
      : undefined;
    if (!row || !id || !token) throw new HttpError(401, "unauthenticated", "กรุณาเข้าสู่ระบบ");
    // อายุ session แบบเลื่อน: ต่ออายุเมื่อผ่านไปเกิน 1 นาที เพื่อไม่ต้องเขียนฐานข้อมูลทุกคำขอ
    if (row.expiresAt - now < config.sessionTtlMs - 60_000) {
      db.update(sessions).set({ expiresAt: now + config.sessionTtlMs }).where(eq(sessions.id, id)).run();
      setSessionCookie(c, token);
    }
    c.set("user", row.user);
    c.set("sessionId", id);
    await next();
  };

  api.get("/auth/me", requireAuth, (c) => c.json(toMe(deps, c.get("user"))));

  // เปลี่ยนรหัสผ่าน: ต้องยืนยันรหัสเดิม แล้วออกจากระบบทุกเครื่องยกเว้นเครื่องนี้
  api.post("/auth/password", requireAuth, async (c) => {
    const input = await parseBody(c, changePasswordSchema);
    const user = c.get("user");
    throttle(c, user.email);
    if (!(await verifyPassword(input.currentPassword, user.passwordHash)))
      throw new HttpError(400, "bad-current-password", "รหัสผ่านปัจจุบันไม่ถูกต้อง");
    const passwordHash = await hashPassword(input.newPassword);
    db.update(users)
      .set({ passwordHash })
      .where(eq(users.id, user.id))
      .run();
    db.delete(sessions)
      .where(and(eq(sessions.userId, user.id), ne(sessions.id, c.get("sessionId"))))
      .run();
    return c.json({ ok: true });
  });

  api.post("/auth/logout", requireAuth, (c) => {
    db.delete(sessions).where(eq(sessions.id, c.get("sessionId"))).run();
    deleteCookie(c, COOKIE, { path: "/api" });
    return c.json({ ok: true });
  });

  return requireAuth;
}
