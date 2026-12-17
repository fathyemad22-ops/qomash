import { loadRefs, store, whName, accountLabel } from '../lib/store.js';
import { getOne, postPurchase, cancelPurchase, netCostPerMeter, transportPerMeter } from '../lib/db.js';
import { esc, busy, toast, statusLabel } from '../lib/ui.js';
import { fmtMoney, fmtNum, formatEntered, lineParts } from '../lib/units.js';
import { methods } from './sale-edit.js';

export async function render(root, [id]) {
  await loadRefs('warehouses', 'accounts');
  const x = await getOne('purchaseInvoices', id);
  if (!x) { root.innerHTML = '<div class="card error">الفاتورة مش موجودة</div>'; return; }
  const m = Object.fromEntries(methods);
  const ret = x.returnedLines || [];
  root.innerHTML = `
    <header class="page-head"><a class="btn" href="#/purchases">رجوع</a><h1>${x.number ? `شراء ${x.number}` : 'مسودة شراء'}</h1><span class="chip ${x.status}">${statusLabel[x.status]}</span></header>
    <div class="card">
      <div class="kv"><span>المورد</span><a href="#/supplier/${x.supplierId}"><b>${esc(x.supplierName)}</b></a></div>
      ${x.supplierRef ? `<div class="kv"><span>رقم فاتورة المورد</span><span>${esc(x.supplierRef)}</span></div>` : ''}
      <div class="kv"><span>التاريخ</span><span><bdi dir="ltr">${x.date}</bdi></span></div>
      <div class="kv"><span>المخزن</span><span>${esc(whName(x.warehouseId))}</span></div>
      ${x.status === 'cancelled' ? `<div class="kv"><span>سبب الإلغاء</span><span class="bad">${esc(x.cancelReason || '')}</span></div>` : ''}
      ${x.status === 'cancelled' && x.number && x.cancelledAt ? `<div class="kv" data-rev><span>اتعكس بتاريخ</span><span><bdi dir="ltr">${x.cancelledAt.slice(0, 10)}</bdi> (حركات العكس في المخزون والخزنة بتاريخ الإلغاء، والفاتورة بتتشال من حساب المورد من تاريخها الأصلي)</span></div>` : ''}
      ${x.replacesId ? `<div class="kv"><span>تعديل لفاتورة</span><a href="#/purchase/${x.replacesId}">فتح الأصلية</a></div>` : ''}
      ${x.replacedById ? `<div class="kv"><span>اتعدلت بـ</span><a href="#/purchase/${x.replacedById}">فتح الجديدة</a></div>` : ''}
    </div>
    ${x.lines.map((l, i) => `<div class="card">
      <div class="row-top"><b>${i + 1}. ${esc(l.itemName)}</b><span class="code">${esc(l.itemCode)}</span></div>
      <div class="kv"><span>الكمية</span><span>${formatEntered(l.tops, l.meters)} (${fmtNum(l.qtyMeters)} متر · التوب ${l.topSize} م)</span></div>
      ${l.created?.length ? `<div class="kv"><span>أرقام التوب</span><span class="top-nos">${l.created.map((e) => `${esc(e.no)} (${fmtNum(e.length)} م)`).join('، ')}</span></div>` : ''}
      ${lineParts(l).nDef ? `<div class="kv"><span>${lineParts(l).nDef} توب × ${fmtMoney(l.costPerTop)}</span><span>${fmtMoney(lineParts(l).nDef * l.costPerTop)}</span></div>` : ''}
      ${lineParts(l).meterQty ? `<div class="kv"><span>${fmtNum(lineParts(l).meterQty)} متر × ${fmtMoney(l.costPerMeter)}</span><span>${fmtMoney(lineParts(l).meterQty * l.costPerMeter)}</span></div>` : ''}
      ${l.lineDiscount ? `<div class="kv"><span>خصم</span><span>${fmtMoney(l.lineDiscount)}</span></div>` : ''}
      ${ret[i]?.qtyMeters ? `<div class="kv"><span>اترجع للمورد</span><span class="bad">${fmtNum(ret[i].qtyMeters)} متر · ${fmtMoney(ret[i].amount)}</span></div>` : ''}
      ${x.transport || x.invoiceDiscount ? `<div class="kv"><span>تكلفة المتر الحقيقية${x.transport ? ' (بالنقل)' : ''}</span><b>${fmtMoney(l.realCostPerMeter ?? netCostPerMeter(x, l))}</b></div>` : ''}
      <div class="kv total"><span>الإجمالي</span><span>${fmtMoney(l.lineTotal)}</span></div></div>`).join('')}
    <div class="card">
      <div class="kv"><span>إجمالي البنود</span><span>${fmtMoney(x.subtotal)}</span></div>
      ${x.invoiceDiscount ? `<div class="kv"><span>خصم إجمالي</span><span>${fmtMoney(x.invoiceDiscount)}</span></div>` : ''}
      ${x.tax ? `<div class="kv"><span>ضريبة ${x.taxRate}%</span><span>${fmtMoney(x.tax)}</span></div>` : ''}
      ${x.transport ? `<div class="kv"><span>النقل ${x.transportBy === 'supplier' ? '(على فاتورة المورد)' : `(اتدفع من ${esc(accountLabel({ accountId: x.transportAccount, method: x.transportMethod }))})`}</span><span>${fmtMoney(x.transport)} · ${fmtMoney(transportPerMeter(x))} ج على المتر</span></div>` : ''}
      <div class="kv total"><span>الإجمالي</span><span>${fmtMoney(x.total)} ج</span></div>
      <div class="kv"><span>المدفوع (${m[x.payMethod] || ''})</span><span>${fmtMoney(x.paid)}</span></div>
      <div class="kv"><span>المتبقي</span><span class="${x.remaining > 0 ? 'bad' : ''}">${fmtMoney(x.remaining)} ج</span></div>
    </div>
    <div class="actions">
      ${x.status === 'draft' ? `<a class="btn big" href="#/purchase/${id}/edit">تعديل</a><button class="btn primary big post-btn" id="post">ترحيل</button>` : ''}
      ${x.status === 'posted' ? `<a class="btn big post-btn" href="#/purchase/${id}/edit">تعديل</a><a class="btn big post-btn" href="#/return/new?kind=purchase&inv=${id}">مرتجع للمورد</a>` : ''}
      ${x.status !== 'cancelled' ? `<button class="btn danger big ${x.status === 'posted' ? 'post-btn' : ''}" id="cancel">إلغاء</button>` : ''}
    </div>`;
  const post = root.querySelector('#post');
  if (post) post.onclick = () => busy(post, async () => { const r = await postPurchase(id, x, { warehouses: store.warehouses }); toast(`اترحّلت فاتورة شراء رقم ${r.number}`); render(root, [id]); });
  const cancel = root.querySelector('#cancel');
  if (cancel) cancel.onclick = () => {
    const reason = prompt(x.status === 'posted' ? 'سبب الإلغاء؟ (البضاعة هتطلع من المخزن والدفعة هترجع الخزنة)' : 'سبب إلغاء المسودة؟');
    if (reason === null) return;
    busy(cancel, async () => { await cancelPurchase(id, reason.trim(), store.warehouses); toast('اتلغت الفاتورة'); render(root, [id]); });
  };
}
