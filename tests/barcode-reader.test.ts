import { describe, expect, it, vi } from "vitest";
import { combineReaders, type BarcodeSource, type ReadBarcode } from "../src/client/barcodeReader";

const CODE = "3017620422003";
const frame = {} as BarcodeSource;
const nothing: ReadBarcode = async () => null;

describe("ตัวอ่านบาร์โค้ดสำรอง", () => {
  it("ตัวอ่านของเครื่องใช้ได้: ไม่โหลดตัวสำรอง", async () => {
    const load = vi.fn(async () => nothing);
    expect(await combineReaders(async () => CODE, load, 0)(frame)).toBe(CODE);
    expect(load).not.toHaveBeenCalled();
  });

  it("ตัวอ่านของเครื่องไม่พบอะไรเลย: ให้โอกาสก่อน แล้วใช้ตัวสำรองที่โหลดครั้งเดียว", async () => {
    const backup = vi.fn<ReadBarcode>().mockResolvedValueOnce(null).mockResolvedValue(CODE);
    const load = vi.fn(async () => backup as ReadBarcode);
    const read = combineReaders(nothing, load, 2);
    expect([await read(frame), await read(frame)]).toEqual([null, null]);
    expect(load).not.toHaveBeenCalled();
    expect([await read(frame), await read(frame)]).toEqual([null, CODE]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("ตัวอ่านของเครื่องพัง: ใช้ตัวสำรองแทน", async () => {
    const broken: ReadBarcode = async () => {
      throw new Error("NotSupportedError");
    };
    expect(await combineReaders(broken, async () => async () => CODE, 0)(frame)).toBe(CODE);
  });

  it("โหลดตัวสำรองไม่ได้: ตัวอ่านของเครื่องยังใช้ต่อได้เมื่อพร้อม", async () => {
    const native = vi.fn<ReadBarcode>().mockResolvedValueOnce(null).mockResolvedValue(CODE);
    const read = combineReaders(native, () => Promise.reject(new Error("offline")), 0);
    expect(await read(frame)).toBeNull();
    expect(await read(frame)).toBe(CODE);
  });
});
