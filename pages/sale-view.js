import { loadRefs, whName, store } from '../lib/store.js';
import { getOne, postInvoice, cancelInvoice, customerBalance } from '../lib/db.js';
import { renderDocImage } from '../lib/docimage.js';
import { invoiceSpec } from '../lib/docspecs.js';
import { openSendSheet, fillTemplate, waSetting, officeVars, ltrDate } from '../lib/wa.js';
import { esc, busy, toast, statusLabel } from '../lib/ui.js';
import { fmtMoney, fmtNum, formatEntered, lineParts } from '../lib/units.js';
import { picksText } from '../lib/tops.js';
import { methods } from './sale-edit.js';
import { can } from '../lib/perms.js';
import { postWithPolicy } from '../lib/policyui.js';

export async function render(root, [id]) {
  await loadRefs('warehouses', 'settings', 'customers');
  const x = await getOne('salesInvoices', id);
  if (!x) { root.innerHTML = '<div class="card error">الفاتورة مش موجودة</div>'; return; }
  const m = Object.fromEntries(methods);
  root.innerHTML = `
    <header class="page-head"><a class="btn" href="#/sales">رجوع</a><h1>${x.number ? `فاتورة ${x.number}` : 'مسودة'}</h1><span class="chip ${x.status}">${statusLabel[x.status]}</span></header>
    <div class="card">
      <div class="kv"><span>العميل</span><b>${esc(x.customerName)}</b></div>
      <div class="kv"><span>التاريخ</span><span><bdi dir="ltr">${x.date}</bdi></span></div>
      <div class="kv"><span>المخزن</span><span>${esc(whName(x.warehouseId))}</span></div>
      ${x.status === 'cancelled' ? `<div class="kv"><span>سبب الإلغاء</span><span class="bad">${esc(x.cancelReason || '')}</span></div>` : ''}
      ${x.status === 'cancelled' && x.number && x.cancelledAt ? `<div class="kv" data-rev><span>اتعكس بتاريخ</span><span><bdi dir="ltr">${x.cancelledAt.slice(0, 10)}</bdi> (حركات العكس في المخزون والخزنة بتاريخ الإلغاء، والفاتورة بتتشال من حساب العميل من تاريخها الأصلي)</span></div>` : ''}
      ${x.policyOverride ? `<div class="kv"><span>تجاوز سياسة الآجل</span><span class="bad">${esc(x.policyOverride.reason)} — ${esc(x.policyOverride.byEmail || '')}</span></div>` : ''}
      ${x.replacesId ? `<div class="kv"><span>تعديل لفاتورة</span><a href="#/sale/${x.replacesId}">فتح الأصلية</a></div>` : ''}
      ${x.replacedById ? `<div class="kv"><span>اتعدلت بـ</span><a href="#/sale/${x.replacedById}">فتح الجديدة</a></div>` : ''}
    </div>
    ${x.lines.map((l, i) => `<div class="card">
      <div class="row-top"><b>${i + 1}. ${esc(l.itemName)}${l.grade ? ` <span class="chip" data-grade>${esc(l.grade)}</span>` : ''}</b><span class="code">${esc(l.itemCode)}</span></div>
      <div class="kv"><span>الكمية</span><span>${formatEntered(l.tops, l.meters)} (${fmtNum(l.qtyMeters)} متر · التوب ${l.topSize} م)</span></div>
      ${l.picks?.length ? `<div class="kv"><span>أرقام التوب</span><span class="top-nos">${esc(picksText(l.picks))}</span></div>` : l.topNos?.length ? `<div class="kv"><span>توبات مختارة</span><span class="top-nos">${esc(l.topNos.join('، '))}</span></div>` : ''}
      ${lineParts(l).nDef ? `<div class="kv"><span>${lineParts(l).nDef} توب × ${fmtMoney(l.pricePerTop)}</span><span>${fmtMoney(lineParts(l).nDef * l.pricePerTop)}</span></div>` : ''}
      ${lineParts(l).meterQty ? `<div class="kv"><span>${fmtNum(lineParts(l).meterQty)} متر × ${fmtMoney(l.pricePerMeter)}</span><span>${fmtMoney(lineParts(l).meterQty * l.pricePerMeter)}</span></div>` : ''}
      ${l.lineDiscount ? `<div class="kv"><span>خصم</span><span>${fmtMoney(l.lineDiscount)}</span></div>` : ''}
      ${x.returnedLines?.[i]?.qtyMeters ? `<div class="kv"><span>اترجع</span><span class="bad">${fmtNum(x.returnedLines[i].qtyMeters)} متر · ${fmtMoney(x.returnedLines[i].amount)}</span></div>` : ''}
      <div class="kv total"><span>الإجمالي</span><span>${fmtMoney(l.lineTotal)}</span></div></div>`).join('')}
    ${(x.extras || []).length ? `<div class="card" id="extrasView"><h2>سطور حرة</h2>${x.extras.map((e) => `<div class="kv"><span>${esc(e.text)}</span><span>${fmtMoney(e.amount)}</span></div>`).join('')}</div>` : ''}
    <div class="card">
      <div class="kv"><span>إجمالي البنود</span><span>${fmtMoney(x.subtotal)}</span></div>
      ${x.invoiceDiscount ? `<div class="kv"><span>خصم إجمالي</span><span>${fmtMoney(x.invoiceDiscount)}</span></div>` : ''}
      ${x.tax ? `<div class="kv"><span>ضريبة ${x.taxRate}%</span><span>${fmtMoney(x.tax)}</span></div>` : ''}
      ${x.shipping ? `<div class="kv"><span>شحن / مشال</span><span>${fmtMoney(x.shipping)}</span></div>` : ''}
      <div class="kv total"><span>الإجمالي</span><span>${fmtMoney(x.total)} ج</span></div>
      <div class="kv"><span>المدفوع (${m[x.payMethod] || ''})</span><span>${fmtMoney(x.paid)}</span></div>
      <div class="kv"><span>المتبقي</span><span class="${x.remaining > 0 ? 'bad' : ''}">${fmtMoney(x.remaining)} ج</span></div>
      ${x.note ? `<div class="kv"><span>ملاحظة</span><span>${esc(x.note)}</span></div>` : ''}
    </div>
    <div class="actions">
      ${x.status === 'draft' ? '<a class="btn big" href="#/sale/' + id + '/edit">تعديل</a><button class="btn primary big post-btn" id="post">ترحيل</button>' : ''}
      ${x.status === 'posted' ? `<button class="btn primary big" id="wa">صورة / واتساب</button><a class="btn big" href="#/print/sale/${id}">طباعة / PDF</a>${can('sales.cancel') ? `<a class="btn big post-btn" href="#/sale/${id}/edit">تعديل</a>` : ''}${can('returns') ? `<a class="btn big post-btn" href="#/return/new?kind=sale&inv=${id}">مرتجع</a>` : ''}` : ''}
      ${x.status === 'draft' || (x.status === 'posted' && can('sales.cancel')) ? `<button class="btn danger big ${x.status === 'posted' ? 'post-btn' : ''}" id="cancel">إلغاء الفاتورة</button>` : ''}
    </div>`;
  const wa = root.querySelector('#wa');
  if (wa) wa.onclick = () => busy(wa, async () => {
    let bal = null;
    if (x.customerId !== 'cash') { try { bal = await customerBalance(x.customerId); } catch { bal = null; } }
    const cust = store.customers.find((c) => c.id === x.customerId);
    const text = fillTemplate(waSetting('waInvoiceText'), { ...officeVars(), 'الاسم': x.customerName, 'رقم': x.number, 'التاريخ': ltrDate(x.date), 'المبلغ': fmtMoney(x.total), 'المدفوع': fmtMoney(x.paid), 'المتبقي': fmtMoney(x.remaining), 'الرصيد': bal == null ? '—' : fmtMoney(bal) });
    await openSendSheet({ title: `فاتورة ${x.number}`, name: x.customerName, phone: cust?.phone || '', text, fileName: `فاتورة-${x.number}.png`,
      makeImage: () => renderDocImage(invoiceSpec(x, bal)), log: ['salesInvoices', id, { kind: 'invoice', number: x.number }] });
  });
  const post = root.querySelector('#post');
  if (post) post.onclick = () => busy(post, async () => {
    const { store } = await import('../lib/store.js');
    const r = await postWithPolicy((override) => postInvoice(id, x, { warehouses: store.warehouses, override }));
    toast(`اترحّلت فاتورة رقم ${r.number}`);
    render(root, [id]);
  });
  const cancel = root.querySelector('#cancel');
  if (cancel) cancel.onclick = () => {
    const reason = prompt(x.status === 'posted' ? 'سبب الإلغاء؟ (البضاعة هترجع المخزن والدفعة هتتعكس)' : 'سبب إلغاء المسودة؟');
    if (reason === null) return;
    busy(cancel, async () => { await cancelInvoice(id, reason.trim()); toast('اتلغت الفاتورة'); render(root, [id]); });
  };
}
