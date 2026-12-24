// ตอน build บรรทัดนี้ถูกแทนด้วยรายชื่อไฟล์ของเวอร์ชันนั้น (ดู vite.config.ts) ใน dev เป็น null และไม่เก็บไฟล์อะไร
const BUILD = null;

const CACHE_PREFIX = "jodcal-app-";
const CACHE = CACHE_PREFIX + (BUILD ? BUILD.version : "dev");
const PAGE_TIMEOUT_MS = 4000;

self.addEventListener("install", (event) => {
  if (!BUILD) return;
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(["/", ...BUILD.files].map((url) => new Request(url, { cache: "reload" })))),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((n) => n.startsWith(CACHE_PREFIX) && n !== CACHE).map((n) => caches.delete(n)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "skip-waiting") self.skipWaiting();
  // หน้าเว็บถามว่าเวอร์ชันนี้ใช้ไฟล์หลักชื่ออะไร เพื่อเทียบกับที่ตัวเองรันอยู่
  if (event.data === "entry" && event.ports[0]) event.ports[0].postMessage(BUILD && BUILD.entry);
});

/** หน้าเว็บ: ใช้ของใหม่จากเน็ตก่อนเสมอ จะได้ไม่ค้างเวอร์ชันเก่า ใช้ที่เก็บไว้เมื่อไม่มีเน็ตหรือเน็ตช้ามาก */
async function openPage(request) {
  const saved = async () => (await caches.open(CACHE)).match("/");
  const online = fetch(request);
  const slow = new Promise((resolve) => setTimeout(resolve, PAGE_TIMEOUT_MS));
  try {
    const res = await Promise.race([online, slow]);
    if (res && res.status < 500) return res;
  } catch {
    // ไม่มีเน็ต
  }
  return (await saved()) || online;
}

/** ไฟล์ใน assets มี hash ในชื่อ เนื้อหาไม่มีวันเปลี่ยน จึงใช้ที่เก็บไว้ก่อนได้ */
async function openAsset(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  // ไฟล์ที่ไม่มีแล้วจะได้หน้า index.html กลับมา ห้ามเก็บ
  if (res.ok && !(res.headers.get("content-type") || "").includes("text/html")) await cache.put(request, res.clone());
  return res;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (!BUILD || request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api")) return;
  if (request.mode === "navigate") event.respondWith(openPage(request));
  else if (url.pathname.startsWith("/assets/")) event.respondWith(openAsset(request));
});

self.addEventListener("push", (event) => {
  let data = {};
  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === "object") data = parsed;
    } catch {
      try {
        const text = event.data.text();
        if (text) data = { body: text };
      } catch {
        // ใช้ข้อความสำรองด้านล่าง
      }
    }
  }

  const title = typeof data.title === "string" && data.title ? data.title : "JodCal";
  const body = typeof data.body === "string" && data.body ? data.body : "ได้เวลาบันทึกมื้ออาหารแล้ว";
  const rawUrl = typeof data.url === "string" && data.url ? data.url : "/#/log";
  const tag = typeof data.tag === "string" && data.tag ? data.tag : "meal-reminder";

  let safeUrl = "/#/log";
  try {
    const parsed = new URL(rawUrl, self.location.origin);
    if (parsed.origin === self.location.origin) {
      safeUrl = parsed.pathname + parsed.search + parsed.hash;
    }
  } catch {
    // ใช้ URL เริ่มต้น
  }

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: "/icon-192.png",
      tag,
      data: { url: safeUrl },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  let target = new URL("/#/log", self.location.origin);
  try {
    const raw = event.notification.data && event.notification.data.url;
    if (typeof raw === "string" && raw) {
      const parsed = new URL(raw, self.location.origin);
      if (parsed.origin === self.location.origin) {
        target = parsed;
      }
    }
  } catch {
    // ใช้ URL เริ่มต้น
  }

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (clients) => {
      for (const client of clients) {
        try {
          if (new URL(client.url).origin !== self.location.origin) continue;
        } catch {
          continue;
        }
        if ("focus" in client) await client.focus();
        if ("navigate" in client) await client.navigate(target.href).catch(() => {});
        return;
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(target.href);
      }
    }),
  );
});
