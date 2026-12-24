import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HttpError, isPgBadText, securityHeaders, type AppEnv, type Deps } from "./http";
import { registerActivityRoutes } from "./routes/activity";
import { registerAiRoutes } from "./routes/ai";
import { registerAuthRoutes } from "./routes/auth";
import { registerBarcodeRoutes } from "./routes/barcode";
import { registerCronRoutes } from "./routes/cron";
import { registerMealRoutes } from "./routes/meals";
import { registerProfileRoutes } from "./routes/profile";
import { registerPushRoutes } from "./routes/push";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function createApi(deps: Deps): Hono<AppEnv> {
  const api = new Hono<AppEnv>();

  api.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: { code: err.code, message: err.message } }, err.status);
    if (isPgBadText(err)) return c.json({ error: { code: "invalid", message: "ข้อความมีอักขระที่ใช้ไม่ได้" } }, 400);
    console.error(err);
    return c.json({ error: { code: "internal", message: "เกิดข้อผิดพลาดในระบบ" } }, 500);
  });
  api.notFound((c) => c.json({ error: { code: "not-found", message: "ไม่พบข้อมูล" } }, 404));

  api.use("*", securityHeaders);
  registerCronRoutes(api, deps);

  // กัน CSRF: คำขอที่แก้ข้อมูลต้องมี Origin ตรงกับเว็บและเป็น JSON
  api.use("*", async (c, next) => {
    if (!SAFE_METHODS.has(c.req.method)) {
      const origin = c.req.header("origin");
      let sameOrigin = false;
      try {
        sameOrigin = deps.config.appOrigin
          ? origin === deps.config.appOrigin
          : origin != null && new URL(origin).host === c.req.header("host");
      } catch {
        // Origin ผิดรูปแบบ ถือว่าไม่ผ่าน
      }
      if (!sameOrigin) throw new HttpError(403, "bad-origin", "คำขอมาจากแหล่งที่ไม่อนุญาต");
      if (!(c.req.header("content-type") ?? "").startsWith("application/json"))
        throw new HttpError(415, "json-only", "รองรับเฉพาะ JSON");
    }
    await next();
  });
  api.use("*", bodyLimit({ maxSize: 600 * 1024 }));

  api.get("/health", (c) => c.json({ ok: true }));

  const requireAuth = registerAuthRoutes(api, deps);
  api.use("*", requireAuth);
  registerProfileRoutes(api, deps);
  registerMealRoutes(api, deps);
  registerBarcodeRoutes(api, deps);
  registerAiRoutes(api, deps);
  registerActivityRoutes(api, deps);
  registerPushRoutes(api, deps);

  return api;
}
