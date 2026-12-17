// Service worker: البرنامج يفتح من غير نت. البيانات نفسها بتتزامن من Firestore (مش من هنا).
// غيّر رقم الإصدار مع كل تعديل في الملفات عشان الأجهزة تاخد النسخة الجديدة.
const VERSION = 'qomash-v5.11.0';
const SHELL = [
    './',
    'index.html',
    'styles.css',
    'app.js',
    'firebase.js',
    'manifest.webmanifest',
    'icons/apple-touch-icon.png',
    'icons/icon-192.png',
    'icons/icon-512.png',
    'icons/maskable-512.png',
    'lib/backup.js',
    'lib/db.js',
    'lib/docimage.js',
    'lib/credit.js',
    'lib/accounts.js',
    'lib/quick.js',
    'lib/adjustui.js',
    'lib/designs.js',
    'lib/lists.js',
    'lib/policyui.js',
    'pages/late.js',
    'pages/accounts.js',
    'pages/account.js',
    'pages/quick.js',
    'pages/quick-person.js',
    'pages/design.js',
    'pages/design-new.js',
    'pages/closing.js',
    'lib/docspecs.js',
    'lib/wa.js',
    'pages/receipt.js',
    'pages/reminders.js',
    'lib/excel.js',
    'lib/importer.js',
    'lib/ledger.js',
    'lib/perms.js',
    'lib/reports.js',
    'lib/store.js',
    'lib/tops.js',
    'lib/topsui.js',
    'lib/ui.js',
    'lib/units.js',
    'pages/aging.js',
    'pages/audit.js',
    'pages/cash.js',
    'pages/customer-edit.js',
    'pages/customer.js',
    'pages/customers.js',
    'pages/dashboard.js',
    'pages/expenses.js',
    'pages/import.js',
    'pages/item-edit.js',
    'pages/items.js',
    'pages/login.js',
    'pages/more.js',
    'pages/print.js',
    'pages/purchase-edit.js',
    'pages/purchase-view.js',
    'pages/purchases.js',
    'pages/reports.js',
    'pages/restore.js',
    'pages/return-new.js',
    'pages/returns.js',
    'pages/sale-edit.js',
    'pages/sale-view.js',
    'pages/sales.js',
    'pages/settings.js',
    'pages/setup.js',
    'pages/statement.js',
    'pages/stock.js',
    'pages/tops.js',
    'pages/supplier.js',
    'pages/suppliers.js',
    'pages/users.js',
];
// مكتبات من برّه: Firebase بنخزّنها وقت التثبيت، والخطوط وSheetJS أول ما تتطلب
const CDN_PRECACHE = [
    'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js',
    'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js',
    'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js',
];
const CDN_HOSTS = ['www.gstatic.com', 'fonts.googleapis.com', 'fonts.gstatic.com', 'cdn.sheetjs.com'];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(VERSION);
    await c.addAll(SHELL);
    await Promise.all(CDN_PRECACHE.map((u) => c.add(new Request(u, { mode: 'cors' })).catch(() => {})));
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSION) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (e) => { if (e.data === 'skipWaiting') self.skipWaiting(); });

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // ملفات البرنامج: من الكاش الأول (سريع)، والتحديث بييجي بإصدار جديد من الملف ده
  if (url.origin === location.origin) {
    if (req.mode === 'navigate') {
      e.respondWith(caches.match('./', { ignoreSearch: true }).then((r) => r || fetch(req)));
      return;
    }
    e.respondWith(caches.match(req, { ignoreSearch: true }).then((r) => r || fetch(req)));
    return;
  }
  // المكتبات والخطوط: من الكاش، ولو مش موجودة نجيبها ونخزّنها
  if (CDN_HOSTS.includes(url.hostname)) {
    e.respondWith(caches.match(req).then((r) => r || fetch(req).then((res) => {
      if (res.ok || res.type === 'opaque') { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
      return res;
    })));
  }
  // أي حاجة تانية (Firestore وتسجيل الدخول): من النت على طول
});
