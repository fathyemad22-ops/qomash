import { loadRefs, store, whName, itemsById } from '../lib/store.js';
import { addStockMove, recentMoves, availTops, stockForItem } from '../lib/db.js';
import { esc, busy, toast, numVal, today, AppError } from '../lib/ui.js';
import { exportSheet } from '../lib/excel.js';
import { formatQty, fmtNum, r2 } from '../lib/units.js';
import { incomingHtml, readIncoming, pickerHtml, pickerEvent, countText } from '../lib/topsui.js';
import { sortByNo } from '../lib/tops.js';

const types = [
  ['in', 'إضافة'], ['out', 'صرف'], ['adjust', 'جرد'], ['transfer', 'تحويل'], ['return', 'مرتجع'],
];
const typeLabel = Object.fromEntries(types);
const HINT = {
  in: 'توبات جديدة داخلة المخزن. لو ليها أرقام اكتبها، غير كده بتترقّم تلقائي',
  return: 'بضاعة راجعة من غير فاتورة. لو رقم التوب لسه موجود في المخزن، طوله بيزيد بنفس رقمه',
  out: 'صرف من المخزن (عيّنة، تالف…). اختار التوبات أو سيبها تلقائي',
  transfer: 'التحويل بالتوب الكامل: اختار أرقام التوبات أو اكتب عدد توبات كاملة',
  adjust: 'جرد توب: اكتب رقم التوب وطوله الفعلي. لو التوب مش موجود اكتب 0',
};

export const itemOptions = () => store.items.map((i) => `<option value="${esc(i.code)} — ${esc(i.name)}"></option>`).join('');
export const findItem = (text) => {
  const code = String(text).split(' — ')[0].trim().toLowerCase();
  return store.items.find((i) => i.code.toLowerCase() === code) || store.items.find((i) => i.name === String(text).trim());
};
// "توب 17، 18" من حركة مخزون
export const moveTopsText = (m) => (m.tops?.length ? `توب ${m.tops.map((t) => esc(t.no)).join('، ')}` : '');

