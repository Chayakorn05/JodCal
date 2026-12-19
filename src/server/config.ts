export interface AiConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
}

export interface Config {
  port: number;
  dataDir: string;
  /** ถ้าตั้งไว้ คำขอที่แก้ข้อมูลต้องมี Origin ตรงค่านี้ ถ้าไม่ตั้งจะเทียบกับ Host */
  appOrigin: string | null;
  production: boolean;
  secureCookies: boolean;
  /** อยู่หลัง reverse proxy หนึ่งชั้น: อ่าน IP ผู้ใช้จาก X-Forwarded-For แทน IP ของ proxy */
  trustProxy: boolean;
  timeZone: string;
  /** รหัสเชิญสำหรับสมัคร null = ใครก็สมัครได้ */
  signupCode: string | null;
  sessionTtlMs: number;
  loginLimit: { max: number; windowMs: number };
  aiBurstLimit: { max: number; windowMs: number };
  aiDailyLimit: number;
  barcodeLimit: { max: number; windowMs: number };
  offUserAgent: string;
  pushTestLimit: { max: number; windowMs: number };
  vapidPublicKey: string | null;
  vapidPrivateKey: string | null;
  vapidSubject: string | null;
  /** null = ไม่ได้ตั้งค่า AI ฟีเจอร์นี้ปิดเอง ส่วนอื่นใช้ได้ตามปกติ */
  ai: AiConfig | null;
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === "production";
  const ai =
    env.AI_BASE_URL && env.AI_API_KEY && env.AI_MODEL
      ? {
          baseUrl: env.AI_BASE_URL.replace(/\/+$/, ""),
          apiKey: env.AI_API_KEY,
          model: env.AI_MODEL,
          timeoutMs: clamp(Number(env.AI_TIMEOUT_MS) || 45_000, 1_000, 60_000),
        }
      : null;
  const signupCode = env.SIGNUP_CODE?.trim() || null;
  // รหัสสั้นเดาได้ง่าย ให้หยุดตั้งแต่เริ่มดีกว่าเข้าใจผิดว่าปลอดภัย
  if (signupCode && signupCode.length < 8) throw new Error("SIGNUP_CODE ต้องยาวอย่างน้อย 8 ตัว");
  return {
    port: Number(env.API_PORT) || 3001,
    dataDir: env.DATA_DIR || "./data",
    appOrigin: env.APP_ORIGIN ? env.APP_ORIGIN.replace(/\/+$/, "") : null,
    production,
    secureCookies: production,
    trustProxy: env.TRUST_PROXY === "1" || env.TRUST_PROXY === "true",
    timeZone: env.APP_TIMEZONE || "Asia/Bangkok",
    signupCode,
    sessionTtlMs: 30 * 24 * 60 * 60_000,
    loginLimit: { max: 20, windowMs: 15 * 60_000 },
    aiBurstLimit: { max: 10, windowMs: 15 * 60_000 },
    aiDailyLimit: 50,
    barcodeLimit: { max: 30, windowMs: 10 * 60_000 },
    offUserAgent: env.OFF_USER_AGENT?.trim() || "NutritionTracker/1.0",
    pushTestLimit: { max: 5, windowMs: 10 * 60_000 },
    vapidPublicKey: env.VAPID_PUBLIC_KEY?.trim() || null,
    vapidPrivateKey: env.VAPID_PRIVATE_KEY?.trim() || null,
    vapidSubject: env.VAPID_SUBJECT?.trim() || null,
    ai,
  };
}
