import { LIMITS } from "../shared/constants";

const toBlob = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("แปลงรูปไม่สำเร็จ"))), "image/jpeg", quality),
  );

/** ย่อรูปให้ด้านยาวไม่เกิน 768px และบีบ JPEG จนไม่เกินประมาณ 200KB คืนค่าเป็น base64 (ไม่มี prefix) */
export async function compressImage(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("เปิดไฟล์รูปนี้ไม่ได้");
  });
  const scale = Math.min(1, LIMITS.imageMaxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();

  let blob = await toBlob(canvas, 0.85);
  for (let q = 0.75; blob.size > LIMITS.imageTargetBytes && q >= 0.35; q -= 0.1) blob = await toBlob(canvas, q);
  if (blob.size > LIMITS.imageMaxBytes) throw new Error("รูปใหญ่เกินไป ลองรูปอื่น");

  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
