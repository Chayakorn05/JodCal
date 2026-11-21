import { getConnInfo } from "@hono/node-server/conninfo";
import type { Context } from "hono";
import type { z } from "zod";
import { addDays, isValidDate, latestDateOnEarth } from "../shared/dates";
import { LIMITS } from "../shared/constants";
import type { Config } from "./config";
import type { Db } from "./db/client";
import type { UserRow } from "./db/schema";

export type AppEnv = { Variables: { user: UserRow; sessionId: string } };
export interface Deps {
  db: Db;
  config: Config;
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

/** ตัวจำกัดความถี่แบบหน้าต่างเวลา เก็บในหน่วยความจำ */
export function createLimiter({ max, windowMs }: { max: number; windowMs: number }) {
  const hits = new Map<string, number[]>();
  return (key: string): boolean => {
    const now = Date.now();
    const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= max) {
      hits.set(key, recent);
      return false;
    }
    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 10_000) for (const [k, v] of hits) if (now - v[v.length - 1] >= windowMs) hits.delete(k);
    return true;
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
