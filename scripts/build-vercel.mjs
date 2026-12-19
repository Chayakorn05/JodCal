// build สำหรับ Vercel ด้วย Build Output API: หน้าเว็บเป็นไฟล์ static และ API เป็นฟังก์ชันเดียว
// รวมโค้ด server เป็นไฟล์เดียวด้วย esbuild เพราะโค้ดเรา import แบบไม่ใส่นามสกุลไฟล์ ซึ่ง Node รันตรง ๆ ไม่ได้
import { execSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { build } from "esbuild";

const run = (cmd) => execSync(cmd, { stdio: "inherit" });
if (process.env.VERCEL_ENV === "production") run("npx tsx scripts/setup-production.ts");
run("npx vite build");

const out = ".vercel/output";
rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}/functions/api.func`, { recursive: true });
cpSync("dist", `${out}/static`, { recursive: true });

await build({
  entryPoints: ["src/server/vercel.ts"],
  outfile: `${out}/functions/api.func/index.mjs`,
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  // แพ็กเกจ CommonJS บางตัวเรียก require ของโมดูลใน Node
  banner: { js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);' },
  logLevel: "warning",
});
writeFileSync(
  `${out}/functions/api.func/.vc-config.json`,
  JSON.stringify({
    runtime: "nodejs22.x",
    handler: "index.mjs",
    launcherType: "Nodejs",
    shouldAddHelpers: false,
    // สแกนรูปรอ AI ได้ถึง 45 วินาทีและถามซ้ำได้หนึ่งครั้ง
    maxDuration: 120,
    // สิงคโปร์ ใกล้ผู้ใช้ในไทยและอยู่ที่เดียวกับฐานข้อมูล
    regions: ["sin1"],
  }),
);

// หน้า static ไม่ผ่าน Hono จึงใส่ security headers ที่นี่ โดยอ่านจากแหล่งเดียวกัน
const headers = JSON.parse(readFileSync("src/server/security-headers.json", "utf8"));
writeFileSync(
  `${out}/config.json`,
  JSON.stringify({
    version: 3,
    routes: [
      { src: "/(.*)", headers: { ...headers, "Cache-Control": "no-cache" }, continue: true },
      { src: "/assets/(.*)", headers: { "Cache-Control": "public, max-age=31536000, immutable" }, continue: true },
      { src: "/api(?:/.*)?", dest: "/api" },
      { handle: "filesystem" },
      { src: "/(.*)", dest: "/index.html" },
    ],
  }),
);
console.log(`เขียน ${out} แล้ว`);
