import { allCustomersData } from '../lib/db.js';
import { aging, BUCKETS } from '../lib/ledger.js';
import { exportSheet } from '../lib/excel.js';
import { esc, busy, today } from '../lib/ui.js';
import { fmtMoney } from '../lib/units.js';

export async function render(root) {
  const all = await allCustomersData();
  root.innerHTML = `
    <header class="page-head no-print"><a class="btn" href="#/customers">رجوع</a><h1>أعمار الديون</h1></header>
    <div class="card no-print">
      <label>بتاريخ<input type="date" id="asOf" value="${today()}"></label>
      <div class="actions"><button class="btn primary" id="pr">طباعة / PDF</button><button class="btn" id="xl">تصدير إكسل</button></div>
    </div>
    <article class="invoice-a4 stmt">
      <header class="inv-head"><h1>أعمار ديون العملاء</h1><div>بتاريخ <bdi dir="ltr" id="asOfLbl"></bdi></div></header>
      <div class="table-scroll"><table class="inv-table"><thead><tr><th>العميل</th>${BUCKETS.map(([, l]) => `<th><bdi dir="ltr">${l}</bdi></th>`).join('')}<th>الإجمالي</th></tr></thead><tbody id="rows"></tbody><tfoot id="foot"></tfoot></table></div>
      <p class="muted">الدفعات بتتخصم من أقدم فاتورة الأول (FIFO). العملاء اللي رصيدهم صفر مش ظاهرين.</p>
    </article>`;
  let rows = [], tot = {};
  const cents = (n) => Math.round(n * 100);
  const draw = () => {
    const asOf = root.querySelector('#asOf').value || today();
    root.querySelector('#asOfLbl').textContent = asOf;
    rows = all.map((d) => ({ c: d.customer, a: aging(d.entries, asOf) })).filter((r) => r.a.total !== 0).sort((x, y) => y.a.total - x.a.total);
    tot = Object.fromEntries([...BUCKETS.map(([k]) => k), 'total'].map((k) => [k, rows.reduce((s, r) => s + cents(r.a[k]), 0) / 100]));
    root.querySelector('#rows').innerHTML = rows.map(({ c, a }) => `<tr><td><a href="#/customer/${c.id}">${esc(c.name)}</a>${a.unapplied ? `<br><small>رصيد دائن ${fmtMoney(a.unapplied)}</small>` : ''}</td>${BUCKETS.map(([k]) => `<td>${a[k] ? fmtMoney(a[k]) : ''}</td>`).join('')}<td><b>${fmtMoney(a.total)}</b></td></tr>`).join('')
      || '<tr><td colspan="6">مفيش مديونيات</td></tr>';
    root.querySelector('#foot').innerHTML = `<tr class="grand"><th>الإجمالي العام</th>${BUCKETS.map(([k]) => `<th>${fmtMoney(tot[k])}</th>`).join('')}<th>${fmtMoney(tot.total)}</th></tr>`;
  };
  root.querySelector('#asOf').onchange = draw;
  root.querySelector('#pr').onclick = () => window.print();
  root.querySelector('#xl').onclick = (e) => busy(e.target, () => exportSheet(
    `أعمار الديون ${root.querySelector('#asOf').value}`, 'أعمار الديون',
    ['العميل', ...BUCKETS.map(([, l]) => `${l} يوم`), 'رصيد دائن', 'الإجمالي'],
    [...rows.map(({ c, a }) => [c.name, ...BUCKETS.map(([k]) => a[k]), a.unapplied, a.total]), ['الإجمالي العام', ...BUCKETS.map(([k]) => tot[k]), '', tot.total]],
  ));
  draw();
}
