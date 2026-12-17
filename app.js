import { initFirebase, auth, onAuthStateChanged, signOut } from './firebase.js';
import { esc, toast, arabicError } from './lib/ui.js';
import { bootstrap, startSync } from './lib/db.js';
import { can, me, ROLES } from './lib/perms.js';

// الوضع الليلي
const theme = localStorage.getItem('qomash.theme');
if (theme) document.documentElement.dataset.theme = theme;

// [المسار, الصفحة, التبويب, الصلاحية]
const routes = [
  [/^#\/dashboard$/, () => import('./pages/dashboard.js'), 'home', 'dashboard'],
  [/^#\/sales$/, () => import('./pages/sales.js'), 'sales', 'sales.view'],
  [/^#\/sale\/new(?:\?.*)?$/, () => import('./pages/sale-edit.js'), 'new', 'sales.create'],
  [/^#\/sale\/([\w-]+)\/edit$/, () => import('./pages/sale-edit.js'), 'new', 'sales.create'],
  [/^#\/sale\/([\w-]+)$/, () => import('./pages/sale-view.js'), 'sales', 'sales.view'],
  [/^#\/print\/sale\/([\w-]+)$/, () => import('./pages/print.js'), null, 'sales.view'],
  [/^#\/items$/, () => import('./pages/items.js'), 'items', 'items.view'],
  [/^#\/design\/new(\?.*)?$/, () => import('./pages/design-new.js'), 'items', 'items.edit'],
  [/^#\/design(\?.*)?$/, () => import('./pages/design.js'), 'items', 'items.view'],
  [/^#\/item\/(new|[\w-]+)$/, () => import('./pages/item-edit.js'), 'items', 'items.view'],
  [/^#\/stock$/, () => import('./pages/stock.js'), 'more', 'stock.move'],
  [/^#\/tops(\?.*)?$/, () => import('./pages/tops.js'), 'more', 'items.view'],
  [/^#\/customers$/, () => import('./pages/customers.js'), 'customers', 'customers.view'],
  [/^#\/customer\/new$/, () => import('./pages/customer-edit.js'), 'customers', 'customers.add'],
  [/^#\/customer\/([\w-]+)\/edit$/, () => import('./pages/customer-edit.js'), 'customers', 'customers.edit'],
  [/^#\/customer\/([\w-]+)$/, () => import('./pages/customer.js'), 'customers', 'customers.view'],
  [/^#\/receipt\/([\w-]+)$/, () => import('./pages/receipt.js'), 'customers', 'customers.view'],
  [/^#\/late$/, () => import('./pages/late.js'), 'more', 'late'],
  [/^#\/reminders$/, () => import('./pages/reminders.js'), 'more', 'reminders'],
  [/^#\/statement\/(supplier)\/([\w-]+)$/, () => import('./pages/statement.js'), 'more', 'suppliers'],
  [/^#\/statement\/([\w-]+)$/, () => import('./pages/statement.js'), 'customers', 'customers.view'],
  [/^#\/aging$/, () => import('./pages/aging.js'), 'customers', 'aging'],
  [/^#\/more$/, () => import('./pages/more.js'), 'more', 'dashboard'],
  [/^#\/reports$/, () => import('./pages/reports.js'), 'more', 'reports'],
  [/^#\/import$/, () => import('./pages/import.js'), 'more', 'import'],
  [/^#\/suppliers$/, () => import('./pages/suppliers.js'), 'more', 'suppliers'],
  [/^#\/supplier\/new$/, () => import('./pages/customer-edit.js'), 'more', 'suppliers'],
  [/^#\/supplier\/([\w-]+)\/edit$/, () => import('./pages/customer-edit.js'), 'more', 'suppliers'],
  [/^#\/supplier\/([\w-]+)$/, () => import('./pages/supplier.js'), 'more', 'suppliers'],
  [/^#\/purchases$/, () => import('./pages/purchases.js'), 'more', 'purchases'],
  [/^#\/purchase\/new(?:\?.*)?$/, () => import('./pages/purchase-edit.js'), 'more', 'purchases'],
  [/^#\/purchase\/([\w-]+)\/edit$/, () => import('./pages/purchase-edit.js'), 'more', 'purchases'],
  [/^#\/purchase\/([\w-]+)$/, () => import('./pages/purchase-view.js'), 'more', 'purchases'],
  [/^#\/returns$/, () => import('./pages/returns.js'), 'more', 'returns'],
  [/^#\/return\/new(?:\?.*)?$/, () => import('./pages/return-new.js'), 'more', 'returns'],
  [/^#\/cash$/, () => import('./pages/cash.js'), 'more', 'cash'],
  [/^#\/accounts$/, () => import('./pages/accounts.js'), 'more', 'cash'],
  [/^#\/account\/([\w-]+)$/, () => import('./pages/account.js'), 'more', 'cash'],
  [/^#\/closing$/, () => import('./pages/closing.js'), 'more', 'closing'],
  [/^#\/quick(?:\?.*)?$/, () => import('./pages/quick.js'), 'more', 'quick'],
  [/^#\/quick\/([\w-]+)$/, () => import('./pages/quick-person.js'), 'more', 'quick'],
  [/^#\/expenses$/, () => import('./pages/expenses.js'), 'more', 'expenses'],
  [/^#\/users$/, () => import('./pages/users.js'), 'more', 'users'],
  [/^#\/audit$/, () => import('./pages/audit.js'), 'more', 'audit'],
  [/^#\/restore$/, () => import('./pages/restore.js'), 'more', 'restore'],
  [/^#\/settings$/, () => import('./pages/settings.js'), 'more', 'dashboard'],
];

const tabs = [
  ['home', '#/dashboard', 'الرئيسية', 'M3 11l9-7 9 7 M5 10v10h14V10 M10 20v-6h4v6', 'dashboard'],
  ['sales', '#/sales', 'الفواتير', 'M4 4h16v16H4z M8 9h8 M8 13h8 M8 17h5', 'sales.view'],
  ['new', '#/sale/new', 'فاتورة', 'M12 5v14 M5 12h14', 'sales.create'],
  ['customers', '#/customers', 'العملاء', 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M2 21v-1a6 6 0 0 1 12 0v1 M16 3.5a4 4 0 0 1 0 7 M22 21v-1a6 6 0 0 0-4-5.6', 'customers.view'],
  ['items', '#/items', 'الأصناف', 'M3 7l9-4 9 4-9 4z M3 7v10l9 4 9-4V7', 'items.view'],
  ['more', '#/more', 'المزيد', 'M5 12h.01 M12 12h.01 M19 12h.01', 'dashboard'],
];

function shell() {
  document.getElementById('app').innerHTML = `
    <div id="netbar" class="netbar" hidden>أوفلاين — تقدر تفتح كل البيانات وتحفظ مسودات، والترحيل والإلغاء هيتفتحوا لما النت يرجع</div>
    <div id="updbar" class="netbar upd" hidden>فيه نسخة جديدة من البرنامج <button class="btn small" id="updBtn">تحديث</button></div>
    <main id="view" class="view"></main>
    <nav class="tabs no-print">${tabs.filter((t) => can(t[4])).map(([k, href, label, d]) => `
      <a href="${href}" data-tab="${k}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg><span>${label}</span></a>`).join('')}
    </nav>`;
  const net = () => {
    document.getElementById('netbar').hidden = navigator.onLine;
    document.body.classList.toggle('offline', !navigator.onLine);
  };
  addEventListener('online', net); addEventListener('offline', net); net();
  document.body.dataset.role = me.role;
}

let navToken = 0;
async function route() {
  const hash = location.hash || '#/dashboard';
  const view = document.getElementById('view');
  if (!view) return;
  const token = ++navToken;
  for (const [re, loader, tab, perm] of routes) {
    const m = hash.match(re);
    if (!m) continue;
    document.querySelectorAll('.tabs a').forEach((a) => a.classList.toggle('active', a.dataset.tab === tab));
    document.body.classList.toggle('print-mode', tab === null);
    if (!can(perm)) {
      view.innerHTML = `<div class="card error">الشاشة دي مش متاحة لصلاحية "${ROLES[me.role]}". لو محتاجها، كلّم مدير المكتب.</div><a class="btn" href="#/dashboard">الرئيسية</a>`;
      return;
    }
    view.innerHTML = '<div class="loading">جاري التحميل…</div>';
    try {
      const mod = await loader();
      // الشاشة بتترسم في صندوق جديد، وتتعرض بس لو لسه هي الشاشة المطلوبة
      const box = document.createElement('div');
      await mod.render(box, m.slice(1));
      if (token !== navToken) return;
      view.replaceChildren(box);
      window.scrollTo(0, 0);
    } catch (e) {
      console.error(e);
      if (token !== navToken) return;
      view.innerHTML = `<div class="card error">مقدرناش نفتح الشاشة دي: ${esc(arabicError(e))}</div>`;
    }
    return;
  }
  location.hash = '#/dashboard';
}

function blocked(msg) {
  document.getElementById('app').innerHTML = `<div class="auth-wrap"><div class="card"><h1>مش متاح</h1><p>${esc(msg)}</p>
    <button class="btn primary big" id="out">تسجيل خروج</button></div></div>`;
  document.getElementById('out').onclick = () => signOut(auth);
}

async function boot() {
  registerSW();
  if (!initFirebase()) {
    const { render } = await import('./pages/setup.js');
    return render(document.getElementById('app'));
  }
  let started = false;
  onAuthStateChanged(auth, async (user) => {
    if (!user) {
      const { render } = await import('./pages/login.js');
      return render(document.getElementById('app'));
    }
    try {
      await bootstrap();
    } catch (e) {
      console.error(e);
      return blocked(arabicError(e));
    }
    shell();
    startSync();
    route();
    if (!started) { started = true; addEventListener('hashchange', route); }
  });
}

// ---------- PWA: service worker + إشعار التحديث ----------
function registerSW() {
  if (!('serviceWorker' in navigator) || !(location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) return;
  navigator.serviceWorker.register('sw.js').then((reg) => {
    if (!reg) return;
    const ask = (w) => {
      const bar = document.getElementById('updbar');
      if (!bar) return;
      bar.hidden = false;
      document.getElementById('updBtn').onclick = () => w.postMessage('skipWaiting');
    };
    if (reg.waiting && navigator.serviceWorker.controller) ask(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) ask(w); });
    });
  }).catch((e) => console.warn('SW', e));
  // إعادة التحميل بس لما نسخة جديدة تاخد مكان قديمة (زرار "تحديث"). أول زيارة خالص الـ SW بيمسك الصفحة من غير reload
  // عشان اللي بيتكتب في شاشة الإعداد/الدخول ميتمسحش
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloaded) { reloaded = true; location.reload(); } });
}

boot();
