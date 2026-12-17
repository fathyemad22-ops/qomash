import { loadRefs, store } from '../lib/store.js';
import { getOne, customerBalance } from '../lib/db.js';
import { esc } from '../lib/ui.js';
import { fmtMoney, fmtNum, formatEntered, lineParts } from '../lib/units.js';
import { picksText } from '../lib/tops.js';

export async function render(root, [id]) {
  await loadRefs('settings');
  const x = await getOne('salesInvoices', id);
  if (!x) { root.innerHTML = '<div class="card error">الفاتورة مش موجودة</div>'; return; }
  const s = store.settings;
  let bal = null;
  try { bal = await customerBalance(x.customerId); } catch { bal = null; }

  root.innerHTML = `
    <div class="no-print print-bar"><a class="btn" href="#/sale/${id}">رجوع</a><button class="btn primary" id="pr">طباعة / حفظ PDF</button></div>
    <article class="invoice-a4">
      <header class="inv-head">
        <div><h1>${esc(s.logoText || s.officeName || '')}</h1>${s.logoText && s.officeName ? `<div>${esc(s.officeName)}</div>` : ''}
          <div>${esc(s.address || '')}</div><div dir="ltr" style="text-align:right">${esc(s.phone || '')}</div></div>
        <div class="inv-meta">
          <h2>فاتورة بيع ${x.status === 'cancelled' ? '<span class="bad">(ملغية)</span>' : x.status === 'draft' ? '(مسودة)' : ''}</h2>
          <div>رقم: <b>${x.number ?? '—'}</b></div><div>التاريخ: <bdi dir="ltr">${x.date}</bdi></div><div>العميل: <b>${esc(x.customerName)}</b></div>
        </div>
      </header>
      <table class="inv-table">
        <thead><tr><th>#</th><th>الصنف</th><th>الكمية</th><th>إجمالي بالمتر</th><th>سعر المتر</th><th>سعر التوب</th><th>خصم</th><th>الإجمالي</th></tr></thead>
        <tbody>${x.lines.map((l, i) => `<tr><td>${i + 1}</td><td>${esc(l.itemName)}${l.grade ? ` (${esc(l.grade)})` : ''}<br><small>${esc(l.itemCode)} · توب ${l.topSize} م</small></td>
          <td>${formatEntered(l.tops, l.meters)}${l.picks?.length ? `<div class="top-nos">${esc(picksText(l.picks))}</div>` : ''}</td><td>${fmtNum(l.qtyMeters)}</td><td>${lineParts(l).meterQty ? fmtMoney(l.pricePerMeter) : '—'}</td><td>${lineParts(l).nDef ? fmtMoney(l.pricePerTop) : '—'}</td><td>${l.lineDiscount ? fmtMoney(l.lineDiscount) : '—'}</td><td><b>${fmtMoney(l.lineTotal)}</b></td></tr>`).join('')}
          ${(x.extras || []).map((e, j) => `<tr class="extra-row"><td>${x.lines.length + j + 1}</td><td colspan="6">${esc(e.text)}</td><td><b>${fmtMoney(e.amount)}</b></td></tr>`).join('')}</tbody>
      </table>
      <div class="inv-totals">
        <div><span>إجمالي البنود</span><span>${fmtMoney(x.subtotal)}</span></div>
        ${x.invoiceDiscount ? `<div><span>خصم إجمالي</span><span>${fmtMoney(x.invoiceDiscount)}</span></div>` : ''}
        ${x.tax ? `<div><span>ضريبة ${x.taxRate}%</span><span>${fmtMoney(x.tax)}</span></div>` : ''}
        ${x.shipping ? `<div><span>شحن / مشال</span><span>${fmtMoney(x.shipping)}</span></div>` : ''}
        <div class="grand"><span>الإجمالي</span><span>${fmtMoney(x.total)} ج.م</span></div>
        <div><span>المدفوع</span><span>${fmtMoney(x.paid)}</span></div>
        <div><span>المتبقي من الفاتورة</span><span>${fmtMoney(x.remaining)}</span></div>
        ${bal != null && x.customerId !== 'cash' ? `<div class="grand"><span>رصيد حسابك الحالي</span><span>${fmtMoney(bal)} ج.م</span></div>` : ''}
      </div>
      ${x.note ? `<p>ملاحظة: ${esc(x.note)}</p>` : ''}
      <footer class="inv-foot">${esc(s.invoiceFooter || '')}</footer>
    </article>`;
  root.querySelector('#pr').onclick = () => window.print();
}
