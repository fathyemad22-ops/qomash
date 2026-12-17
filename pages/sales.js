import { listAll } from '../lib/db.js';
import { esc, statusLabel, busy, today } from '../lib/ui.js';
import { exportSheet } from '../lib/excel.js';
import { fmtMoney } from '../lib/units.js';

export async function render(root) {
  const all = (await listAll('salesInvoices')).sort((a, b) => (b.date + (b.updatedAt || '')).localeCompare(a.date + (a.updatedAt || '')));
  let filter = 'all';
  root.innerHTML = `
    <header class="page-head"><h1>فواتير البيع</h1><button class="btn" id="xl">إكسل</button><a class="btn primary" href="#/sale/new">+ فاتورة</a></header>
    <input id="q" class="search" type="search" placeholder="بحث برقم الفاتورة أو اسم العميل">
    <div class="seg" id="seg">${[['all', 'الكل'], ['draft', 'مسودة'], ['posted', 'مرحّلة'], ['cancelled', 'ملغية']].map(([k, l]) => `<button data-s="${k}" class="${k === filter ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div id="list" class="list"></div>`;
  const draw = () => {
    const q = root.querySelector('#q').value.trim();
    const rows = all.filter((x) => (filter === 'all' || x.status === filter) && (!q || String(x.number || '').includes(q) || (x.customerName || '').includes(q)));
    root.querySelector('#list').innerHTML = rows.map((x) => `
      <a class="row-card" href="#/sale/${x.id}">
        <div class="row-top"><b>${x.number ? `فاتورة ${x.number}` : 'مسودة'} · ${esc(x.customerName)}</b><span class="chip ${x.status}">${statusLabel[x.status]}</span></div>
        <div class="row-top"><span class="muted"><bdi dir="ltr">${x.date}</bdi> · ${x.lines.length} بند</span><b>${fmtMoney(x.total)} ج</b></div>
        ${x.status === 'posted' && x.remaining > 0 ? `<div class="row-sub bad">متبقي ${fmtMoney(x.remaining)} ج</div>` : ''}
      </a>`).join('') || `<div class="empty">${all.length ? 'مفيش فواتير مطابقة' : 'مفيش فواتير لسه. اضغط "+ فاتورة"'}</div>`;
  };
  root.querySelector('#q').oninput = draw;
  root.querySelector('#seg').onclick = (e) => { if (e.target.dataset.s) { filter = e.target.dataset.s; root.querySelectorAll('#seg button').forEach((b) => b.classList.toggle('on', b.dataset.s === filter)); draw(); } };
  root.querySelector('#xl').onclick = (e) => busy(e.target, () => exportSheet(`فواتير البيع ${today()}`, 'فواتير البيع',
    ['الرقم', 'التاريخ', 'العميل', 'الحالة', 'عدد البنود', 'الإجمالي', 'المدفوع', 'المتبقي'],
    all.filter((x) => filter === 'all' || x.status === filter).map((x) => [x.number ?? 'مسودة', x.date, x.customerName, statusLabel[x.status], x.lines.length, x.total, x.paid, x.remaining])));
  draw();
}
