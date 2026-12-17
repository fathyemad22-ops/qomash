import { loadRefs, store } from '../lib/store.js';
import { esc, busy, today } from '../lib/ui.js';
import { exportSheet } from '../lib/excel.js';
import { can } from '../lib/perms.js';
import { formatQty, fmtMoney, fmtNum, effectiveTopPrice, topPriceMismatch } from '../lib/units.js';
import { groupItems } from '../lib/designs.js';

export async function render(root) {
  await loadRefs('items');
  root.innerHTML = `
    <header class="page-head"><h1>الأصناف</h1><a class="btn" href="#/tops">التوبات</a><button class="btn" id="xl">إكسل</button>${can('items.edit') ? '<a class="btn" href="#/design/new">+ رسمة بألوانها</a><a class="btn primary" href="#/item/new">+ صنف</a>' : ''}</header>
    <input id="q" class="search" type="search" placeholder="بحث بالكود أو الاسم أو التصنيف">
    <label class="check"><input type="checkbox" id="low"> تحت الحد الأدنى بس</label>
    <label class="check"><input type="checkbox" id="grp" checked> متجمع: خامة ← رسمة ← لون</label>
    <div id="list" class="list"></div>`;
  const draw = () => {
    const q = root.querySelector('#q').value.trim().toLowerCase();
    const low = root.querySelector('#low').checked;
    const rows = store.items.filter((i) => (!q || `${i.code} ${i.name} ${i.category || ''} ${i.design || ''} ${i.color || ''}`.toLowerCase().includes(q))
      && (!low || Number(i.stockMeters || 0) < Number(i.minStockMeters || 0)));
    const card = (i) => {
      const isLow = Number(i.stockMeters || 0) < Number(i.minStockMeters || 0);
      return `<a class="row-card" href="#/item/${i.id}">
        <div class="row-top"><b>${esc(i.name)}</b><span class="code">${esc(i.code)}</span></div>
        <div class="row-sub">${esc(i.category || 'بدون تصنيف')} · التوب ${i.topSize} متر</div>
        <div class="row-top"><span class="${isLow ? 'bad' : ''}">${formatQty(i.stockMeters || 0, i.topSize)}${isLow ? ' · تحت الحد' : ''}</span></div>
        <div class="row-sub">المتر ${fmtMoney(i.pricePerMeter)} · التوب ${fmtMoney(effectiveTopPrice(i.pricePerMeter, i.pricePerTop, i.topSize))}${Number(i.pricePerTop) > 0 ? '' : ' (محسوب)'}
          · آخر حركة ${i.lastMoveAt ? i.lastMoveAt.slice(0, 10) : '—'}</div>
        ${topPriceMismatch(i) ? `<div class="row-sub bad" data-topwarn>⚠ سعر التوب ${fmtMoney(topPriceMismatch(i).stored)} ≠ المتر × ${i.topSize} = ${fmtMoney(topPriceMismatch(i).computed)}</div>` : ''}
      </a>`;
    };
    const dq = (m, d) => `#/design?m=${encodeURIComponent(m)}&d=${encodeURIComponent(d)}`;
    const grouped = () => groupItems(rows).map((g) => `<section class="mat-group" data-mat="${esc(g.material)}">
      <div class="row-top mat-head"><h2>${esc(g.material)}</h2><b>${fmtNum(g.totalMeters)} متر</b></div>
      ${g.designs.map((d) => `<a class="row-card design-card" href="${dq(d.items[0].category || '', d.design)}">
        <div class="row-top"><b>${esc(d.design)}</b><span>${fmtNum(d.totalMeters)} متر · ${d.items.length} لون</span></div>
        <div class="chips">${d.items.map((i) => `<span class="chip ${Number(i.stockMeters || 0) < Number(i.minStockMeters || 0) ? 'cancelled' : ''}">${esc(i.color || i.code)} ${fmtNum(i.stockMeters || 0)}</span>`).join(' ')}</div></a>`).join('')}
      ${g.singles.map(card).join('')}</section>`).join('');
    root.querySelector('#list').innerHTML = rows.length ? (root.querySelector('#grp').checked ? grouped() : rows.map(card).join('')) : `<div class="empty">${store.items.length ? 'مفيش أصناف مطابقة للبحث' : 'مفيش أصناف لسه. اضغط "+ صنف" أو ضيف بيانات تجريبية من الإعدادات'}</div>`;
  };
  root.querySelector('#q').oninput = draw;
  root.querySelector('#low').onchange = draw;
  root.querySelector('#grp').onchange = draw;
  root.querySelector('#xl').onclick = (e) => busy(e.target, () => exportSheet(`الأصناف ${today()}`, 'الأصناف',
    ['الكود', 'الاسم', 'الخامة', 'الرسمة', 'اللون', 'معامل التوب', 'سعر المتر', 'سعر التوب', 'الرصيد (متر)', 'الرصيد', 'الحد الأدنى (متر)', ...(can('costs.view') ? ['متوسط تكلفة المتر'] : []), 'آخر حركة'],
    store.items.map((i) => [i.code, i.name, i.category || '', i.design || '', i.color || '', i.topSize, i.pricePerMeter, effectiveTopPrice(i.pricePerMeter, i.pricePerTop, i.topSize), Number(i.stockMeters || 0), formatQty(i.stockMeters || 0, i.topSize), i.minStockMeters || 0, ...(can('costs.view') ? [i.avgCostPerMeter || 0] : []), (i.lastMoveAt || '').slice(0, 10)])));
  draw();
}
