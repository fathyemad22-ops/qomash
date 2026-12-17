import { loadRefs, store, whName, itemsById } from '../lib/store.js';
import { findTopsByNo, topHistory, setTopPrice, listTopsAvailable } from '../lib/db.js';
import { esc, busy, toast } from '../lib/ui.js';
import { fmtNum, fmtMoney } from '../lib/units.js';
import { isRemnant, sortByNo, topKind } from '../lib/tops.js';
import { remnantLimit } from '../lib/topsui.js';
import { can } from '../lib/perms.js';
import { exportSheet } from '../lib/excel.js';
import { itemOptions, findItem, moveTopsText } from './stock.js';

const STATUS = { available: 'في المخزن', sold: 'اتباع', cancelled: 'اتلغى (فاتورة شراء اتلغت)', lost: 'مش موجود (جرد)' };
const TYPE = { in: 'دخول', out: 'خروج', adjust: 'جرد', transfer: 'تحويل', return: 'مرتجع' };

export async function render(root) {
  await loadRefs('items', 'warehouses', 'settings');
  const byId = itemsById();
  const all = await listTopsAvailable();
  const limit = remnantLimit();
  const qs = new URLSearchParams(location.hash.split('?')[1] || '');
  root.innerHTML = `
    <header class="page-head"><a class="btn" href="#/more">رجوع</a><h1>التوبات والفضلات</h1><button class="btn" id="xl">إكسل</button></header>
    <form class="card form" id="sf"><label>دوّر برقم التوب<input id="no" inputmode="search" autocomplete="off" placeholder="مثلاً 17" value="${esc(qs.get('no') || '')}"></label>
      <button class="btn primary" id="go">بحث</button></form>
    <div id="found"></div>
    <div class="card form">
      <div class="grid2">
        <label>الصنف<input id="item" list="itemsList" placeholder="كل الأصناف" autocomplete="off" value="${esc(qs.get('item') ? (() => { const it = byId.get(qs.get('item')); return it ? `${it.code} — ${it.name}` : ''; })() : '')}"></label>
        <label ${store.warehouses.length < 2 ? 'hidden' : ''}>المخزن<select id="wh"><option value="">كل المخازن</option>${store.warehouses.map((w) => `<option value="${w.id}">${esc(w.name)}</option>`).join('')}</select></label>
      </div>
      <datalist id="itemsList">${itemOptions()}</datalist>
      <div class="seg" id="kind"><button type="button" data-k="" class="on">الكل</button><button type="button" data-k="full">كامل</button><button type="button" data-k="cut">مقطوع</button><button type="button" data-k="rem">فضلات (أقل من ${fmtNum(limit)} م)</button></div>
    </div>
    <div id="list"></div>`;
  let kind = '';
  const kindOf = (t) => topKind(t.length, byId.get(t.itemId)?.topSize, limit);
  const rowHtml = (t, showItem = false) => {
    const it = byId.get(t.itemId), rem = t.status === 'available' && isRemnant(t.length, limit);
    return `<div class="row-card" data-top="${esc(t.itemId)}|${esc(t.no)}">
      <div class="row-top"><b>توب ${esc(t.no)}</b><span>${t.status === 'available' ? `${fmtNum(t.length)} م` : `<span class="muted">${STATUS[t.status] || t.status}</span>`}</span></div>
      <div class="row-sub">${showItem ? `${esc(it?.name || '؟')} (${esc(it?.code || '')}) · ` : ''}${t.status === 'available' ? esc(whName(t.warehouseId)) : ''}${t.initialLength ? ` · دخل ${fmtNum(t.initialLength)} م` : ''}${rem ? ' · <span class="chip">فضلة</span>' : ''}${rem && t.pricePerMeter != null ? ` · سعرها ${fmtMoney(t.pricePerMeter)} ج/م` : ''}</div>
      <div class="actions">${rem && can('items.edit') ? `<button type="button" class="btn small" data-price>سعر الفضلة</button>` : ''}<button type="button" class="btn small" data-hist>الحركات</button></div>
      <div data-histbox></div></div>`;
  };
  const filtered = () => {
    const it = findItem(root.querySelector('#item').value), wh = root.querySelector('#wh').value;
    return all.filter((t) => (!it || t.itemId === it.id) && (!wh || t.warehouseId === wh) && (!kind || kindOf(t) === kind));
  };
  const draw = () => {
    const rows = filtered();
    const groups = new Map();
    for (const t of rows) { if (!groups.has(t.itemId)) groups.set(t.itemId, []); groups.get(t.itemId).push(t); }
    root.querySelector('#list').innerHTML = groups.size ? [...groups].sort((a, b) => (byId.get(a[0])?.code || '').localeCompare(byId.get(b[0])?.code || '', 'ar')).map(([itemId, ts]) => {
      const it = byId.get(itemId), sum = ts.reduce((a, t) => a + Number(t.length), 0);
      return `<div class="tops-group"><h3>${esc(it?.name || '؟')} <span class="code">${esc(it?.code || '')}</span> <small class="muted">${ts.length} توب · ${fmtNum(sum)} م</small></h3>
        <div class="list">${ts.sort(sortByNo).map((t) => rowHtml(t)).join('')}</div></div>`;
    }).join('') : '<div class="empty">مفيش توبات مطابقة</div>';
  };
  root.querySelector('#kind').onclick = (e) => { const b = e.target.closest('[data-k]'); if (!b) return; kind = b.dataset.k; root.querySelectorAll('#kind button').forEach((x) => x.classList.toggle('on', x === b)); draw(); };
  root.querySelector('#item').oninput = draw; root.querySelector('#wh').onchange = draw;
  const search = async () => {
    const no = root.querySelector('#no').value.trim();
    const box = root.querySelector('#found');
    if (!no) { box.innerHTML = ''; return; }
    const res = await findTopsByNo(no);
    box.innerHTML = `<div class="card"><h2>نتيجة البحث عن توب ${esc(no)}</h2>${res.length ? `<div class="list">${res.map((t) => rowHtml(t, true)).join('')}</div>` : '<p class="muted">مفيش توب بالرقم ده</p>'}</div>`;
  };
  root.querySelector('#sf').onsubmit = (e) => { e.preventDefault(); busy(root.querySelector('#go'), search); };
  root.onclick = (e) => {
    const card = e.target.closest('[data-top]');
    if (!card) return;
    const [itemId, no] = card.dataset.top.split('|');
    if (e.target.closest('[data-price]')) {
      const t = all.find((x) => x.itemId === itemId && String(x.no) === no);
      const v = prompt(`سعر المتر للفضلة توب ${no} (فاضي = يرجع لسعر الصنف)`, t?.pricePerMeter ?? '');
      if (v === null) return;
      busy(e.target, async () => { await setTopPrice(itemId, no, v.trim()); toast('اتحفظ سعر الفضلة'); await render(root); });
    } else if (e.target.closest('[data-hist]')) {
      busy(e.target, async () => {
        const h = await topHistory(itemId, no);
        card.querySelector('[data-histbox]').innerHTML = h.length ? h.map((m) => {
          const mine = (m.tops || []).find((x) => String(x.no) === no);
          return `<div class="row-sub"><bdi dir="ltr">${esc(m.date)}</bdi> · ${TYPE[m.type] || m.type} · ${mine ? `${m.qtyMeters < 0 ? '-' : '+'}${fmtNum(Math.abs(mine.m))} م` : ''} · ${esc(m.note || '')} · ${esc(whName(m.warehouseId))}</div>`;
        }).join('') : '<div class="muted">مفيش حركات مسجلة على التوب ده</div>';
      });
    }
  };
  root.querySelector('#xl').onclick = (e) => busy(e.target, () => exportSheet(`التوبات ${new Date().toISOString().slice(0, 10)}`, 'التوبات',
    ['الكود', 'الصنف', 'رقم التوب', 'الطول (متر)', 'المخزن', 'النوع', 'سعر الفضلة'],
    filtered().sort((a, b) => (byId.get(a.itemId)?.code || '').localeCompare(byId.get(b.itemId)?.code || '') || sortByNo(a, b)).map((t) => [byId.get(t.itemId)?.code || '', byId.get(t.itemId)?.name || '', t.no, Number(t.length), whName(t.warehouseId), { full: 'كامل', cut: 'مقطوع', rem: 'فضلة' }[kindOf(t)], t.pricePerMeter ?? ''])));
  draw();
  if (qs.get('no')) await search();
}
