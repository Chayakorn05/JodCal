import { and, eq, sql } from "drizzle-orm";
import type { Hono } from "hono";
import { normalizeBarcode, parseOffProduct } from "../../shared/barcode";
import type { BarcodeLookupResult } from "../../shared/schemas";
import { barcodeProducts, mealIngredients, type BarcodeProductRow } from "../db/schema";
import { createLimiter, HttpError, type AppEnv, type Deps } from "../http";

const FOUND_TTL_MS = 30 * 24 * 60 * 60_000;
const NOT_FOUND_TTL_MS = 24 * 60 * 60_000;
const OFF_TIMEOUT_MS = 8_000;
const OFF_MAX_BYTES = 1024 * 1024;
const OFF_FIELDS =
  "code,product_name,product_name_th,brands,nutriments,nutrition_data_per,serving_quantity,serving_quantity_unit,product_quantity,product_quantity_unit";

function toDto(row: BarcodeProductRow): BarcodeLookupResult {
  if (!row.found) return { found: false, code: row.code };
  return {
    found: true,
    product: {
      code: row.code,
      name: row.name,
      brand: row.brand,
      per100g: {
        kcal: row.kcal,
        carbG: row.carbG,
        sugarG: row.sugarG,
        proteinG: row.proteinG,
        fatG: row.fatG,
      },
      servingG: row.servingG,
      packageG: row.packageG,
      isLiquid: row.isLiquid,
    },
  };
}

