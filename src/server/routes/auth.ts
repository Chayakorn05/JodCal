import { and, desc, eq, gt, inArray, lt, ne } from "drizzle-orm";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { bmi } from "../../shared/calc";
import { changePasswordSchema, deleteAccountSchema, loginSchema, registerSchema, type AuthConfigDto, type Me } from "../../shared/schemas";
import type { Db } from "../db/client";
import { rateLimitHits, sessions, users, weightLogs, type UserRow } from "../db/schema";
import { clientIp, createLimiter, HttpError, isPgUniqueViolation, parseBody, type AppEnv, type Deps } from "../http";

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

export async function latestWeight(db: Db, userId: string) {
  const [row] = await db
    .select()
    .from(weightLogs)
    .where(eq(weightLogs.userId, userId))
    .orderBy(desc(weightLogs.date))
    .limit(1);
  return row;
}

export async function toMe({ db, config }: Deps, u: UserRow): Promise<Me> {
  // น้ำหนักปัจจุบันคือรายการน้ำหนักล่าสุดเสมอ ไม่เก็บซ้ำในโปรไฟล์
  const weightKg = (await latestWeight(db, u.id))?.weightKg ?? null;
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
  const allow = createLimiter(db, "login", config.loginLimit);
  let dummyHash: Promise<string> | null = null;

  const setSessionCookie = (c: Context, token: string) =>
    setCookie(c, COOKIE, token, {
      httpOnly: true,
      sameSite: "Lax",
      path: "/api",
      secure: config.secureCookies,
      maxAge: Math.floor(config.sessionTtlMs / 1000),
    });

  const startSession = async (c: Context, userId: string) => {
    const token = randomBytes(32).toString("base64url");
    await db.delete(sessions).where(lt(sessions.expiresAt, Date.now()));
    await db.insert(sessions).values({ id: tokenId(token), userId, expiresAt: Date.now() + config.sessionTtlMs });
    setSessionCookie(c, token);
  };

  const throttle = async (c: Context, email: string) => {
    const okIp = await allow(`ip:${clientIp(c, config.trustProxy)}`);
    const okEmail = await allow(`email:${email}`);
    if (!okIp || !okEmail)
      throw new HttpError(429, "too-many-attempts", "ลองหลายครั้งเกินไป กรุณารอ 15 นาทีแล้วลองใหม่");
  };

  // เทียบ hash ที่ยาวเท่ากันเสมอ เวลาตอบจึงไม่บอกใบ้ว่ารหัสถูกไปกี่ตัว
  const sha256 = (s: string) => createHash("sha256").update(s).digest();
  const inviteOk = (code: string | undefined) =>
    config.signupCode == null || timingSafeEqual(sha256(code ?? ""), sha256(config.signupCode));

  api.get("/auth/config", (c) => c.json({ inviteRequired: config.signupCode != null } satisfies AuthConfigDto));

  api.post("/auth/register", async (c) => {
    const input = await parseBody(c, registerSchema);
    await throttle(c, input.email);
    // ตรวจก่อนเช็กอีเมล คนที่ไม่มีรหัสจะได้รู้ไม่ได้ว่าอีเมลไหนมีบัญชีแล้ว
    if (!inviteOk(input.inviteCode)) throw new HttpError(403, "bad-invite-code", "รหัสเชิญไม่ถูกต้อง กรุณาขอจากผู้ดูแล");
    const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, input.email)).limit(1);
    if (existing) throw new HttpError(409, "email-taken", "อีเมลนี้ถูกใช้แล้ว");
    const passwordHash = await hashPassword(input.password);
    let user: UserRow;
    try {
      const [inserted] = await db
        .insert(users)
        .values({
          id: randomUUID(),
          email: input.email,
          passwordHash,
          name: input.name,
          createdAt: Date.now(),
        })
        .returning();
      user = inserted;
    } catch (err) {
      // จับ unique violation (23505) กรณีสมัครอีเมลเดียวกันเข้ามาพร้อมกันจากหลายคำขอ/อินสแตนซ์
      if (isPgUniqueViolation(err)) throw new HttpError(409, "email-taken", "อีเมลนี้ถูกใช้แล้ว");
      throw err;
    }
    await startSession(c, user.id);
    return c.json(await toMe(deps, user), 201);
  });

  api.post("/auth/login", async (c) => {
    const input = await parseBody(c, loginSchema);
    await throttle(c, input.email);
    const [user] = await db.select().from(users).where(eq(users.email, input.email)).limit(1);
    // ไม่พบอีเมลก็ยัง hash รหัสปลอม เพื่อให้เวลาตอบเท่ากัน
    const stored = user?.passwordHash ?? (await (dummyHash ??= hashPassword(randomUUID())));
    const ok = await verifyPassword(input.password, stored);
    if (!user || !ok) throw new HttpError(401, "bad-credentials", "อีเมลหรือรหัสผ่านไม่ถูกต้อง");
    await startSession(c, user.id);
    return c.json(await toMe(deps, user));
  });

  const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
    const token = getCookie(c, COOKIE);
    const id = token ? tokenId(token) : null;
    const now = Date.now();
    const row = id
      ? (
          await db
            .select({ user: users, expiresAt: sessions.expiresAt })
            .from(sessions)
            .innerJoin(users, eq(users.id, sessions.userId))
            .where(and(eq(sessions.id, id), gt(sessions.expiresAt, now)))
            .limit(1)
        )[0]
      : undefined;
    if (!row || !id || !token) throw new HttpError(401, "unauthenticated", "กรุณาเข้าสู่ระบบ");
    // อายุ session แบบเลื่อน: ต่ออายุอย่างมากชั่วโมงละครั้ง เพื่อไม่ต้องเขียนฐานข้อมูลทุกคำขอ
    const refreshAfterMs = Math.min(60 * 60_000, Math.floor(config.sessionTtlMs / 2));
    if (row.expiresAt - now < config.sessionTtlMs - refreshAfterMs) {
      await db.update(sessions).set({ expiresAt: now + config.sessionTtlMs }).where(eq(sessions.id, id));
      setSessionCookie(c, token);
    }
    c.set("user", row.user);
    c.set("sessionId", id);
    await next();
  };

  api.get("/auth/me", requireAuth, async (c) => c.json(await toMe(deps, c.get("user"))));

  // เปลี่ยนรหัสผ่าน: ต้องยืนยันรหัสเดิม แล้วออกจากระบบทุกเครื่องยกเว้นเครื่องนี้
  api.post("/auth/password", requireAuth, async (c) => {
    const input = await parseBody(c, changePasswordSchema);
    const user = c.get("user");
    await throttle(c, user.email);
    if (!(await verifyPassword(input.currentPassword, user.passwordHash)))
      throw new HttpError(400, "bad-current-password", "รหัสผ่านปัจจุบันไม่ถูกต้อง");
    const passwordHash = await hashPassword(input.newPassword);
    const sessionId = c.get("sessionId");
    await db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash }).where(eq(users.id, user.id));
      await tx.delete(sessions).where(and(eq(sessions.userId, user.id), ne(sessions.id, sessionId)));
    });
    return c.json({ ok: true });
  });

  api.post("/auth/logout", requireAuth, async (c) => {
    await db.delete(sessions).where(eq(sessions.id, c.get("sessionId")));
    deleteCookie(c, COOKIE, { path: "/api" });
    return c.json({ ok: true });
  });

  // ลบบัญชีถาวร: ยืนยันรหัสผ่าน ลบฐานข้อมูลก่อน แล้วค่อยลบรูปออกจากที่เก็บ
  api.post("/account/delete", requireAuth, async (c) => {
    const input = await parseBody(c, deleteAccountSchema);
    const user = c.get("user");
    await throttle(c, user.email);
    if (!(await verifyPassword(input.currentPassword, user.passwordHash)))
      throw new HttpError(400, "bad-current-password", "รหัสผ่านปัจจุบันไม่ถูกต้อง");
    await db.transaction(async (tx) => {
      // ตารางนี้ไม่ผูกกับ users จึงต้องลบเอง รวมแถวที่มีอีเมลของผู้ใช้
      await tx
        .delete(rateLimitHits)
        .where(inArray(rateLimitHits.key, [`ai:${user.id}`, `login:email:${user.email}`, `push:${user.id}`, `barcode:${user.id}`, `image:${user.id}`]));
      await tx.delete(users).where(eq(users.id, user.id));
    });
    // บัญชีถูกลบไปแล้ว ถ้าลบรูปไม่สำเร็จ ให้บันทึกไว้ให้ผู้ดูแลลบเอง ไม่ตอบผู้ใช้ว่าล้มเหลว
    try {
      await deps.images.removeUser(user.id);
    } catch (e) {
      console.error(`[account] ลบรูปของบัญชีที่ถูกลบไม่สำเร็จ ต้องลบเอง: userId=${user.id}`, e);
    }
    deleteCookie(c, COOKIE, { path: "/api" });
    return c.json({ ok: true });
  });

  return requireAuth;
}
