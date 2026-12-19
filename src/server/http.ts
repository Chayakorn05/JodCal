import { getConnInfo } from "@hono/node-server/conninfo";
import { and, eq, gte, lt, lte, sql } from "drizzle-orm";
import type { Context, MiddlewareHandler } from "hono";
import type { z } from "zod";
import { addDays, isValidDate, latestDateOnEarth } from "../shared/dates";
import { LIMITS } from "../shared/constants";
import type { Config } from "./config";
import type { Db } from "./db/client";
import { rateLimitHits, type UserRow } from "./db/schema";
import type { PushSender } from "./push";

export type AppEnv = { Variables: { user: UserRow; sessionId: string } };
export interface Deps {
  db: Db;
  config: Config;
  pushSender?: PushSender;
}

export class HttpError extends Error {
  constructor(
    public status: 400 | 401 | 403 | 404 | 409 | 415 | 422 | 429 | 502 | 503 | 504,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export const notFound = () => new HttpError(404, "not-found", "ไม่พบข้อมูล");

export function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const r = schema.safeParse(value);
  if (r.success) return r.data;
  const issue = r.error.issues[0];
  const path = issue.path.join(".");
  throw new HttpError(400, "invalid", path ? `${path}: ${issue.message}` : issue.message);
}

export async function parseBody<S extends z.ZodType>(c: Context, schema: S): Promise<z.output<S>> {
  let json: unknown;
  try {
    json = await c.req.json();
  } catch {
    throw new HttpError(400, "bad-json", "รูปแบบข้อมูลไม่ถูกต้อง");
  }
  return parse(schema, json);
}

/** วันที่ที่บันทึกได้: ไม่ใช่อนาคต และย้อนหลังไม่เกิน 1 ปี */
export function assertLoggableDate(date: string): void {
  const max = latestDateOnEarth();
  if (date > max) throw new HttpError(400, "future-date", "บันทึกวันอนาคตไม่ได้");
  if (date < addDays(max, -LIMITS.historyDays))
    throw new HttpError(400, "too-old", "บันทึกย้อนหลังได้ไม่เกิน 1 ปี");
}

export function dateQuery(c: Context): string {
  const date = c.req.query("date") ?? "";
  if (!isValidDate(date)) throw new HttpError(400, "invalid", "วันที่ไม่ถูกต้อง");
  return date;
}

const SECURITY_HEADERS: readonly [string, string][] = [
  ["X-Content-Type-Options", "nosniff"],
  ["X-Frame-Options", "DENY"],
  ["Referrer-Policy", "strict-origin-when-cross-origin"],
  ["Permissions-Policy", "camera=(self), microphone=(), geolocation=()"],
  [
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  ],
];

/** เพิ่ม HTTP security headers ให้ทุกคำตอบรวมถึงหน้า static และ error response */
export const securityHeaders: MiddlewareHandler = async (c, next) => {
  await next();
  for (const [name, value] of SECURITY_HEADERS) c.header(name, value);
};

/** ตัวจำกัดความถี่แบบหน้าต่างเวลา เก็บใน SQLite แยกตาม scope */
export function createLimiter(db: Db, scope: string, { max, windowMs }: { max: number; windowMs: number }) {
  const prefix = `${scope}:`;
  // ใช้ช่วง [scope:, scope;) แทน LIKE เพื่อให้ตรงตัวพิมพ์เล็กใหญ่และใช้ index (key, ts) ได้
  const upper = `${scope};`;
  return (key: string): boolean => {
    const now = Date.now();
    const cutoff = now - windowMs;
    const scopedKey = `${prefix}${key}`;
    return db.transaction((tx) => {
      tx.delete(rateLimitHits)
        .where(and(gte(rateLimitHits.key, prefix), lt(rateLimitHits.key, upper), lte(rateLimitHits.ts, cutoff)))
        .run();
      const count = tx
        .select({ n: sql<number>`count(*)` })
        .from(rateLimitHits)
        .where(eq(rateLimitHits.key, scopedKey))
        .get()!.n;
      if (count >= max) return false;
      tx.insert(rateLimitHits).values({ key: scopedKey, ts: now }).run();
      return true;
    });
  };
}

/**
 * IP ของผู้ใช้ ใช้กับตัวจำกัดการล็อกอิน
 * หลัง proxy ใช้ค่าขวาสุดของ X-Forwarded-For ซึ่ง proxy ของเราเป็นคนเติม ผู้ใช้ปลอมค่านี้ไม่ได้
 * (ถือว่ามี proxy ชั้นเดียว)
 */
export function clientIp(c: Context, trustProxy: boolean): string {
  if (trustProxy) {
    const hops = (c.req.header("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    if (hops.length) return hops[hops.length - 1];
  }
  try {
    return getConnInfo(c).remote.address ?? "unknown";
  } catch {
    return "unknown"; // ไม่มีข้อมูลการเชื่อมต่อ (เช่น ตอนทดสอบ)
  }
}
