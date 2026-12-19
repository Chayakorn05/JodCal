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
