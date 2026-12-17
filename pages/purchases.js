import { listAll } from '../lib/db.js';
import { esc, statusLabel, busy, today } from '../lib/ui.js';
import { exportSheet } from '../lib/excel.js';
import { fmtMoney } from '../lib/units.js';

export async function render(root) {
  const all = (await listAll('purchaseInvoices')).sort((a, b) => (b.date + (b.updatedAt || '')).localeCompare(a.date + (a.updatedAt || '')));
  root.innerHTML = `
    <header class="page-head"><a class="btn" href="#/more">رجوع</a><h1>فواتير الشراء</h1><button class="btn" id="xl">إكسل</button><a class="btn primary" href="#/purchase/new">+ شراء</a></header>
    <input id="q" class="search" type="search" placeholder="بحث برقم الفاتورة أو المورد أو رقم فاتورة المورد">
    <div id="list" class="list"></div>`;
  const draw = () => {
    const q = root.querySelector('#q').value.trim();
    root.querySelector('#list').innerHTML = all.filter((x) => !q || String(x.number || '').includes(q) || (x.supplierName || '').includes(q) || (x.supplierRef || '').includes(q)).map((x) => `
      <a class="row-card" href="#/purchase/${x.id}">
        <div class="row-top"><b>${x.number ? `شراء ${x.number}` : 'مسودة'} · ${esc(x.supplierName)}</b><span class="chip ${x.status}">${statusLabel[x.status]}</span></div>
        <div class="row-top"><span class="muted"><bdi dir="ltr">${x.date}</bdi> · ${x.lines.length} بند${x.supplierRef ? ` · ${esc(x.supplierRef)}` : ''}</span><b>${fmtMoney(x.total)} ج</b></div>
      </a>`).join('') || `<div class="empty">${all.length ? 'مفيش فواتير مطابقة' : 'مفيش فواتير شراء لسه'}</div>`;
  };
  root.querySelector('#q').oninput = draw;
  root.querySelector('#xl').onclick = (e) => busy(e.target, () => exportSheet(`فواتير الشراء ${today()}`, 'فواتير الشراء',
    ['الرقم', 'التاريخ', 'المورد', 'رقم فاتورة المورد', 'الحالة', 'الإجمالي', 'المدفوع', 'المتبقي'],
    all.map((x) => [x.number ?? 'مسودة', x.date, x.supplierName, x.supplierRef || '', statusLabel[x.status], x.total, x.paid, x.remaining])));
  draw();
}
