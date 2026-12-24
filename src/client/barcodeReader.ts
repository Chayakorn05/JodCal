import { normalizeBarcode } from "../shared/barcode";

export type BarcodeSource = HTMLVideoElement | HTMLImageElement;
/** คืนเลขบาร์โค้ดที่ผ่านการตรวจแล้ว หรือ null ถ้ายังไม่พบ */
export type ReadBarcode = (source: BarcodeSource) => Promise<string | null>;

interface BarcodeDetectorLike {
  detect(source: ImageBitmapSource): Promise<{ rawValue?: string }[]>;
}

interface BarcodeDetectorConstructor {
  new (options?: { formats?: string[] }): BarcodeDetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
}

const TARGET_FORMATS = ["ean_13", "ean_8", "upc_a"];
/** สแกนทุก 0.2 วินาที: ให้ตัวอ่านของเครื่องลองก่อนราว 1 วินาที */
const NATIVE_ONLY_READS = 5;

/** ตัวอ่านที่มากับเบราว์เซอร์ (Chrome บน Android) เร็วกว่าแต่ไม่ได้มีทุกเครื่อง */
async function loadNativeReader(): Promise<ReadBarcode | null> {
  const Detector = (window as unknown as { BarcodeDetector?: BarcodeDetectorConstructor }).BarcodeDetector;
  if (!Detector) return null;
  try {
    const supported = Detector.getSupportedFormats ? await Detector.getSupportedFormats() : [];
    if (!supported.includes("ean_13")) return null;
    const detector = new Detector({ formats: TARGET_FORMATS.filter((f) => supported.includes(f)) });
    return async (source) => {
      for (const hit of await detector.detect(source)) {
        const code = hit.rawValue ? normalizeBarcode(hit.rawValue) : null;
        if (code) return code;
      }
      return null;
    };
  } catch {
    return null;
  }
}

/** ตัวอ่านของแอปเอง โหลดแยกเฉพาะเมื่อใช้ และจำกัดเฉพาะบาร์โค้ดสินค้า */
async function loadBackupReader(): Promise<ReadBarcode> {
  const [{ BrowserMultiFormatOneDReader, BarcodeFormat }, { DecodeHintType }] = await Promise.all([
    import("@zxing/browser"),
    import("@zxing/library"),
  ]);
  const hints = new Map();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A]);
  const reader = new BrowserMultiFormatOneDReader(hints);
  return async (source) => {
    try {
      return normalizeBarcode(reader.decode(source).getText());
    } catch {
      return null; // ไม่พบบาร์โค้ดในภาพนี้
    }
  };
}

/**
 * Android เครื่องใหม่ต้องดาวน์โหลดตัวอ่านของเครื่องก่อน ระหว่างนั้น Chrome บอกว่ามีตัวอ่าน
 * แต่ตอบว่าไม่พบอะไรตลอดโดยไม่แจ้ง error จึงใช้ตัวอ่านของแอปช่วยเมื่อตัวแรกยังไม่พบ
 */
export function combineReaders(native: ReadBarcode, loadBackup: () => Promise<ReadBarcode>, nativeOnlyReads: number): ReadBarcode {
  let misses = 0;
  let backup: Promise<ReadBarcode | null> | null = null;
  return async (source) => {
    const code = await native(source).catch(() => null);
    if (code) return code;
    if (++misses <= nativeOnlyReads) return null;
    // โหลดไม่สำเร็จ (เช่นเน็ตหลุด) ก็ยังใช้ตัวอ่านของเครื่องต่อได้
    backup ??= loadBackup().catch(() => null);
    return (await backup)?.(source) ?? null;
  };
}

/** live = อ่านจากกล้องต่อเนื่อง ถ้าเป็นรูปเดียวให้ลองทั้งสองตัวทันที */
export async function createBarcodeReader({ live }: { live: boolean }): Promise<ReadBarcode> {
  const native = await loadNativeReader();
  return native ? combineReaders(native, loadBackupReader, live ? NATIVE_ONLY_READS : 0) : loadBackupReader();
}