let lastType = 'in';
export async function render(root) {
  await loadRefs('items', 'warehouses', 'settings');
  let type = lastType;
  const line = { tops: 0, meters: 0, topNos: [], topLens: [], cutFrom: '', looseNo: '' };
  let tops = null; // التوبات المتاحة للصنف (كل المخازن)
  const stockCache = new Map();
  const whOpts = (sel) => store.warehouses.map((w) => `<option value="${w.id}" ${w.id === sel ? 'selected' : ''}>${esc(w.name)}</option>`).join('');
  root.innerHTML = `
    <header class="page-head"><a class="btn" href="#/more">رجوع</a><h1>حركات المخزون</h1><a class="btn" href="#/tops">التوبات</a><button class="btn" id="xl">إكسل</button></header>
    <div class="seg" id="seg">${types.map(([k, l]) => `<button type="button" data-t="${k}" class="${k === type ? 'on' : ''}">${l}</button>`).join('')}</div>
    <form class="card form" id="f">
      <div class="muted" id="hint"></div>
      <label>الصنف<input name="item" list="itemsList" placeholder="اكتب الكود أو الاسم" autocomplete="off"></label>
      <datalist id="itemsList">${itemOptions()}</datalist>
      <div class="muted" id="avail"></div>
      <div class="grid2">
        <label><span id="whLbl">المخزن</span><select name="wh">${whOpts('main')}</select></label>
        <label id="toWrap" hidden>إلى مخزن<select name="toWh">${whOpts(store.warehouses[1]?.id)}</select></label>
      </div>
      <div class="grid2" id="qtyWrap">
        <label>توب<input name="tops" inputmode="numeric" placeholder="0"></label>
        <label id="metersWrap">متر<input name="meters" inputmode="decimal" placeholder="0.00"></label>
      </div>
      <div class="grid2" id="adjWrap" hidden>
        <label>رقم التوب<input name="topNo" list="topNosList" autocomplete="off"></label>
        <label>الطول الفعلي (متر)<input name="actualLength" inputmode="decimal" placeholder="0 لو مش موجود"></label>
      </div>
      <datalist id="topNosList"></datalist>
      <div class="muted" id="conv"></div>
      <div id="topsBox"></div>
      <label id="costWrap">تكلفة المتر (اختياري)<input name="cost" inputmode="decimal" placeholder="0.00"></label>
      <div class="grid2">
        <label>رقم المستند<input name="docNo"></label>
        <label>التاريخ<input type="date" name="date" value="${today()}"></label>
      </div>
      <label><span id="noteLbl">السبب / ملاحظة</span><input name="note"></label>
      <button class="btn primary big" id="save">تسجيل الحركة</button>
    </form>
    <h2>آخر الحركات</h2>
    <div id="moves" class="list"></div>`;
  const f = root.querySelector('#f');
  const box = root.querySelector('#topsBox');
  const isIn = () => type === 'in' || type === 'return';
  const availHere = () => (tops || []).filter((t) => t.warehouseId === f.wh.value).map((t) => ({ ...t, no: String(t.no), length: Number(t.length) }));
  const drawTops = (focusQ = false) => {
    const it = findItem(f.item.value);
    if (!it || type === 'adjust') { box.innerHTML = ''; return; }
    if (isIn()) box.innerHTML = incomingHtml(line, it.topSize);
    else box.innerHTML = tops ? pickerHtml(line, availHere(), it.topSize, { wholeOnly: type === 'transfer' }) : '';
    if (focusQ) { const q = box.querySelector('[data-q]'); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }
  };
  const upd = () => {
    const it = findItem(f.item.value);
    const av = it ? stockCache.get(`${it.id}__${f.wh.value}`) : null;
    root.querySelector('#avail').textContent = it ? `المتاح في ${whName(f.wh.value)}: ${av == null || !tops ? '…' : !availHere().length && av > 0 ? `${formatQty(av, it.topSize)} (لسه متقسمش توبات)` : countText(availHere(), it.topSize)}` : '';
    const here = availHere().sort(sortByNo);
    root.querySelector('#topNosList').innerHTML = here.map((t) => `<option value="${esc(t.no)}">${fmtNum(t.length)} م</option>`).join('');
    let conv = '';
    if (it && type === 'adjust') {
      const t = here.find((x) => x.no === f.topNo.value.trim());
      conv = f.topNo.value.trim() ? (t ? `المسجّل: ${fmtNum(t.length)} متر` : 'الرقم ده مش في المخزن ده') : '';
    } else if (it) {
      const lens = (line.topNos || []).length && !isIn() ? line.topLens : isIn() && (line.topLens || []).length ? line.topLens : null;
      const m = r2((lens ? lens.reduce((a, x) => a + Number(x), 0) : (Number(line.tops) || 0) * it.topSize) + (type === 'transfer' ? 0 : Number(line.meters) || 0));
      conv = m ? `= ${fmtNum(m)} متر` : '';
    }
    root.querySelector('#conv').textContent = conv;
  };
  const sync = () => {
    root.querySelectorAll('#seg button').forEach((b) => b.classList.toggle('on', b.dataset.t === type));
    root.querySelector('#hint').textContent = HINT[type];
    root.querySelector('#toWrap').hidden = type !== 'transfer';
    root.querySelector('#costWrap').hidden = type !== 'in';
    root.querySelector('#qtyWrap').hidden = type === 'adjust';
    root.querySelector('#metersWrap').hidden = type === 'transfer';
    root.querySelector('#adjWrap').hidden = type !== 'adjust';
    root.querySelector('#whLbl').textContent = type === 'transfer' ? 'من مخزن' : 'المخزن';
    root.querySelector('#noteLbl').textContent = type === 'out' || type === 'adjust' ? 'السبب (مطلوب)' : 'السبب / ملاحظة';
    Object.assign(line, { topNos: [], topLens: [], cutFrom: '', looseNo: '' });
    drawTops(); upd();
  };
  let loadedId = null;
  const loadItem = async () => {
    const it = findItem(f.item.value);
    if (it && it.id === loadedId) return; // نفس الصنف (change تاني عند الخروج من الخانة) — متعيدش الرسم عشان الضغطة متضيعش
    loadedId = it?.id || null;
    tops = null; drawTops(); upd();
    if (!it) return;
    const [ts, st] = await Promise.all([availTops(it.id), stockForItem(it.id)]);
    if (findItem(f.item.value)?.id !== it.id) return;
    tops = ts;
    store.warehouses.forEach((w) => stockCache.set(`${it.id}__${w.id}`, 0));
    st.forEach((s0) => stockCache.set(`${s0.itemId}__${s0.warehouseId}`, s0.qtyMeters));
    drawTops(); upd();
  };
  root.querySelector('#seg').onclick = (e) => { if (e.target.dataset.t) { type = lastType = e.target.dataset.t; sync(); } };
  f.item.onchange = loadItem;
  f.wh.onchange = () => { Object.assign(line, { topNos: [], topLens: [], cutFrom: '' }); drawTops(); upd(); };
  f.topNo.oninput = upd;
  f.tops.oninput = () => {
    line.tops = numVal(f.tops);
    if (!isIn()) { line.topNos = []; line.topLens = []; } else { line.topNos = (line.topNos || []).slice(0, line.tops); line.topLens = (line.topLens || []).length ? line.topLens.slice(0, line.tops) : []; }
    drawTops(); upd();
  };
  f.meters.oninput = () => { line.meters = numVal(f.meters); drawTops(); upd(); };
  const onBox = (e) => {
    const it = findItem(f.item.value);
    if (!it) return;
    if (isIn()) { if (e.type === 'input') { readIncoming(box, line, it.topSize); upd(); } return; }
    const r = pickerEvent(e, line, availHere());
    if (!r) return;
    if (r === 'pick') f.tops.value = line.tops || '';
    drawTops(r === 'q'); upd();
  };
  box.oninput = onBox; box.onclick = onBox; box.onchange = onBox;
  f.onsubmit = (e) => {
    e.preventDefault();
    busy(root.querySelector('#save'), async () => {
      const it = findItem(f.item.value);
      if (!it) throw new AppError('اختار صنف من القايمة');
      if (isIn()) readIncoming(box, line, it.topSize);
      const r = await addStockMove({ type, itemId: it.id, warehouseId: f.wh.value, toWarehouseId: f.toWh.value, tops: numVal(f.tops), meters: type === 'transfer' ? 0 : numVal(f.meters),
        topNos: line.topNos, topLens: line.topLens, looseNo: line.looseNo, cutFrom: line.cutFrom, topNo: f.topNo.value, actualLength: f.actualLength.value.trim() === '' ? '' : numVal(f.actualLength),
        costPerMeter: numVal(f.cost), note: f.note.value.trim(), docNo: f.docNo.value.trim(), date: f.date.value, warehouses: store.warehouses });
      toast(`اتسجلت حركة ${typeLabel[type]}${r?.tops?.length ? ` · توب ${r.tops.join('، ')}` : ''}`);
      await render(root);
    });
  };
  sync();
  const byId = itemsById();
  const moves = await recentMoves(50);
  root.querySelector('#xl').onclick = (e) => busy(e.target, () => exportSheet(`آخر حركات المخزون ${today()}`, 'حركات المخزون',
    ['التاريخ', 'الكود', 'الصنف', 'النوع', 'المخزن', 'الكمية (متر)', 'أرقام التوب', 'رقم المستند', 'ملاحظة'],
    moves.map((m) => [m.date, byId.get(m.itemId)?.code || '', byId.get(m.itemId)?.name || '', typeLabel[m.type] || m.type, whName(m.warehouseId), m.qtyMeters, (m.tops || []).map((t) => t.no).join(' '), m.docNo || '', m.note || ''])));
  root.querySelector('#moves').innerHTML = moves.map((m) => {
    const it = byId.get(m.itemId);
    return `<div class="row-card"><div class="row-top"><b>${esc(it?.name || '؟')}</b><span class="${m.qtyMeters < 0 ? 'bad' : 'good'}" dir="ltr">${m.qtyMeters > 0 ? '+' : ''}${fmtNum(m.qtyMeters)} م</span></div>
      <div class="row-sub"><bdi dir="ltr">${m.date}</bdi> · ${typeLabel[m.type] || m.type} · ${esc(whName(m.warehouseId))}${m.docNo ? ` · مستند ${esc(m.docNo)}` : ''} ${m.note ? `· ${esc(m.note)}` : ''}</div>
      ${m.tops?.length ? `<div class="top-nos">${moveTopsText(m)}</div>` : ''}</div>`;
  }).join('') || '<div class="empty">مفيش حركات لسه</div>';
}
