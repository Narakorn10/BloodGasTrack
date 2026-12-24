// Service worker สำหรับแจ้งเตือนอย่างเดียว · ตั้งใจไม่มี fetch handler (ไม่ทำออฟไลน์ ไม่แคชข้อมูล)
self.addEventListener("push", (event) => {
  const data = event.data ? event.data.json() : {};
  event.waitUntil(
    self.registration.showNotification(data.title || "BloodGasTrack", {
      body: data.body || "",
      icon: "/icons/icon-192.png",
      data: { url: data.url || "/dashboard" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow(event.notification.data.url));
});
