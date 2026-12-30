// Scoped Service Worker (/SmartDownloads/) for notifications & periodic reconcile
self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (client.url.includes('/web/') && 'focus' in client) {
          client.postMessage({ type: 'JFSD_OPEN_DRAWER' });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow('/web/index.html');
      }
      return undefined;
    })
  );
});

self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'jfsd-reconcile') {
    event.waitUntil(
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
        for (const client of clients) {
          client.postMessage({ type: 'JFSD_RECONCILE' });
        }
      })
    );
  }
});
