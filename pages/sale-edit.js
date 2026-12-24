import { ACCOUNT_TYPES } from '../lib/accounts.js';
import { loadRefs, store, itemsById, whName, accountOptions, pickAccount } from '../lib/store.js';
import { buildInvoice, saveDraft, postInvoice, getOne, listAll, quickAddCustomer, stockForItem, availTops, getSalesDiscountCap } from '../lib/db.js';
import { listSetting } from '../lib/lists.js';
import { pickerHtml, pickerEvent, remnantPrice, qtySumText, countText } from '../lib/topsui.js';
import { esc, busy, toast, numVal, today, AppError } from '../lib/ui.js';
import { calcLine, calcInvoice, fmtMoney, formatQty, effectiveTopPrice } from '../lib/units.js';
import { itemOptions, findItem } from './stock.js';
import { can, me } from '../lib/perms.js';
import { postWithPolicy } from '../lib/policyui.js';

export const methods = ACCOUNT_TYPES; // أنواع الحسابات (الطرق)

export async function render(root, [id]) {
  await loadRefs();
  await loadRefs('settings', 'accounts');
  let src = null, replacesId = null, draftId = null;
  if (id) {
    src = await getOne('salesInvoices', id);
    if (!src) { root.innerHTML = '<div class="card error">الفاتورة مش موجودة</div>'; return; }
    if (src.status === 'cancelled') { root.innerHTML = '<div class="card error">الفاتورة ملغية ومينفعش تتعدل</div>'; return; }
    if (src.status === 'posted') {
      if (!can('sales.cancel')) { root.innerHTML = '<div class="card error">تعديل فاتورة مرحّلة مسموح للمدير والمحاسب بس</div>'; return; }
      replacesId = id;
    } else draftId = id;
  }
  const byId = itemsById();
  const grades = listSetting(store.settings, 'lineGrades');
  // آخر سعر خده العميل في الصنف: من فواتيره المرحّلة (من غير الفاتورة اللي بتتعدل)
  const sales = (await listAll('salesInvoices')).filter((x) => x.status === 'posted' && x.id !== replacesId);
  const lastPrice = (customerId, itemId) => {
    if (!customerId || customerId === 'cash' || !itemId) return null;
    let best = null;
    for (const x of sales) {
      if (x.customerId !== customerId) continue;
      const l = x.lines.find((y) => y.itemId === itemId); if (!l) continue;
      const k = `${x.date}|${x.postedAt || ''}`;
      if (!best || k > best.k) best = { k, ppm: l.pricePerMeter, ppt: l.pricePerTop, number: x.number, date: x.date };
    }
    return best;
  };
  const form = src ? {
    date: src.date, customerId: src.customerId, warehouseId: src.warehouseId, invoiceDiscount: src.invoiceDiscount, taxRate: src.taxRate || 0,
    paid: src.paid, payMethod: src.payMethod || 'cash', payAccount: src.payAccount || src.payMethod || 'cash', note: src.note || '', createdAt: src.createdAt,
    lines: src.lines.map((l) => ({ itemId: l.itemId, tops: l.tops || 0, meters: l.meters || 0, pricePerMeter: l.pricePerMeter, pricePerTop: l.pricePerTop, lineDiscount: l.lineDiscount, topNos: l.topNos || [], topLens: l.topLens || [], cutFrom: l.cutFrom || '', grade: l.grade || '' })),
    extras: (src.extras || []).map((e) => ({ ...e })), shipping: src.shipping || 0,
  } : { extras: [], shipping: 0, date: today(), customerId: new URLSearchParams(location.hash.split('?')[1] || '').get('c') || 'cash', warehouseId: 'main', invoiceDiscount: 0, taxRate: 0, paid: 0, payMethod: 'cash', payAccount: 'cash', note: '', lines: [] };
  const stockCache = new Map();
  // التوبات المتاحة لكل صنف (+ توبات الفاتورة الأصلية في التعديل لأنها هترجع المخزن)
  const topsCache = new Map();
  const restore = replacesId ? src.lines.flatMap((l) => (l.picks || []).map((p) => ({ itemId: l.itemId, no: String(p.no), take: Number(p.take) }))) : [];
  const availFor = (itemId) => {
    const all = topsCache.get(itemId);
    if (!all) return null;
    const wh = f.warehouseId.value;
    const list = all.filter((t) => t.warehouseId === wh).map((t) => ({ ...t, no: String(t.no), length: Number(t.length) }));
    if (replacesId && src.warehouseId === wh) for (const r of restore.filter((x) => x.itemId === itemId)) {
      const cur = all.find((t) => String(t.no) === r.no);
      if (cur && cur.warehouseId !== wh) continue;
      const t = list.find((x) => x.no === r.no);
      if (t) t.length = Math.round((t.length + r.take) * 100) / 100; else list.push({ no: r.no, length: r.take, warehouseId: wh, pricePerMeter: null });
    }
    return list;
  };
  const custOpts = () => store.customers.map((c) => `<option value="${c.id}" ${c.id === form.customerId ? 'selected' : ''}>${esc(c.name)}${c.phone ? ` · ${esc(c.phone)}` : ''}</option>`).join('');

  root.innerHTML = `
    <header class="page-head"><a class="btn" href="${id ? `#/sale/${id}` : '#/sales'}">رجوع</a>
      <h1>${replacesId ? `تعديل فاتورة ${src.number}` : draftId ? 'مسودة فاتورة' : 'فاتورة بيع'}</h1></header>
    ${replacesId ? '<div class="card warn">التعديل هيلغي الفاتورة الأصلية ويعكس أثرها في المخزون والحساب، ويرحّل فاتورة جديدة برقم جديد</div>' : ''}
    <form id="f" class="form">
      <div class="card">
        <div class="grid2">
          <label>العميل<select name="customerId">${custOpts()}</select></label>
          <label>التاريخ<input type="date" name="date" value="${form.date}"></label>
        </div>
        ${can('customers.add') ? '<button type="button" class="btn link" id="addCust">+ عميل جديد</button>' : ''}
        <div id="custForm" hidden class="grid2">
          <label>اسم العميل<input id="cName"></label><label>الموبايل<input id="cPhone" inputmode="tel" dir="ltr"></label>
          <button type="button" class="btn" id="cSave">حفظ العميل</button>
        </div>
        <label ${store.warehouses.length < 2 ? 'hidden' : ''}>المخزن<select name="warehouseId">${store.warehouses.map((w) => `<option value="${w.id}" ${w.id === form.warehouseId ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}</select></label>
      </div>
      <datalist id="itemsList">${itemOptions()}</datalist>
      <div id="lines"></div>
      <button type="button" class="btn big wide" id="addLine">+ بند</button>
      <div id="extras"></div>
      <button type="button" class="btn wide" id="addExtra">+ سطر كتابة حرة (من غير صنف)</button>
      <div class="card">
        <div class="grid2">
          <label>خصم إجمالي<input name="invoiceDiscount" inputmode="decimal" value="${form.invoiceDiscount || ''}" placeholder="0"></label>
          ${me.role === 'sales' ? `<small class="muted">أقصى خصم مسموح ليك ${getSalesDiscountCap()}% (على البند وعلى إجمالي الفاتورة).</small>` : ''}
          <label>ضريبة %<input name="taxRate" inputmode="decimal" value="${form.taxRate || ''}" placeholder="0"></label>
          <label>شحن / مشال<input name="shipping" inputmode="decimal" value="${form.shipping || ''}" placeholder="0"></label>
        </div>
        <div class="totals" id="totals"></div>
        <div class="grid2">
          <label>المدفوع<input name="paid" inputmode="decimal" value="${form.paid || ''}" placeholder="0"></label>
          <label>طريقة الدفع<select name="payMethod">${accountOptions(form.payAccount || form.payMethod)}</select></label>
        </div>
        <button type="button" class="btn link" id="payAll">دفع الإجمالي كله</button>
        <label>ملاحظة<input name="note" value="${esc(form.note)}"></label>
      </div>
      <div class="actions sticky">
        ${replacesId ? '' : '<button type="button" class="btn big" id="draft">حفظ مسودة</button>'}
        <button type="button" class="btn primary big post-btn" id="post" ${can('sales.post') ? '' : 'hidden'}>${replacesId ? 'ترحيل التعديل' : 'ترحيل'}</button>
      </div>
    </form>`;
  const f = root.querySelector('#f');
  const linesBox = root.querySelector('#lines');

  const lineHtml = (l, i) => {
    const it = byId.get(l.itemId);
    return `<div class="card line" data-i="${i}">
      <div class="row-top"><b>بند ${i + 1}</b><button type="button" class="btn small danger" data-del="${i}">حذف البند</button></div>
      <label>الصنف<input data-k="item" list="itemsList" value="${it ? `${esc(it.code)} — ${esc(it.name)}` : ''}" placeholder="اكتب الكود أو الاسم" autocomplete="off"></label>
      <div class="muted" data-avail></div>
      <div class="grid2">
        <label>توب${it ? ` (${it.topSize} م)` : ''}<input data-k="tops" inputmode="numeric" value="${l.tops || ''}" placeholder="0"></label>
        <label>متر<input data-k="meters" inputmode="decimal" value="${l.meters || ''}" placeholder="0.00"></label>
      </div>
      <div class="qty-sum" data-qty></div>
      <div class="grid2">
        <label>سعر المتر<input data-k="pricePerMeter" inputmode="decimal" value="${it ? l.pricePerMeter : ''}"></label>
        <label>سعر التوب<input data-k="pricePerTop" inputmode="decimal" value="${it ? l.pricePerTop : ''}"></label>
        <label>خصم البند<input data-k="lineDiscount" inputmode="decimal" value="${l.lineDiscount || ''}" placeholder="0"></label>
        <label>الدرجة<select data-k="grade"><option value="">—</option>${grades.concat(l.grade && !grades.includes(l.grade) ? [l.grade] : []).map((g) => `<option ${g === l.grade ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select></label>
        <div class="line-total" data-total></div>
      </div>
      <div class="muted" data-last></div>
      <div data-tops></div>
    </div>`;
  };
  const extrasBox = root.querySelector('#extras');
  const drawExtras = () => {
    extrasBox.innerHTML = form.extras.map((e, j) => `<div class="card line" data-j="${j}">
      <div class="row-top"><b>سطر حر ${j + 1}</b><button type="button" class="btn small danger" data-xdel="${j}">حذف</button></div>
      <div class="grid2"><label>البيان<input data-x="text" value="${esc(e.text || '')}" placeholder="مثال: قص وتغليف"></label><label>المبلغ<input data-x="amount" inputmode="decimal" value="${e.amount || ''}" placeholder="0"></label></div>
    </div>`).join('');
  };
  extrasBox.oninput = (e) => { const el = e.target.closest('[data-j]'); if (!el || !e.target.dataset.x) return; const x = form.extras[+el.dataset.j]; x[e.target.dataset.x] = e.target.dataset.x === 'amount' ? numVal(e.target) : e.target.value; totals(); };
  extrasBox.onclick = (e) => { if (e.target.dataset.xdel != null) { form.extras.splice(+e.target.dataset.xdel, 1); drawExtras(); totals(); } };
  const drawLines = () => { linesBox.innerHTML = form.lines.map(lineHtml).join(''); form.lines.forEach((_, i) => { updLine(i); drawPicker(i); }); totals(); };
  const drawPicker = (i, focusQ = false) => {
    const l = form.lines[i], el = linesBox.querySelector(`[data-i="${i}"] [data-tops]`), it = byId.get(l?.itemId);
    if (!el) return;
    const avail = it ? availFor(it.id) : null;
    el.innerHTML = avail ? pickerHtml(l, avail, it.topSize) : '';
    if (focusQ) { const q = el.querySelector('[data-q]'); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }
  };
  const onPicker = (e) => {
    const lineEl = e.target.closest('[data-i]'); if (!lineEl) return false;
    const i = +lineEl.dataset.i, l = form.lines[i], it = byId.get(l.itemId);
    const avail = it && availFor(it.id);
    if (!avail) return false;
    const r = pickerEvent(e, l, avail);
    if (!r) return false;
    if (r === 'pick' || r === 'cut') {
      lineEl.querySelector('[data-k="tops"]').value = l.tops || '';
      // سعر الفضلة لو متسجل
      const rp = remnantPrice(l, avail);
      if (rp != null) {
        l.pricePerMeter = rp; lineEl.querySelector('[data-k="pricePerMeter"]').value = rp;
        if (!(Number(it.pricePerTop) > 0)) { l.pricePerTop = effectiveTopPrice(rp, 0, it.topSize); lineEl.querySelector('[data-k="pricePerTop"]').value = l.pricePerTop; }
      }
    }
    drawPicker(i, r === 'q');
    updLine(i); totals();
    return true;
  };
  const updLine = (i) => {
    const l = form.lines[i], el = linesBox.querySelector(`[data-i="${i}"]`), it = byId.get(l.itemId);
    if (!it) { el.querySelector('[data-total]').textContent = ''; el.querySelector('[data-avail]').textContent = ''; el.querySelector('[data-qty]').textContent = ''; return; }
    const picked = (l.topNos || []).length;
    const c = calcLine({ ...l, tops: picked || l.tops, topSize: it.topSize, topLens: picked ? l.topLens : null });
    el.querySelector('[data-qty]').textContent = qtySumText(c.tops, c.meters, c.qtyMeters);
    el.querySelector('[data-total]').innerHTML = `<small>إجمالي البند</small><b>${fmtMoney(c.lineTotal)} ج</b>`;
    const lp = lastPrice(f.customerId.value, it.id);
    el.querySelector('[data-last]').innerHTML = lp ? `آخر سعر خده العميل: <b>${fmtMoney(lp.ppm)}</b> للمتر${lp.ppt ? ` · ${fmtMoney(lp.ppt)} للتوب` : ''} (فاتورة ${lp.number} · <bdi dir="ltr">${lp.date}</bdi>)${Math.abs(lp.ppm - Number(l.pricePerMeter)) > 0.004 || (lp.ppt && Math.abs(lp.ppt - Number(l.pricePerTop)) > 0.004) ? ` <button type="button" class="btn small" data-uselast="${i}">استخدمه</button>` : ' ✓'}` : '';
    const key = `${it.id}__${f.warehouseId.value}`;
    const av = stockCache.has(key) ? stockCache.get(key) : null;
    const tl = availFor(it.id);
    // العدّ من التوبات نفسها (نفس مصدر قايمة الاختيار). رصيد قديم لسه متقسمش توبات بيظهر بالأمتار
    el.querySelector('[data-avail]').textContent = av == null || !tl ? '' : `المتاح في ${whName(f.warehouseId.value)}: ${!tl.length && av > 0 ? `${formatQty(av, it.topSize)} (لسه متقسمش توبات)` : countText(tl, it.topSize)}`;
    if (av == null && !stockCache.has(`${it.id}__loaded`)) {
      stockCache.set(`${it.id}__loaded`, 1);
      availTops(it.id).then((rows) => { topsCache.set(it.id, rows); drawPicker(i); updLine(i); }).catch(() => {});
      stockForItem(it.id).then((rows) => { rows.forEach((s) => stockCache.set(`${s.itemId}__${s.warehouseId}`, s.qtyMeters)); store.warehouses.forEach((w) => { if (!stockCache.has(`${it.id}__${w.id}`)) stockCache.set(`${it.id}__${w.id}`, 0); }); updLine(i); }).catch(() => {});
    }
  };
  const current = () => ({
    ...form, date: f.date.value, customerId: f.customerId.value, customerName: store.customers.find((c) => c.id === f.customerId.value)?.name || '',
    warehouseId: f.warehouseId.value, invoiceDiscount: numVal(f.invoiceDiscount), taxRate: numVal(f.taxRate), shipping: numVal(f.shipping), paid: numVal(f.paid), payMethod: pickAccount(f.payMethod.value).method, payAccount: pickAccount(f.payMethod.value).accountId, note: f.note.value.trim(),
  });
  const totals = () => {
    const inv = buildInvoice(current(), byId);
    root.querySelector('#totals').innerHTML = `
      <div class="kv"><span>إجمالي البنود</span><span>${fmtMoney(inv.subtotal)}</span></div>
      ${inv.extras.length ? `<div class="kv"><span>منها سطور حرة</span><span>${fmtMoney(inv.extras.reduce((a, e) => a + Math.round(e.amount * 100), 0) / 100)}</span></div>` : ''}
      ${inv.tax ? `<div class="kv"><span>الضريبة</span><span>${fmtMoney(inv.tax)}</span></div>` : ''}
      ${inv.shipping ? `<div class="kv"><span>شحن / مشال</span><span>${fmtMoney(inv.shipping)}</span></div>` : ''}
      <div class="kv total"><span>الإجمالي</span><span>${fmtMoney(inv.total)} ج</span></div>
      <div class="kv"><span>المتبقي</span><span class="${inv.remaining > 0 ? 'bad' : ''}">${fmtMoney(inv.remaining)} ج</span></div>`;
  };

  linesBox.oninput = (e) => {
    if (onPicker(e)) return;
    const lineEl = e.target.closest('[data-i]'); if (!lineEl) return;
    const i = +lineEl.dataset.i, k = e.target.dataset.k, l = form.lines[i];
    if (k === 'item') {
      const it = findItem(e.target.value);
      if (it && it.id !== l.itemId) {
        Object.assign(l, { itemId: it.id, pricePerMeter: it.pricePerMeter, pricePerTop: effectiveTopPrice(it.pricePerMeter, it.pricePerTop, it.topSize), topNos: [], topLens: [], cutFrom: '' });
        drawLines();
        linesBox.querySelector(`[data-i="${i}"] [data-k="tops"]`).focus();
        return;
      }
    } else if (k === 'grade') {
      l.grade = e.target.value; return;
    } else if (k) {
      l[k] = numVal(e.target);
      // كتابة عدد التوب بإيدك = اختيار تلقائي بالطول الافتراضي
      if (k === 'tops' && (l.topNos || []).length) { l.topNos = []; l.topLens = []; drawPicker(i); }
      if (k === 'meters') drawPicker(i);
      // (أ) لو الصنف مالوش سعر توب متسجل، سعر التوب بيمشي ورا سعر المتر تلقائي
      const it = byId.get(l.itemId);
      if (k === 'pricePerMeter' && it && !(Number(it.pricePerTop) > 0)) {
        l.pricePerTop = effectiveTopPrice(l.pricePerMeter, 0, it.topSize);
        linesBox.querySelector(`[data-i="${i}"] [data-k="pricePerTop"]`).value = l.pricePerTop;
      }
    }
    updLine(i); totals();
  };
  linesBox.onchange = (e) => { onPicker(e); };
  linesBox.onclick = (e) => {
    if (onPicker(e)) return;
    if (e.target.dataset.del != null) { form.lines.splice(+e.target.dataset.del, 1); drawLines(); return; }
    if (e.target.dataset.uselast != null) {
      const i = +e.target.dataset.uselast, l = form.lines[i], lp = lastPrice(f.customerId.value, l.itemId);
      if (!lp) return;
      l.pricePerMeter = lp.ppm; if (lp.ppt) l.pricePerTop = lp.ppt;
      const el = linesBox.querySelector(`[data-i="${i}"]`);
      el.querySelector('[data-k="pricePerMeter"]').value = l.pricePerMeter; el.querySelector('[data-k="pricePerTop"]').value = l.pricePerTop;
      updLine(i); totals();
    }
  };
  root.querySelector('#addLine').onclick = () => {
    form.lines.push({ itemId: null, tops: 0, meters: 0, pricePerMeter: 0, pricePerTop: 0, lineDiscount: 0, topNos: [], topLens: [], cutFrom: '' });
    drawLines();
    linesBox.querySelector(`[data-i="${form.lines.length - 1}"] [data-k="item"]`).focus();
  };
  f.oninput = (e) => { if (!e.target.closest('#lines')) totals(); };
  f.warehouseId.onchange = drawLines;
  f.customerId.onchange = () => form.lines.forEach((_, i) => updLine(i)); // آخر سعر بيتغير مع العميل
  root.querySelector('#addExtra').onclick = () => { form.extras.push({ text: '', amount: 0 }); drawExtras(); extrasBox.querySelector(`[data-j="${form.extras.length - 1}"] [data-x="text"]`).focus(); };
  root.querySelector('#payAll').onclick = () => { f.paid.value = buildInvoice({ ...current(), paid: 0 }, byId).total; totals(); };
  if (root.querySelector('#addCust')) root.querySelector('#addCust').onclick = () => { root.querySelector('#custForm').hidden = false; root.querySelector('#cName').focus(); };
  root.querySelector('#cSave').onclick = (e) => busy(e.target, async () => {
    const c = await quickAddCustomer(root.querySelector('#cName').value, root.querySelector('#cPhone').value);
    store.customers.push(c); form.customerId = c.id;
    f.customerId.innerHTML = custOpts(); f.customerId.value = c.id;
    root.querySelector('#custForm').hidden = true;
    toast(`اتضاف العميل ${c.name}`);
  });

  const collect = () => {
    if (form.lines.some((l) => !l.itemId)) throw new AppError('فيه بند من غير صنف — اختار الصنف من القايمة أو احذف البند');
    return buildInvoice(current(), byId);
  };
  const dr = root.querySelector('#draft');
  if (dr) dr.onclick = () => busy(dr, async () => {
    const newId = await saveDraft(draftId, collect());
    toast('اتحفظت المسودة');
    location.hash = `#/sale/${newId}`;
  });
  const post = root.querySelector('#post');
  post.onclick = () => busy(post, async () => {
    const inv = collect();
    const r = await postWithPolicy((override) => postInvoice(draftId, inv, { replacesId, warehouses: store.warehouses, override }));
    toast(`اترحّلت فاتورة رقم ${r.number}`);
    location.hash = `#/sale/${r.id}`;
  });

  drawExtras();
  drawLines();
  if (!form.lines.length) root.querySelector('#addLine').click();
}
