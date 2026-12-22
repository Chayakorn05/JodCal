import { eq } from "drizzle-orm";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeBarcode, parseOffProduct } from "../src/shared/barcode";
import { addDays, localToday } from "../src/shared/dates";
import { createApi } from "../src/server/app";
import { loadConfig, type Config } from "../src/server/config";
import type { Db } from "../src/server/db/client";
import { barcodeProducts, rateLimitHits } from "../src/server/db/schema";
import { LocalImageStore } from "../src/server/images";
import { closeDb, createTestDb, resetTestDb } from "./db-helper";

const ORIGIN = "http://localhost";
const today = localToday();
const CODE_EAN13 = "8850999320007";
const CODE_EAN13_ALT = "4006381333931";
const CODE_EAN8 = "73513537";
const CODE_UPCA = "036000291452";
const CODE_GTIN14 = "10012345678902";

let testDb: Db;
const tempDirs: string[] = [];

beforeAll(async () => {
  testDb = await createTestDb();
});

beforeEach(async () => {
  await resetTestDb(testDb);
});

afterAll(async () => {
  await closeDb(testDb);
});

function setup(overrides: Partial<Config> = {}, db: Db = testDb) {
  const dataDir = mkdtempSync(path.join(tmpdir(), "jodcal-barcode-"));
  tempDirs.push(dataDir);
  const config = { ...loadConfig({}), dataDir, ...overrides };
  const api = createApi({ db, config, images: new LocalImageStore(dataDir) });

  const client = () => {
    let cookie = "";
    return async (method: string, url: string, body?: unknown) => {
      const res = await api.request(url, {
        method,
        headers: { Origin: ORIGIN, Host: "localhost", "Content-Type": "application/json", Cookie: cookie },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const set = res.headers.get("set-cookie");
      if (set) cookie = set.split(";")[0];
      const json: any = res.headers.get("content-type")?.includes("json") ? await res.json() : null;
      return { status: res.status, json, headers: res.headers };
    };
  };

  const signUp = async (email = "a@example.com") => {
    const call = client();
    const res = await call("POST", "/auth/register", { email, password: "password123", name: "ทดสอบ" });
    expect(res.status).toBe(201);
    return call;
  };

  return { client, signUp, api, db, config };
}

const offFound = (product: Record<string, unknown>) =>
  new Response(JSON.stringify({ status: 1, product }), { status: 200, headers: { "Content-Type": "application/json" } });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  while (tempDirs.length) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("normalizeBarcode", () => {
  it("รองรับ EAN-8, UPC-A (เติม 0 เป็น 13 หลัก), EAN-13, GTIN-14 และปฏิเสธค่าที่ผิด", () => {
    expect(normalizeBarcode(CODE_EAN8)).toBe(CODE_EAN8);
    expect(normalizeBarcode(CODE_UPCA)).toBe(`0${CODE_UPCA}`);
    expect(normalizeBarcode(CODE_EAN13)).toBe(CODE_EAN13);
    expect(normalizeBarcode(CODE_GTIN14)).toBe(CODE_GTIN14);
    expect(normalizeBarcode(`  ${CODE_EAN13}  `)).toBe(CODE_EAN13);

    // check digit ผิด
    expect(normalizeBarcode("8850999320008")).toBeNull();
    expect(normalizeBarcode("73513538")).toBeNull();
    expect(normalizeBarcode("036000291453")).toBeNull();
    expect(normalizeBarcode("10012345678903")).toBeNull();

    // ความยาวหรืออักขระผิด
    expect(normalizeBarcode("")).toBeNull();
    expect(normalizeBarcode("1234567")).toBeNull();
    expect(normalizeBarcode("123456789")).toBeNull();
    expect(normalizeBarcode("12345678901")).toBeNull();
    expect(normalizeBarcode("123456789012345")).toBeNull();
    expect(normalizeBarcode("885099932000a")).toBeNull();
    expect(normalizeBarcode("885-0999320007")).toBeNull();
  });
});

describe("parseOffProduct", () => {
  it("แปลงชื่อ แบรนด์ สารอาหาร หน่วยบริโภค และเครื่องดื่มครบทุกเงื่อนไข", () => {
    const longThai = "ก".repeat(95);
    const parsed = parseOffProduct({
      status: 1,
      product: {
        product_name_th: `  ${longThai}  `,
        product_name: "Fallback English",
        brands: "Brand A, Brand B",
        nutriments: {
          "energy-kcal_100g": "45.678",
          energy_100g: 999,
          carbohydrates_100g: 10.124,
          sugars_100g: "5.5",
          proteins_100g: 3,
          fat_100g: "1.999",
        },
        nutrition_data_per: "100ml",
        serving_quantity: "250",
        serving_quantity_unit: "ML",
        product_quantity: 1000,
        product_quantity_unit: "ml",
      },
    });
    expect(parsed).toEqual({
      name: "ก".repeat(80),
      brand: "Brand A",
      per100g: { kcal: 45.68, carbG: 10.12, sugarG: 5.5, proteinG: 3, fatG: 2 },
      servingG: 250,
      packageG: 1000,
      isLiquid: true,
    });
  });

  it("ใช้ energy_100g (kJ / 4.184) เมื่อไม่มี kcal, คงค่า 0 จริง, และเปลี่ยนค่าเกินจริง/ไม่มีข้อมูลเป็น null", () => {
    const kjOnly = parseOffProduct({
      status: 1,
      product: {
        product_name: "  ขนมปัง  ",
        brands: "",
        nutriments: {
          energy_100g: 418.4,
          carbohydrates_100g: -1,
          sugars_100g: 105,
          proteins_100g: "NaN",
        },
        serving_quantity: 30,
        product_quantity: 6000, // เกิน 5000 -> null
      },
    });
    expect(kjOnly).toEqual({
      name: "ขนมปัง",
      brand: null,
      per100g: { kcal: 100, carbG: null, sugarG: null, proteinG: null, fatG: null },
      servingG: 30,
      packageG: null,
      isLiquid: false,
    });

    const zeroKcal = parseOffProduct({
      status: 1,
      product: {
        brands: "Zero Co, Other",
        nutriments: { "energy-kcal_100g": 0, sugars_100g: 0 },
        serving_quantity: 330,
        serving_quantity_unit: "oz", // ไม่ใช่ g/ml -> null
        product_quantity: 0, // <= 0 -> null
        nutrition_data_per: "100ml",
      },
    });
    expect(zeroKcal).toEqual({
      name: "Zero Co, Other",
      brand: "Zero Co",
      per100g: { kcal: 0, carbG: null, sugarG: 0, proteinG: null, fatG: null },
      servingG: null,
      packageG: null,
      isLiquid: true,
    });

    // kcal > 900 -> null, kJ > 900*4.184 -> null
    expect(
      parseOffProduct({
        status: 1,
        product: { nutriments: { "energy-kcal_100g": 901 } },
      })?.per100g.kcal,
    ).toBeNull();
    expect(
      parseOffProduct({
        status: 1,
        product: { nutriments: { energy_100g: 4000 } },
      })?.per100g.kcal,
    ).toBeNull();
    expect(parseOffProduct({ status: 0 })).toBeNull();
    expect(parseOffProduct(null)).toBeNull();
  });
});

describe("GET /api/foods/barcode/:code", () => {
  it("ต้องล็อกอิน ตรวจรูปแบบ และ cache พบ 30 วัน / ไม่พบ 1 วัน", async () => {
    const { client, signUp } = setup({ offUserAgent: "JodCalTest/1.0" });
    expect((await client()("GET", `/foods/barcode/${CODE_EAN13}`)).status).toBe(401);

    const call = await signUp();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    expect((await call("GET", "/foods/barcode/not-a-barcode")).json.error.code).toBe("bad-barcode");
    expect(fetchMock).not.toHaveBeenCalled();

    const nowSpy = vi.spyOn(Date, "now");
    nowSpy.mockReturnValue(1_000_000_000_000);

    fetchMock.mockResolvedValueOnce(
      offFound({
        product_name_th: "นมถั่วเหลือง",
        brands: "ไวตามิ้ลค์",
        nutriments: { "energy-kcal_100g": 60, carbohydrates_100g: 6, sugars_100g: 5, proteins_100g: 3, fat_100g: 2.5 },
        serving_quantity: 250,
        serving_quantity_unit: "ml",
        product_quantity: 250,
        product_quantity_unit: "ml",
      }),
    );

    const first = await call("GET", `/foods/barcode/${CODE_EAN13}`);
    expect(first.status).toBe(200);
    expect(first.json).toEqual({
      found: true,
      product: {
        code: CODE_EAN13,
        name: "นมถั่วเหลือง",
        brand: "ไวตามิ้ลค์",
        per100g: { kcal: 60, carbG: 6, sugarG: 5, proteinG: 3, fatG: 2.5 },
        servingG: 250,
        packageG: 250,
        isLiquid: true,
      },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchMock.mock.calls[0];
    expect(calledUrl).toContain(`/api/v2/product/${CODE_EAN13}?fields=`);
    expect(calledInit).toMatchObject({
      headers: { "User-Agent": "JodCalTest/1.0" },
      redirect: "error",
    });
    expect(calledInit.signal).toBeInstanceOf(AbortSignal);

    // ภายใน 30 วัน: ใช้ cache ไม่ยิง fetch
    nowSpy.mockReturnValue(1_000_000_000_000 + 29 * 24 * 60 * 60_000);
    expect((await call("GET", `/foods/barcode/${CODE_EAN13}`)).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // เกิน 30 วัน: เรียก OFF ใหม่
    nowSpy.mockReturnValue(1_000_000_000_000 + 31 * 24 * 60 * 60_000);
    fetchMock.mockResolvedValueOnce(
      offFound({ product_name_th: "นมถั่วเหลืองสูตรใหม่", nutriments: { "energy-kcal_100g": 65 } }),
    );
    const refreshed = await call("GET", `/foods/barcode/${CODE_EAN13}`);
    expect(refreshed.json.product.per100g.kcal).toBe(65);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // ไม่พบ (404 และ status 0): cache 1 วัน
    fetchMock.mockResolvedValueOnce(new Response("not found", { status: 404 }));
    const nf1 = await call("GET", `/foods/barcode/${CODE_EAN8}`);
    expect(nf1.status).toBe(200);
    expect(nf1.json).toEqual({ found: false, code: CODE_EAN8 });
    expect(fetchMock).toHaveBeenCalledTimes(3);

    nowSpy.mockReturnValue(1_000_000_000_000 + 31 * 24 * 60 * 60_000 + 12 * 60 * 60_000);
    expect((await call("GET", `/foods/barcode/${CODE_EAN8}`)).json).toEqual({ found: false, code: CODE_EAN8 });
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // เกิน 1 วัน: เรียก OFF ใหม่ (ทดสอบ status 0 ด้วย)
    nowSpy.mockReturnValue(1_000_000_000_000 + 32 * 24 * 60 * 60_000 + 60_000);
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ status: 0 }), { status: 200 }));
    expect((await call("GET", `/foods/barcode/${CODE_EAN8}`)).json).toEqual({ found: false, code: CODE_EAN8 });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("OFF ล่มใช้ cache เก่าที่ found, ถ้าไม่มี cache คืน 502 และห้าม cache ว่าไม่พบ", async () => {
    const { signUp, db } = setup();
    const call = await signUp();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const nowSpy = vi.spyOn(Date, "now");
    nowSpy.mockReturnValue(1_000_000_000_000);

    // 1) ไม่มี cache + OFF ล่ม (503, timeout, เกิน 1MB) -> 502 และไม่บันทึกลง barcode_products
    fetchMock.mockResolvedValueOnce(new Response("err", { status: 503 }));
    const err503 = await call("GET", `/foods/barcode/${CODE_EAN13_ALT}`);
    expect(err503.status).toBe(502);
    expect(err503.json.error.code).toBe("barcode-unavailable");
    expect((await db.select().from(barcodeProducts).where(eq(barcodeProducts.code, CODE_EAN13_ALT)))[0]).toBeUndefined();

    // 2) ลองใหม่ได้ (เพราะไม่ได้ cache ว่าไม่พบ) แล้วเจอข้อมูล
    fetchMock.mockResolvedValueOnce(
      offFound({ product_name: "ช็อกโกแลต", nutriments: { "energy-kcal_100g": 540 } }),
    );
    expect((await call("GET", `/foods/barcode/${CODE_EAN13_ALT}`)).json.found).toBe(true);

    // 3) หมดอายุ 30 วัน แล้ว OFF ล่ม (429 / network error / >1MB) -> ใช้ cache เก่า
    nowSpy.mockReturnValue(1_000_000_000_000 + 35 * 24 * 60 * 60_000);
    fetchMock.mockResolvedValueOnce(new Response("rate", { status: 429 }));
    const stale1 = await call("GET", `/foods/barcode/${CODE_EAN13_ALT}`);
    expect(stale1.status).toBe(200);
    expect(stale1.json).toMatchObject({ found: true, product: { name: "ช็อกโกแลต", per100g: { kcal: 540 } } });

    fetchMock.mockRejectedValueOnce(new Error("network down"));
    const stale2 = await call("GET", `/foods/barcode/${CODE_EAN13_ALT}`);
    expect(stale2.status).toBe(200);
    expect(stale2.json.product.name).toBe("ช็อกโกแลต");

    const hugeBody = "{" + " ".repeat(1024 * 1024 + 10) + "}";
    fetchMock.mockResolvedValueOnce(new Response(hugeBody, { status: 200 }));
    const stale3 = await call("GET", `/foods/barcode/${CODE_EAN13_ALT}`);
    expect(stale3.status).toBe(200);
    expect(stale3.json.product.name).toBe("ช็อกโกแลต");
  });

  it("rate limit นับเฉพาะการเรียก OFF จริง และคำขอพร้อมกันสำหรับ code เดียวกันเรียกครั้งเดียว", async () => {
    const { signUp } = setup({ barcodeLimit: { max: 2, windowMs: 10 * 60_000 } });
    const call = await signUp("a@example.com");
    const other = await signUp("b@example.com");

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    // คำขอพร้อมกัน 3 ครั้งสำหรับ code เดียวกัน -> ยิง fetch 1 ครั้ง และนับ rate limit 1 ครั้ง
    let resolveFetch!: (r: Response) => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((r) => {
          resolveFetch = r;
        }),
    );

    // รอให้คำขอของ a เป็นผู้เริ่มก่อน ไม่งั้นบน Postgres จริง b อาจถึงก่อนและโดนหักโควตาแทน
    const p1 = call("GET", `/foods/barcode/${CODE_EAN13}`);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const p2 = call("GET", `/foods/barcode/${CODE_EAN13}`);
    const p3 = other("GET", `/foods/barcode/${CODE_EAN13}`);
    // ให้อีกสองคำขอเข้ามารอผลเดียวกันก่อนที่ต้นทางจะตอบ
    await new Promise((r) => setTimeout(r, 100));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    resolveFetch(offFound({ product_name: "สินค้า 1", nutriments: { "energy-kcal_100g": 100 } }));
    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    expect([r1.status, r2.status, r3.status]).toEqual([200, 200, 200]);

    // เรียกจาก cache ซ้ำหลายครั้งไม่กิน rate limit
    expect((await call("GET", `/foods/barcode/${CODE_EAN13}`)).status).toBe(200);
    expect((await call("GET", `/foods/barcode/${CODE_EAN13}`)).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // เรียก code ใหม่ครั้งที่ 2 ผ่าน (เหลือโควตา 0)
    fetchMock.mockResolvedValueOnce(offFound({ product_name: "สินค้า 2", nutriments: { "energy-kcal_100g": 200 } }));
    expect((await call("GET", `/foods/barcode/${CODE_EAN8}`)).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // ครั้งที่ 3 โดน 429 แต่จาก cache ยังดึงได้ปกติ
    expect((await call("GET", `/foods/barcode/${CODE_EAN13_ALT}`)).status).toBe(429);
    expect((await call("GET", `/foods/barcode/${CODE_EAN13}`)).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("ต้นทางลบ kcal ออกภายหลัง: ใช้ข้อมูลเดิมต่อ และไม่ถามใหม่ทุกครั้ง", async () => {
    const { signUp } = setup();
    const call = await signUp();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const nowSpy = vi.spyOn(Date, "now");
    nowSpy.mockReturnValue(1_000_000_000_000);
    fetchMock.mockResolvedValueOnce(offFound({ product_name: "ขนมปัง", nutriments: { "energy-kcal_100g": 275 } }));
    await call("GET", `/foods/barcode/${CODE_EAN13}`);

    nowSpy.mockReturnValue(1_000_000_000_000 + 31 * 24 * 60 * 60_000);
    // session หมดอายุตามเวลาที่เลื่อนไป จึงล็อกอินใหม่
    await call("POST", "/auth/login", { email: "a@example.com", password: "password123" });
    fetchMock.mockResolvedValueOnce(offFound({ product_name: "ขนมปัง", nutriments: {} }));
    expect((await call("GET", `/foods/barcode/${CODE_EAN13}`)).json.product.per100g.kcal).toBe(275);
    expect((await call("GET", `/foods/barcode/${CODE_EAN13}`)).json.product.per100g.kcal).toBe(275);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("ห้ามแก้แถว found เป็นไม่พบเมื่อมีมื้ออาหารอ้างอิงอยู่", async () => {
    const { signUp, db } = setup();
    const call = await signUp();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const nowSpy = vi.spyOn(Date, "now");
    nowSpy.mockReturnValue(1_000_000_000_000);

    fetchMock.mockResolvedValueOnce(
      offFound({
        product_name_th: "โยเกิร์ต",
        nutriments: { "energy-kcal_100g": 80, proteins_100g: 4 },
        serving_quantity: 135,
        serving_quantity_unit: "g",
      }),
    );
    expect((await call("GET", `/foods/barcode/${CODE_EAN13}`)).status).toBe(200);

    // บันทึกมื้อที่ใช้สินค้านี้
    const mealRes = await call("POST", "/meals", {
      name: "ของว่าง",
      mealType: "snack",
      date: today,
      imageId: null,
      ingredients: [
        {
          name: "โยเกิร์ต",
          amount: 135,
          refAmount: 100,
          unit: "g",
          ref: { kcal: 1, carbG: null, sugarG: null, proteinG: null, fatG: null },
          source: "barcode",
          foodId: CODE_EAN13,
        },
      ],
    });
    expect(mealRes.status).toBe(201);

    // ผ่านไป >30 วัน OFF ตอบ 404 -> ต้องคงแถวเดิมในตารางไว้
    nowSpy.mockReturnValue(1_000_000_000_000 + 31 * 24 * 60 * 60_000);
    fetchMock.mockResolvedValueOnce(new Response("gone", { status: 404 }));
    const after404 = await call("GET", `/foods/barcode/${CODE_EAN13}`);
    expect(after404.status).toBe(200);
    expect(after404.json).toMatchObject({ found: true, product: { name: "โยเกิร์ต", per100g: { kcal: 80 } } });
    const dbRow = (await db.select().from(barcodeProducts).where(eq(barcodeProducts.code, CODE_EAN13)))[0]!;
    expect(dbRow.found).toBe(true);
    expect(dbRow.kcal).toBe(80);
  });
});

describe("มื้ออาหารและบัญชีผู้ใช้กับบาร์โค้ด", () => {
  it("บันทึกมื้อใช้ค่าจากตาราง, คง serving ตอนโหลด/คัดลอก/กินบ่อย/export, และลบบัญชีลบ rate limit", async () => {
    const { signUp, db } = setup();
    const owner = await signUp("owner@example.com");
    const other = await signUp("other@example.com");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    // สินค้า 1: ครบข้อมูล + serving + package + liquid
    fetchMock.mockResolvedValueOnce(
      offFound({
        product_name_th: "ชาเขียวหวานน้อย",
        nutriments: { "energy-kcal_100g": 20, carbohydrates_100g: 5, sugars_100g: 4.5, proteins_100g: 0, fat_100g: 0 },
        nutrition_data_per: "100ml",
        serving_quantity: 250,
        serving_quantity_unit: "ml",
        product_quantity: 500,
        product_quantity_unit: "ml",
      }),
    );
    expect((await owner("GET", `/foods/barcode/${CODE_EAN13}`)).status).toBe(200);

    // สินค้า 2: พบแต่ไม่มี kcal
    fetchMock.mockResolvedValueOnce(
      offFound({
        product_name: "ซอสลึกลับ",
        nutriments: { carbohydrates_100g: 10 },
      }),
    );
    expect((await owner("GET", `/foods/barcode/${CODE_EAN8}`)).status).toBe(200);

    // สินค้า 3: ไม่พบ
    fetchMock.mockResolvedValueOnce(new Response("not found", { status: 404 }));
    expect((await owner("GET", `/foods/barcode/${CODE_EAN13_ALT}`)).status).toBe(200);

    // สินค้าที่ไม่มี kcal / ไม่พบ / ไม่มีในตาราง -> 400 food-not-found
    for (const badCode of [CODE_EAN8, CODE_EAN13_ALT, CODE_GTIN14]) {
      const bad = await owner("POST", "/meals", {
        name: "ทดสอบผิด",
        mealType: "lunch",
        date: today,
        imageId: null,
        ingredients: [
          {
            name: "สินค้า",
            amount: 100,
            refAmount: 1,
            unit: "serving",
            ref: { kcal: 500, carbG: null, sugarG: null, proteinG: null, fatG: null },
            source: "barcode",
            foodId: badCode,
          },
        ],
      });
      expect(bad.status).toBe(400);
      expect(bad.json.error.code).toBe("food-not-found");
    }

    // บันทึกมื้อโดยส่งค่าหลอก -> server ต้องใช้ค่าจาก barcode_products, refAmount 100, unit g, คง foodId
    const created = await owner("POST", "/meals", {
      name: "ดื่มชา",
      mealType: "snack",
      date: today,
      imageId: null,
      ingredients: [
        {
          name: "ชาเขียวหวานน้อย",
          amount: 250,
          refAmount: 1,
          unit: "serving",
          ref: { kcal: 9999, carbG: 999, sugarG: 999, proteinG: 999, fatG: 999 },
          source: "barcode",
          foodId: CODE_EAN13,
        },
      ],
    });
    expect(created.status).toBe(201);
    expect(created.json.ingredients[0]).toMatchObject({
      name: "ชาเขียวหวานน้อย",
      amount: 250,
      refAmount: 100,
      unit: "g",
      source: "barcode",
      foodId: CODE_EAN13,
      ref: { kcal: 20, carbG: 5, sugarG: 4.5, proteinG: 0, fatG: 0 },
      nutrients: { kcal: 50, carbG: 12.5, sugarG: 11.25, proteinG: 0, fatG: 0 },
      serving: { label: "หน่วยบริโภค", grams: 250 },
      packageG: 500,
      isLiquid: true,
    });

    // โหลดมื้อกลับ, แก้มื้อ, กินบ่อย, คัดลอกมื้อ, export ต้องคง serving ไว้ทั้งหมด
    const loaded = (await owner("GET", `/meals?date=${today}`)).json.meals;
    expect(loaded[0].ingredients[0].serving).toEqual({ label: "หน่วยบริโภค", grams: 250 });

    const edited = await owner("PUT", `/meals/${created.json.id}`, {
      name: "ดื่มชาทั้งขวด",
      mealType: "snack",
      date: today,
      imageId: null,
      ingredients: [
        {
          name: "ชาเขียวหวานน้อย",
          amount: 500,
          refAmount: 100,
          unit: "g",
          ref: { kcal: 1, carbG: 1, sugarG: 1, proteinG: 1, fatG: 1 },
          source: "barcode",
          foodId: CODE_EAN13,
        },
      ],
    });
    expect(edited.status).toBe(200);
    expect(edited.json.totals.kcal).toBe(100);
    expect(edited.json.ingredients[0].serving).toEqual({ label: "หน่วยบริโภค", grams: 250 });

    const frequent = (await owner("GET", "/meals/frequent")).json.frequent;
    expect(frequent[0].meal.ingredients[0].serving).toEqual({ label: "หน่วยบริโภค", grams: 250 });

    const yesterday = addDays(today, -1);
    const copied = await owner("POST", "/meals/copy", { fromDate: today, toDate: yesterday });
    expect(copied.status).toBe(201);
    expect(copied.json.meals[0].ingredients[0]).toMatchObject({
      foodId: CODE_EAN13,
      serving: { label: "หน่วยบริโภค", grams: 250 },
      nutrients: { kcal: 100 },
    });

    const exported = (await owner("GET", "/account/export")).json;
    expect(exported.meals[0].ingredients[0].serving).toEqual({ label: "หน่วยบริโภค", grams: 250 });

    // ลบบัญชีต้องลบ rate_limit_hits ของ barcode:<userId> และไม่ลบของคนอื่น
    const ownerId = exported.profile.id as string;
    const otherId = (await other("GET", "/auth/me")).json.id as string;
    fetchMock.mockResolvedValueOnce(offFound({ product_name: "ของคนอื่น", nutriments: { "energy-kcal_100g": 50 } }));
    expect((await other("GET", `/foods/barcode/${CODE_GTIN14}`)).status).toBe(200);

    expect((await db.select().from(rateLimitHits).where(eq(rateLimitHits.key, `barcode:${ownerId}`))).length).toBeGreaterThan(0);
    expect(await db.select().from(rateLimitHits).where(eq(rateLimitHits.key, `barcode:${otherId}`))).toHaveLength(1);

    expect((await owner("POST", "/account/delete", { currentPassword: "password123" })).status).toBe(200);
    expect(await db.select().from(rateLimitHits).where(eq(rateLimitHits.key, `barcode:${ownerId}`))).toHaveLength(0);
    expect(await db.select().from(rateLimitHits).where(eq(rateLimitHits.key, `barcode:${otherId}`))).toHaveLength(1);
  });
});
