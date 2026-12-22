import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { normalizeBarcode } from "../shared/barcode";
import type { BarcodeLookupResult, BarcodeProductDto, DraftIngredient } from "../shared/schemas";
import { api, errorText } from "./api";
import { Icon, Notice } from "./ui";

interface DetectedBarcode {
  rawValue?: string;
}

interface BarcodeDetectorLike {
  detect(source: ImageBitmapSource): Promise<DetectedBarcode[]>;
}

interface BarcodeDetectorConstructor {
  new (options?: { formats?: string[] }): BarcodeDetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
}

interface ZxingReaderLike {
  decode(element: HTMLVideoElement | HTMLImageElement): { getText(): string };
}

type DecoderEngine =
  | { kind: "native"; detector: BarcodeDetectorLike }
  | { kind: "zxing"; reader: ZxingReaderLike };

const TARGET_FORMATS = ["ean_13", "ean_8", "upc_a"] as const;

async function createDecoderEngine(): Promise<DecoderEngine> {
  const Detector = (window as unknown as { BarcodeDetector?: BarcodeDetectorConstructor }).BarcodeDetector;
  if (Detector) {
    try {
      const supported = Detector.getSupportedFormats ? await Detector.getSupportedFormats() : [];
      if (supported.includes("ean_13")) {
        const formats = TARGET_FORMATS.filter((f) => supported.includes(f));
        return { kind: "native", detector: new Detector({ formats }) };
      }
    } catch {
      // Fallback ไปใช้ @zxing/browser ด้านล่าง
    }
  }

  // โหลด @zxing/browser และ @zxing/library แบบ dynamic import เพื่อแยก chunk และจำกัดเฉพาะ 1D EAN/UPC
  const [{ BrowserMultiFormatOneDReader, BarcodeFormat }, { DecodeHintType }] = await Promise.all([
    import("@zxing/browser"),
    import("@zxing/library"),
  ]);
  const hints = new Map();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A]);
  return { kind: "zxing", reader: new BrowserMultiFormatOneDReader(hints) };
}

function cameraErrorMessage(err: unknown): string {
  if (!window.isSecureContext) {
    return "ใช้กล้องได้เฉพาะบน HTTPS หรือ localhost เท่านั้น กรุณาพิมพ์เลขบาร์โค้ดหรือเลือกรูปด้านล่าง";
  }
  const name = err instanceof Error ? err.name : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "ไม่ได้รับอนุญาตให้ใช้กล้อง กรุณาอนุญาตสิทธิ์กล้องในเบราว์เซอร์ หรือพิมพ์เลข/เลือกรูปแทน";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "ไม่พบกล้องในอุปกรณ์นี้ กรุณาพิมพ์เลขบาร์โค้ดหรือเลือกรูปแทน";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "ไม่สามารถเปิดกล้องได้ (อาจมีแอปอื่นใช้งานอยู่) กรุณาพิมพ์เลขบาร์โค้ดหรือเลือกรูปแทน";
  }
  return "เปิดกล้องไม่สำเร็จ กรุณาพิมพ์เลขบาร์โค้ดหรือเลือกรูปแทน";
}

function toDraftFromProduct(product: BarcodeProductDto): { item: DraftIngredient; info?: string } {
  const name = product.name ?? product.brand ?? `สินค้า ${product.code}`;
  const amount = product.servingG ?? product.packageG ?? 100;
  if (product.per100g.kcal != null) {
    return {
      item: {
        name,
        amount,
        refAmount: 100,
        unit: "g",
        ref: product.per100g,
        source: "barcode",
        foodId: product.code,
        serving: product.servingG != null ? { label: "หน่วยบริโภค", grams: product.servingG } : null,
        packageG: product.packageG,
        isLiquid: product.isLiquid,
      },
    };
  }
  const unitHint = product.isLiquid ? "ml (คิด 1 ml = 1 g)" : "g";
  return {
    item: {
      name,
      amount,
      refAmount: 100,
      unit: "g",
      ref: product.per100g,
      source: "manual",
      foodId: null,
      serving: null,
    },
    info: `พบข้อมูลสินค้าจาก Open Food Facts แต่ไม่มีค่าพลังงาน (kcal) กรุณากรอก kcal ต่อ 100 ${unitHint} จากฉลาก`,
  };
}

