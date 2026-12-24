import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/** ใส่รายชื่อไฟล์ของเวอร์ชันนี้ลงใน sw.js เพื่อให้เปิดแอปได้ตอนไม่มีเน็ต */
function offlineFiles(): Plugin {
  let build: { version: string; entry: string; files: string[] } | null = null;
  return {
    name: "jodcal-offline-files",
    apply: "build",
    generateBundle(_options, bundle) {
      const outputs = Object.values(bundle);
      const entry = outputs.find((o) => o.type === "chunk" && o.isEntry);
      if (!entry) throw new Error("ไม่พบไฟล์หลักของหน้าเว็บ");
      const files = outputs
        // ตัวอ่านบาร์โค้ดใหญ่ และต้องใช้เน็ตหาข้อมูลสินค้าอยู่แล้ว จึงเก็บเมื่อเปิดใช้ครั้งแรกแทน
        .filter((o) => !(o.type === "chunk" && o.moduleIds.length > 0 && o.moduleIds.every((id) => id.includes("node_modules")) && o.isDynamicEntry))
        .map((o) => `/${o.fileName}`)
        .filter((f) => f.startsWith("/assets/") && !/-(vietnamese|latin-ext)-/.test(f))
        .sort();
      const hash = createHash("sha256").update(readFileSync("public/sw.js"));
      for (const f of files) hash.update(f);
      build = { version: hash.digest("hex").slice(0, 12), entry: `/${entry.fileName}`, files };
    },
    closeBundle() {
      if (!build) return;
      const sw = readFileSync("public/sw.js", "utf8");
      if (!sw.includes("const BUILD = null;")) throw new Error("ไม่พบตำแหน่งใส่รายชื่อไฟล์ใน public/sw.js");
      writeFileSync("dist/sw.js", sw.replace("const BUILD = null;", () => `const BUILD = ${JSON.stringify(build)};`));
    },
  };
}

export default defineConfig({
  plugins: [react(), offlineFiles()],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: `http://127.0.0.1:${process.env.API_PORT || 3001}`,
        // ส่ง Host เดิมของเบราว์เซอร์ต่อไป เพื่อให้ตัวกัน CSRF ฝั่ง API เทียบกับ Origin ได้
        configure: (proxy) => {
          proxy.on("proxyReq", (proxyReq, req) => {
            if (req.headers.host) proxyReq.setHeader("host", req.headers.host);
          });
        },
      },
    },
  },
});
