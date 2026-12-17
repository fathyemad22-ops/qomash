import { loadRefs, store, itemsById, accountOptions, pickAccount } from '../lib/store.js';
import { buildPurchase, savePurchaseDraft, postPurchase, getOne, listAll, netCostPerMeter, transportPerMeter, saveItem } from '../lib/db.js';
import { can } from '../lib/perms.js';
import { esc, busy, toast, numVal, today, AppError } from '../lib/ui.js';
import { calcLine, fmtMoney, effectiveTopPrice } from '../lib/units.js';
import { itemOptions, findItem } from './stock.js';
import { incomingHtml, readIncoming, qtySumText } from '../lib/topsui.js';

export async function render(root, [id]) {
  await loadRefs('items', 'warehouses', 'accounts', 'settings');
  const suppliers = (await listAll('suppliers')).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  let src = null, replacesId = null, draftId = null;
  if (id) {
    src = await getOne('purchaseInvoices', id);
    if (!src) { root.innerHTML = '<div class="card error">الفاتورة مش موجودة</div>'; return; }
    if (src.status === 'cancelled') { root.innerHTML = '<div class="card error">الفاتورة ملغية ومينفعش تتعدل</div>'; return; }
    if (src.status === 'posted') replacesId = id; else draftId = id;
  }
  if (!suppliers.length) { root.innerHTML = '<header class="page-head"><a class="btn" href="#/more">رجوع</a><h1>فاتورة شراء</h1></header><div class="empty">لازم تضيف مورد الأول. <a href="#/supplier/new">+ مورد جديد</a></div>'; return; }
  const byId = itemsById();
  const qs = new URLSearchParams(location.hash.split('?')[1] || '');
  const form = src ? {
    date: src.date, supplierId: src.supplierId, supplierRef: src.supplierRef || '', warehouseId: src.warehouseId, invoiceDiscount: src.invoiceDiscount, taxRate: src.taxRate || 0,
    paid: src.paid, payMethod: src.payMethod || 'cash', payAccount: src.payAccount || src.payMethod || 'cash', note: src.note || '', createdAt: src.createdAt,
    transport: src.transport || 0, transportBy: src.transportBy || 'account', transportAccount: src.transportAccount || src.transportMethod || 'cash',
    lines: src.lines.map((l) => {
      // في تعديل فاتورة مرحّلة: نفس أرقام التوبات اللي دخلت بيها (عشان التوب اللي اتباع منه ميتلغيش)
      const cr = l.created || [], t = l.tops || 0;
      const nos = cr.length ? cr.slice(0, t).map((e) => e.no) : l.topNos || [];
      const lens = cr.length ? cr.slice(0, t).map((e) => e.length) : l.topLens || [];
      return { itemId: l.itemId, tops: t, meters: l.meters || 0, costPerMeter: l.costPerMeter, costPerTop: l.costPerTop, topManual: Math.abs(l.costPerTop - l.costPerMeter * l.topSize) > 0.004, lineDiscount: l.lineDiscount,
        topNos: nos, topLens: lens.some((x) => Math.abs(x - l.topSize) >= 0.005) ? lens : [], looseNo: cr.length && l.meters ? cr[t]?.no || '' : l.looseNo || '' };
    }),
  } : { date: today(), supplierId: qs.get('s') || suppliers[0].id, supplierRef: '', warehouseId: 'main', invoiceDiscount: 0, taxRate: 0, paid: 0, payMethod: 'cash', payAccount: 'cash', note: '', transport: 0, transportBy: 'account', transportAccount: 'cash', lines: [] };

  root.innerHTML = `
    <header class="page-head"><a class="btn" href="${id ? `#/purchase/${id}` : '#/purchases'}">رجوع</a>
      <h1>${replacesId ? `تعديل شراء ${src.number}` : draftId ? 'مسودة شراء' : 'فاتورة شراء'}</h1></header>
    ${replacesId ? '<div class="card warn">التعديل هيلغي الفاتورة الأصلية ويعكس أثرها في المخزون والحساب، ويرحّل فاتورة جديدة برقم جديد</div>' : ''}
    <form id="f" class="form">
      <div class="card">
        <div class="grid2">
          <label>المورد<select name="supplierId">${suppliers.map((s) => `<option value="${s.id}" ${s.id === form.supplierId ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
          <label>التاريخ<input type="date" name="date" value="${form.date}"></label>
          <label>رقم فاتورة المورد<input name="supplierRef" value="${esc(form.supplierRef)}"></label>
          <label ${store.warehouses.length < 2 ? 'hidden' : ''}>المخزن<select name="warehouseId">${store.warehouses.map((w) => `<option value="${w.id}" ${w.id === form.warehouseId ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}</select></label>
        </div>
      </div>
      <datalist id="itemsList">${itemOptions()}</datalist>
      <datalist id="matList">${[...new Set(store.items.map((x) => x.category).filter(Boolean))].map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
      <div id="lines"></div>
      <button type="button" class="btn big wide" id="addLine">+ بند</button>
      <div class="card">
        <div class="grid2">
          <label>خصم إجمالي<input name="invoiceDiscount" inputmode="decimal" value="${form.invoiceDiscount || ''}" placeholder="0"></label>
          <label>ضريبة %<input name="taxRate" inputmode="decimal" value="${form.taxRate || ''}" placeholder="0"></label>
          <label>مصاريف النقل<input name="transport" inputmode="decimal" value="${form.transport || ''}" placeholder="0"></label>
          <label>النقل اتدفع إزاي<select name="transportBy"><option value="account" ${form.transportBy !== 'supplier' ? 'selected' : ''}>دفعناه من حساب عندنا (للسواق/شركة النقل)</option><option value="supplier" ${form.transportBy === 'supplier' ? 'selected' : ''}>على فاتورة المورد (بيتضاف للمستحق له)</option></select></label>
          <label id="trAccL">النقل اتدفع من<select name="transportAccount">${accountOptions(form.transportAccount)}</select></label>
        </div>
        <div class="totals" id="totals"></div>
        <div class="grid2">
          <label>المدفوع للمورد<input name="paid" inputmode="decimal" value="${form.paid || ''}" placeholder="0"></label>
          <label>طريقة الدفع<select name="payMethod">${accountOptions(form.payAccount || form.payMethod)}</select></label>
        </div>
        <button type="button" class="btn link" id="payAll">دفع الإجمالي كله</button>
        <label>ملاحظة<input name="note" value="${esc(form.note)}"></label>
      </div>
      <div class="actions sticky">
        ${replacesId ? '' : '<button type="button" class="btn big" id="draft">حفظ مسودة</button>'}
        <button type="button" class="btn primary big post-btn" id="post">${replacesId ? 'ترحيل التعديل' : 'ترحيل'}</button>
      </div>
    </form>`;
  const f = root.querySelector('#f');
  const linesBox = root.querySelector('#lines');
  const lineHtml = (l, i) => {
    const it = byId.get(l.itemId);
    return `<div class="card line" data-i="${i}">
      <div class="row-top"><b>بند ${i + 1}</b><button type="button" class="btn small danger" data-del="${i}">حذف البند</button></div>
      <label>الصنف<input data-k="item" list="itemsList" value="${it ? `${esc(it.code)} — ${esc(it.name)}` : ''}" placeholder="اكتب الكود أو الاسم" autocomplete="off"></label>
      ${!it && can('items.edit') ? `<button type="button" class="btn small" data-newitem="${i}">+ صنف جديد مش في القايمة</button>
      <div class="card new-item" data-nif hidden>
        <b>صنف جديد</b>
        <div class="grid2">
          <label>الكود<input data-n="code"></label>
          <label>الاسم<input data-n="name"></label>
          <label>الخامة (التصنيف)<input data-n="category" list="matList"></label>
          <label>طول التوب (متر)<input data-n="topSize" inputmode="numeric" value="${Number(store.settings?.defaultTopSize) || 50}"></label>
          <label>سعر بيع المتر<input data-n="pricePerMeter" inputmode="decimal"></label>
        </div>
        <button type="button" class="btn primary" data-nisave="${i}">حفظ الصنف واستخدمه في البند</button>
      </div>` : ''}
      <div class="grid2">
        <label>توب${it ? ` (${it.topSize} م)` : ''}<input data-k="tops" inputmode="numeric" value="${l.tops || ''}" placeholder="0"></label>
        <label>متر<input data-k="meters" inputmode="decimal" value="${l.meters || ''}" placeholder="0.00"></label>
      </div>
      <div class="qty-sum" data-qty></div>
      <div class="grid2">
        <label>تكلفة المتر<input data-k="costPerMeter" inputmode="decimal" value="${it ? l.costPerMeter : ''}"></label>
        <label>تكلفة التوب<input data-k="costPerTop" inputmode="decimal" value="${it ? l.costPerTop : ''}"></label>
        <label>خصم البند<input data-k="lineDiscount" inputmode="decimal" value="${l.lineDiscount || ''}" placeholder="0"></label>
        <div class="line-total" data-total></div>
      </div>
      <div class="muted" data-real></div>
      <div data-tops>${it ? incomingHtml(l, it.topSize) : ''}</div>
    </div>`;
  };
  const drawLines = () => { linesBox.innerHTML = form.lines.map(lineHtml).join(''); form.lines.forEach((_, i) => updLine(i)); totals(); };
  const updLine = (i) => {
    const l = form.lines[i], el = linesBox.querySelector(`[data-i="${i}"]`), it = byId.get(l.itemId);
    if (!it) { el.querySelector('[data-total]').textContent = ''; el.querySelector('[data-qty]').textContent = ''; return; }
    const c = calcLine({ tops: l.tops, meters: l.meters, topSize: it.topSize, pricePerMeter: l.costPerMeter, pricePerTop: l.costPerTop, lineDiscount: l.lineDiscount, topLens: l.topLens });
    el.querySelector('[data-qty]').textContent = qtySumText(c.tops, c.meters, c.qtyMeters);
    el.querySelector('[data-total]').innerHTML = `<small>إجمالي البند</small><b>${fmtMoney(c.lineTotal)} ج</b>`;
  };
  const current = () => ({
    ...form, date: f.date.value, supplierId: f.supplierId.value, supplierName: suppliers.find((s) => s.id === f.supplierId.value)?.name || '', supplierRef: f.supplierRef.value.trim(),
    transport: numVal(f.transport), transportBy: f.transportBy.value, transportMethod: pickAccount(f.transportAccount.value).method, transportAccount: pickAccount(f.transportAccount.value).accountId,
    warehouseId: f.warehouseId.value, invoiceDiscount: numVal(f.invoiceDiscount), taxRate: numVal(f.taxRate), paid: numVal(f.paid), payMethod: pickAccount(f.payMethod.value).method, payAccount: pickAccount(f.payMethod.value).accountId, note: f.note.value.trim(),
  });
  const totals = () => {
    const inv = buildPurchase(current(), byId);
    root.querySelector('#trAccL').hidden = !(inv.transport > 0 && inv.transportBy === 'account');
    // تكلفة المتر الحقيقية لكل بند (بعد الخصم الإجمالي + نصيبه من النقل)
    let k = 0;
    form.lines.forEach((l, i) => {
      const el = linesBox.querySelector(`[data-i="${i}"] [data-real]`); if (!l.itemId) return;
      const il = inv.lines[k++];
      if (el) el.innerHTML = il && il.qtyMeters && (inv.transport || inv.invoiceDiscount) ? `تكلفة المتر الحقيقية${inv.transport ? ' (بالنقل)' : ''}: <b>${fmtMoney(netCostPerMeter(inv, il))} ج</b>` : '';
    });
    const tpm = transportPerMeter(inv);
    root.querySelector('#totals').innerHTML = `
      <div class="kv"><span>إجمالي البنود</span><span>${fmtMoney(inv.subtotal)}</span></div>
      ${inv.tax ? `<div class="kv"><span>الضريبة</span><span>${fmtMoney(inv.tax)}</span></div>` : ''}
      ${inv.transport ? `<div class="kv" id="trRow"><span>النقل ${inv.transportBy === 'supplier' ? '(على فاتورة المورد)' : '(مش داخل في المستحق للمورد)'}</span><span>${fmtMoney(inv.transport)}${tpm ? ` · ${fmtMoney(tpm)} ج على المتر` : ''}</span></div>` : ''}
      <div class="kv total"><span>الإجمالي</span><span>${fmtMoney(inv.total)} ج</span></div>
      <div class="kv"><span>المتبقي للمورد</span><span class="${inv.remaining > 0 ? 'bad' : ''}">${fmtMoney(inv.remaining)} ج</span></div>`;
  };
  const drawTops = (i) => {
    const l = form.lines[i], it = byId.get(l.itemId), el = linesBox.querySelector(`[data-i="${i}"] [data-tops]`);
    if (el && it) el.innerHTML = incomingHtml(l, it.topSize);
  };
  linesBox.addEventListener('toggle', (e) => { const el = e.target.closest?.('[data-i]'); if (el && e.target.matches('[data-incoming]')) form.lines[+el.dataset.i]._open = e.target.open; }, true);
  linesBox.oninput = (e) => {
    const lineEl = e.target.closest('[data-i]'); if (!lineEl) return;
    const i = +lineEl.dataset.i, k = e.target.dataset.k, l = form.lines[i];
    if (e.target.closest('[data-incoming]')) { const it = byId.get(l.itemId); readIncoming(lineEl, l, it.topSize); updLine(i); totals(); return; }
    if (k === 'item') {
      const it = findItem(e.target.value);
      if (it && it.id !== l.itemId) {
        const cpm = Number(it.avgCostPerMeter || 0);
        Object.assign(l, { itemId: it.id, costPerMeter: cpm, costPerTop: effectiveTopPrice(cpm, 0, it.topSize), topManual: false, topNos: [], topLens: [], looseNo: '' });
        drawLines();
        linesBox.querySelector(`[data-i="${i}"] [data-k="tops"]`).focus();
        return;
      }
    } else if (k) {
      l[k] = numVal(e.target);
      const it = byId.get(l.itemId);
      if (k === 'costPerTop') l.topManual = true;
      if ((k === 'tops' || k === 'meters') && it) {
        // عدد التوب اتغير: الأرقام والأطوال اللي اتكتبت بتفضل للتوبات الأولى
        const t = Number(l.tops) || 0;
        l.topNos = (l.topNos || []).slice(0, t);
        l.topLens = (l.topLens || []).length ? [...l.topLens.slice(0, t), ...Array(Math.max(0, t - l.topLens.length)).fill(it.topSize)] : [];
        drawTops(i);
      }
      // نفس قاعدة البيع: تكلفة التوب بتمشي ورا تكلفة المتر إلا لو اتكتبت بإيد
      if (k === 'costPerMeter' && it && !l.topManual) {
        l.costPerTop = effectiveTopPrice(l.costPerMeter, 0, it.topSize);
        linesBox.querySelector(`[data-i="${i}"] [data-k="costPerTop"]`).value = l.costPerTop;
      }
    }
    updLine(i); totals();
  };
  linesBox.onclick = (e) => {
    if (e.target.dataset.del != null) { form.lines.splice(+e.target.dataset.del, 1); drawLines(); return; }
    if (e.target.dataset.newitem != null) {
      const el = e.target.closest('[data-i]'), nf = el.querySelector('[data-nif]');
      nf.hidden = false; e.target.hidden = true;
      // اللي اتكتب في خانة الصنف ومش لاقي صنف: بيتحط اسم مبدئي
      const typed = el.querySelector('[data-k="item"]').value.trim();
      if (typed && !nf.querySelector('[data-n="name"]').value) nf.querySelector('[data-n="name"]').value = typed;
      nf.querySelector('[data-n="code"]').focus();
      return;
    }
    if (e.target.dataset.nisave != null) {
      const i = +e.target.dataset.nisave, nf = e.target.closest('[data-nif]'), v = (k) => nf.querySelector(`[data-n="${k}"]`);
      busy(e.target, async () => {
        const data = { code: v('code').value.trim(), name: v('name').value.trim(), category: v('category').value.trim(), design: '', color: '', topSize: numVal(v('topSize')), pricePerMeter: numVal(v('pricePerMeter')), pricePerTop: 0, minStockMeters: 0, notes: '' };
        const nid = await saveItem(null, data);
        const it = await getOne('items', nid);
        store.items.push(it); byId.set(nid, it);
        root.querySelector('#itemsList').innerHTML = itemOptions();
        Object.assign(form.lines[i], { itemId: nid, costPerMeter: 0, costPerTop: 0, topManual: false, topNos: [], topLens: [], looseNo: '' });
        toast(`اتضاف الصنف ${it.code} — ${it.name}`);
        drawLines();
        linesBox.querySelector(`[data-i="${i}"] [data-k="tops"]`).focus();
      });
    }
  };
  root.querySelector('#addLine').onclick = () => {
    form.lines.push({ itemId: null, tops: 0, meters: 0, costPerMeter: 0, costPerTop: 0, lineDiscount: 0 });
    drawLines();
    linesBox.querySelector(`[data-i="${form.lines.length - 1}"] [data-k="item"]`).focus();
  };
  f.oninput = (e) => { if (!e.target.closest('#lines')) totals(); };
  root.querySelector('#payAll').onclick = () => { f.paid.value = buildPurchase({ ...current(), paid: 0 }, byId).total; totals(); };
  const collect = () => {
    if (form.lines.some((l) => !l.itemId)) throw new AppError('فيه بند من غير صنف — اختار الصنف من القايمة أو احذف البند');
    return buildPurchase(current(), byId);
  };
  const dr = root.querySelector('#draft');
  if (dr) dr.onclick = () => busy(dr, async () => { const nid = await savePurchaseDraft(draftId, collect()); toast('اتحفظت المسودة'); location.hash = `#/purchase/${nid}`; });
  const post = root.querySelector('#post');
  post.onclick = () => busy(post, async () => {
    const r = await postPurchase(draftId, collect(), { replacesId, warehouses: store.warehouses });
    toast(`اترحّلت فاتورة شراء رقم ${r.number}`);
    location.hash = `#/purchase/${r.id}`;
  });
  drawLines();
  if (!form.lines.length) root.querySelector('#addLine').click();
}