interface BarcodeScannerProps {
  open: boolean;
  onClose: () => void;
  onResult: (item: DraftIngredient, info?: string) => void;
}

export function BarcodeScanner({ open, onClose, onResult }: BarcodeScannerProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const busyRef = useRef(false);
  // เพิ่มทุกครั้งที่เปิดหรือปิดหน้าต่าง ผลค้นหาของรอบเก่าที่ตอบช้าจะถูกทิ้ง
  const sessionRef = useRef(0);

  const [cameraActive, setCameraActive] = useState(true);
  const [scanAttempt, setScanAttempt] = useState(0);
  const [cameraStatus, setCameraStatus] = useState<"starting" | "ready" | "error">("starting");
  const [cameraError, setCameraError] = useState("");
  const [manualCode, setManualCode] = useState("");
  const [lookingUp, setLookingUp] = useState(false);
  const [decodingImage, setDecodingImage] = useState(false);
  const [lookupError, setLookupError] = useState("");
  const [notFoundCode, setNotFoundCode] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    sessionRef.current++;
    if (open) {
      busyRef.current = false;
      setCameraActive(true);
      setCameraStatus("starting");
      setCameraError("");
      setManualCode("");
      setLookingUp(false);
      setDecodingImage(false);
      setLookupError("");
      setNotFoundCode(null);
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  const lookupCode = async (normalized: string) => {
    if (busyRef.current) return;
    busyRef.current = true;
    const session = sessionRef.current;
    setCameraActive(false);
    setLookingUp(true);
    setLookupError("");
    setNotFoundCode(null);
    try {
      const res = await api<BarcodeLookupResult>("GET", `/foods/barcode/${normalized}`);
      if (session !== sessionRef.current) return;
      if (!res.found) {
        setNotFoundCode(res.code);
        return;
      }
      const { item, info } = toDraftFromProduct(res.product);
      onResult(item, info);
    } catch (e) {
      if (session === sessionRef.current) setLookupError(errorText(e));
    } finally {
      if (session === sessionRef.current) {
        busyRef.current = false;
        setLookingUp(false);
      }
    }
  };

  // จัดการกล้องและ loop ถอดรหัส: stop tracks ทุกกรณีที่ปิด, สแกนเจอ, unmount, error, StrictMode หรือ getUserMedia ตอบช้า
  useEffect(() => {
    if (!open || !cameraActive) return;
    let cancelled = false;
    let stream: MediaStream | null = null;
    let timerId: number | null = null;

    const stopTracks = (s: MediaStream | null) => {
      if (!s) return;
      for (const track of s.getTracks()) {
        try {
          track.stop();
        } catch {
          // ข้ามถ้า track หยุดไปแล้ว
        }
      }
    };

    const cleanup = () => {
      cancelled = true;
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
      stopTracks(stream);
      stream = null;
      if (videoRef.current) videoRef.current.srcObject = null;
    };

    const start = async () => {
      setCameraStatus("starting");
      setCameraError("");

      if (!window.isSecureContext) {
        setCameraStatus("error");
        setCameraError("ใช้กล้องได้เฉพาะบน HTTPS หรือ localhost เท่านั้น กรุณาพิมพ์เลขบาร์โค้ดหรือเลือกรูปด้านล่าง");
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraStatus("error");
        setCameraError("เบราว์เซอร์นี้ไม่รองรับการใช้กล้อง กรุณาพิมพ์เลขบาร์โค้ดหรือเลือกรูปด้านล่าง");
        return;
      }

      try {
        // เก็บ stream ทันทีที่ได้ เพื่อให้ปิดกล้องได้แม้โหลดตัวอ่านบาร์โค้ดไม่สำเร็จ
        const camera = navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } }).then((s) => {
          if (cancelled) stopTracks(s);
          else stream = s;
          return s;
        });
        const [acquiredStream, engine] = await Promise.all([camera, createDecoderEngine()]);
        if (cancelled) return;

        const video = videoRef.current;
        if (!video) {
          cleanup();
          return;
        }
        video.srcObject = acquiredStream;
        await video.play().catch(() => {});
        if (cancelled) {
          cleanup();
          return;
        }
        setCameraStatus("ready");

        const scanFrame = async () => {
          if (cancelled) return;
          if (!busyRef.current && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
            try {
              let raw: string | null = null;
              if (engine.kind === "native") {
                const hits = await engine.detector.detect(video);
                for (const h of hits) {
                  if (h.rawValue && normalizeBarcode(h.rawValue)) {
                    raw = h.rawValue;
                    break;
                  }
                }
              } else {
                try {
                  raw = engine.reader.decode(video).getText();
                } catch {
                  // ยังไม่พบบาร์โค้ดในเฟรมนี้
                }
              }
              if (cancelled) return;
              const code = raw ? normalizeBarcode(raw) : null;
              if (code) {
                cleanup();
                void lookupCode(code);
                return;
              }
            } catch {
              // ข้ามเฟรมที่อ่านไม่สำเร็จแล้วลองเฟรมถัดไป
            }
          }
          if (!cancelled) timerId = window.setTimeout(scanFrame, 200);
        };

        timerId = window.setTimeout(scanFrame, 200);
      } catch (err) {
        if (cancelled) return;
        cleanup();
        setCameraStatus("error");
        setCameraError(cameraErrorMessage(err));
      }
    };

    void start();
    return cleanup;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, cameraActive, scanAttempt]);

  const retryCamera = () => {
    setLookupError("");
    setNotFoundCode(null);
    setCameraActive(true);
    setScanAttempt((n) => n + 1);
  };

  const submitManual = (e: FormEvent) => {
    e.preventDefault();
    const code = normalizeBarcode(manualCode);
    if (!code) {
      setLookupError("รหัสบาร์โค้ดไม่ถูกต้อง (รองรับ EAN-8, UPC-A 12, EAN-13, GTIN-14)");
      return;
    }
    void lookupCode(code);
  };

  const pickImage = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    const session = sessionRef.current;
    setCameraActive(false);
    setDecodingImage(true);
    setLookupError("");
    setNotFoundCode(null);
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("ไม่สามารถโหลดรูปนี้ได้"));
        img.src = url;
      });
      if (img.decode) await img.decode().catch(() => {});

      const engine = await createDecoderEngine();
      let raw: string | null = null;
      if (engine.kind === "native") {
        const hits = await engine.detector.detect(img);
        for (const h of hits) {
          if (h.rawValue && normalizeBarcode(h.rawValue)) {
            raw = h.rawValue;
            break;
          }
        }
      } else {
        try {
          raw = engine.reader.decode(img).getText();
        } catch {
          raw = null;
        }
      }

      if (session !== sessionRef.current) return;
      const code = raw ? normalizeBarcode(raw) : null;
      if (!code) {
        setLookupError("ไม่พบบาร์โค้ดในรูปนี้ ลองรูปที่ชัดขึ้นหรือพิมพ์เลขบาร์โค้ดแทน");
        return;
      }
      setManualCode(code);
      await lookupCode(code);
    } catch (err) {
      if (session === sessionRef.current) setLookupError(errorText(err));
    } finally {
      URL.revokeObjectURL(url);
      if (session === sessionRef.current) setDecodingImage(false);
    }
  };

  const enterManualFromLabel = () => {
    onResult(
      {
        name: "",
        amount: 100,
        refAmount: 100,
        unit: "g",
        ref: { kcal: null, carbG: null, sugarG: null, proteinG: null, fatG: null },
        source: "manual",
        foodId: null,
        serving: null,
      },
      "ไม่พบข้อมูลจากบาร์โค้ด กรอกค่าต่อ 100 g จากฉลากแล้วสามารถกด \"บันทึกเป็นอาหารของฉัน\" เพื่อใช้ซ้ำได้",
    );
  };

  const close = () => {
    setCameraActive(false);
    dialogRef.current?.close();
    onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      className="sheet barcode-dialog"
      aria-label="สแกนบาร์โค้ดสินค้า"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => e.target === dialogRef.current && close()}
    >
      <div className="sheet-body">
        <div className="row-between">
          <h2>สแกนบาร์โค้ดสินค้า</h2>
          <button type="button" className="icon" aria-label="ปิดหน้าต่างสแกนบาร์โค้ด" onClick={close}>
            <Icon name="close" />
          </button>
        </div>

        {cameraActive && cameraStatus !== "error" && (
          <div className="barcode-viewport">
            <video ref={videoRef} playsInline muted autoPlay />
            <div className="barcode-frame" aria-hidden="true">
              <span className="bf-tl" />
              <span className="bf-tr" />
              <span className="bf-bl" />
              <span className="bf-br" />
            </div>
            {cameraStatus === "starting" && <p className="barcode-overlay">กำลังเปิดกล้อง…</p>}
          </div>
        )}

        <Notice>{cameraError}</Notice>
        {lookingUp && <Notice kind="info">กำลังค้นหาข้อมูลสินค้า…</Notice>}
        {decodingImage && <Notice kind="info">กำลังอ่านบาร์โค้ดจากรูป…</Notice>}
        <Notice>{lookupError}</Notice>

        {notFoundCode && (
          <div className="barcode-notfound">
            <Notice kind="info">ไม่พบสินค้าบาร์โค้ด {notFoundCode} ในฐานข้อมูล</Notice>
            <p className="hint">แนะนำ: กรอกค่าจากฉลาก แล้วกด "บันทึกเป็นอาหารของฉัน" เพื่อใช้ซ้ำครั้งหน้าได้</p>
            <div className="actions">
              <button type="button" className="primary small" onClick={enterManualFromLabel}>
                กรอกเองจากฉลาก
              </button>
              <button type="button" className="button small" onClick={retryCamera}>
                สแกนใหม่
              </button>
            </div>
          </div>
        )}

        {!cameraActive && !lookingUp && !decodingImage && !notFoundCode && (
          <button type="button" className="button small" onClick={retryCamera}>
            เปิดกล้องสแกนอีกครั้ง
          </button>
        )}

        <form className="quick" onSubmit={submitManual}>
          <input
            className="grow"
            inputMode="numeric"
            aria-label="เลขบาร์โค้ด"
            placeholder="พิมพ์เลขบาร์โค้ด เช่น 885..."
            maxLength={20}
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value)}
          />
          <button type="submit" className="primary" disabled={lookingUp || decodingImage}>
            ค้นหา
          </button>
        </form>

        <label className={`button${lookingUp || decodingImage ? " disabled" : ""}`}>
          เลือกรูปบาร์โค้ด
          <input type="file" accept="image/*" className="visually-hidden" disabled={lookingUp || decodingImage} onChange={pickImage} />
        </label>

        <p className="hint">
          ข้อมูลจาก{" "}
          <a href="https://world.openfoodfacts.org" target="_blank" rel="noopener noreferrer">
            Open Food Facts
          </a>{" "}
          (สัญญาอนุญาต ODbL) · กรุณาเทียบกับฉลากโภชนาการบนบรรจุภัณฑ์เสมอ
        </p>
      </div>
    </dialog>
  );
}