async function readJsonLimited(res: Response, maxBytes: number): Promise<unknown> {
  const clHeader = res.headers.get("content-length");
  if (clHeader != null) {
    const cl = Number(clHeader);
    if (Number.isFinite(cl) && cl > maxBytes) {
      await res.body?.cancel().catch(() => {});
      throw new Error("response-too-large");
    }
  }
  if (!res.body) {
    const text = await res.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) throw new Error("response-too-large");
    return JSON.parse(text);
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error("response-too-large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(Buffer.concat(chunks, total).toString("utf8"));
}

export function registerBarcodeRoutes(api: Hono<AppEnv>, { db, config }: Deps) {
  const allow = createLimiter(db, "barcode", config.barcodeLimit);
  // รวมคำขอค้นหา code เดียวกันที่เข้ามาพร้อมกันในโปรเซสให้เรียก Open Food Facts เพียงครั้งเดียว
  const inFlight = new Map<string, Promise<BarcodeLookupResult | "initiator-rate-limited">>();

  const upsertRow = async (values: typeof barcodeProducts.$inferInsert) => {
    await db
      .insert(barcodeProducts)
      .values(values)
      .onConflictDoUpdate({
        target: barcodeProducts.code,
        set: {
          found: sql`excluded.found`,
          name: sql`excluded.name`,
          brand: sql`excluded.brand`,
          kcal: sql`excluded.kcal`,
          carbG: sql`excluded.carb_g`,
          sugarG: sql`excluded.sugar_g`,
          proteinG: sql`excluded.protein_g`,
          fatG: sql`excluded.fat_g`,
          servingG: sql`excluded.serving_g`,
          packageG: sql`excluded.package_g`,
          isLiquid: sql`excluded.is_liquid`,
          fetchedAt: sql`excluded.fetched_at`,
        },
      });
  };

  const fetchFromOff = async (code: string, cached: BarcodeProductRow | undefined): Promise<BarcodeLookupResult> => {
    const staleFound = cached?.found ? toDto(cached) : null;
    /** ใช้ข้อมูลเดิมต่อ และเลื่อนเวลาเพื่อไม่ต้องถาม Open Food Facts ใหม่ทุกครั้ง */
    const keepCached = async (dto: BarcodeLookupResult) => {
      await db.update(barcodeProducts).set({ fetchedAt: Date.now() }).where(eq(barcodeProducts.code, code));
      return dto;
    };
    try {
      const url = `https://world.openfoodfacts.org/api/v2/product/${code}?fields=${OFF_FIELDS}`;
      const res = await fetch(url, {
        headers: { "User-Agent": config.offUserAgent },
        signal: AbortSignal.timeout(OFF_TIMEOUT_MS),
        redirect: "error",
      });

      let notFoundInOff = res.status === 404;
      let json: unknown = null;
      if (!notFoundInOff) {
        if (!res.ok) throw new Error(`off-http-${res.status}`);
        json = await readJsonLimited(res, OFF_MAX_BYTES);
        if (typeof json === "object" && json !== null && "status" in json && (json as { status: unknown }).status === 0) {
          notFoundInOff = true;
        }
      }

      if (notFoundInOff) {
        // ห้ามแก้แถวที่พบแล้วให้กลายเป็นไม่พบ หากยังมีมื้ออาหารอ้างอิงอยู่
        if (staleFound) {
          const [used] = await db
            .select({ id: mealIngredients.id })
            .from(mealIngredients)
            .where(and(eq(mealIngredients.source, "barcode"), eq(mealIngredients.foodId, code)))
            .limit(1);
          if (used) return await keepCached(staleFound);
        }
        await upsertRow({
          code,
          found: false,
          name: null,
          brand: null,
          kcal: null,
          carbG: null,
          sugarG: null,
          proteinG: null,
          fatG: null,
          servingG: null,
          packageG: null,
          isLiquid: false,
          fetchedAt: Date.now(),
        });
        return { found: false, code };
      }

      const parsed = parseOffProduct(json);
      if (!parsed) throw new Error("off-bad-payload");
      // ต้นทางเคยมี kcal แต่ตอนนี้หายไป: ใช้ของเดิม ไม่อย่างนั้นมื้อเก่าที่ใช้สินค้านี้จะแก้ไขไม่ได้
      if (staleFound && cached?.kcal != null && parsed.per100g.kcal == null) return await keepCached(staleFound);

      await upsertRow({
        code,
        found: true,
        name: parsed.name,
        brand: parsed.brand,
        kcal: parsed.per100g.kcal,
        carbG: parsed.per100g.carbG,
        sugarG: parsed.per100g.sugarG,
        proteinG: parsed.per100g.proteinG,
        fatG: parsed.per100g.fatG,
        servingG: parsed.servingG,
        packageG: parsed.packageG,
        isLiquid: parsed.isLiquid,
        fetchedAt: Date.now(),
      });
      return { found: true, product: { code, ...parsed } };
    } catch {
      if (staleFound) return staleFound;
      throw new HttpError(502, "barcode-unavailable", "ค้นหาข้อมูลสินค้าไม่สำเร็จ กรุณาลองใหม่หรือกรอกข้อมูลจากฉลาก");
    }
  };

  api.get("/foods/barcode/:code", async (c) => {
    const code = normalizeBarcode(c.req.param("code"));
    if (!code) throw new HttpError(400, "bad-barcode", "รหัสบาร์โค้ดไม่ถูกต้อง (รองรับ EAN-8, UPC-A, EAN-13, GTIN-14)");

    const [cached] = await db.select().from(barcodeProducts).where(eq(barcodeProducts.code, code)).limit(1);
    if (cached) {
      const ttl = cached.found ? FOUND_TTL_MS : NOT_FOUND_TTL_MS;
      if (Date.now() - cached.fetchedAt < ttl) return c.json(toDto(cached));
    }

    while (true) {
      const existing = inFlight.get(code);
      if (existing) {
        const res = await existing;
        if (res !== "initiator-rate-limited") return c.json(res);
        continue;
      }

      const task = (async (): Promise<BarcodeLookupResult | "initiator-rate-limited"> => {
        if (!(await allow(c.get("user").id))) return "initiator-rate-limited";
        return fetchFromOff(code, cached);
      })().finally(() => {
        if (inFlight.get(code) === task) inFlight.delete(code);
      });
      inFlight.set(code, task);

      const res = await task;
      if (res === "initiator-rate-limited") {
        throw new HttpError(429, "barcode-rate-limit", "ค้นหาบาร์โค้ดถี่เกินไป กรุณารอสักครู่แล้วลองใหม่");
      }
      return c.json(res);
    }
  });
}
