// صفحة الرسمة: ألوانها ورصيد كل لون والإجمالي، وتطبيق السعر على كل الألوان
import { loadRefs, store } from '../lib/store.js';
import { applyDesignPrice } from '../lib/db.js';
import { esc, busy, toast, numVal } from '../lib/ui.js';
import { fmtMoney, formatQty, fmtNum, effectiveTopPrice, topPriceMismatch } from '../lib/units.js';
import { can } from '../lib/perms.js';
import { designItems } from '../lib/designs.js';

export async function render(root) {
  await loadRefs('items');
  const qs = new URLSearchParams(location.hash.split('?')[1] || '');
  const m = qs.get('m') || '', d = qs.get('d') || '';
  const items = designItems(store.items, m, d).sort((a, b) => String(a.color || '').localeCompare(String(b.color || ''), 'ar'));
  if (!items.length) { root.innerHTML = '<header class="page-head"><a class="btn" href="#/items">رجوع</a><h1>الرسمة</h1></header><div class="card error">الرسمة مش موجودة</div>'; return; }
  const total = items.reduce((s, i) => s + Math.round(Number(i.stockMeters || 0) * 100), 0) / 100;
  const prices = new Set(items.map((i) => `${i.pricePerMeter}|${i.pricePerTop || 0}`));
  const q = (x) => `m=${encodeURIComponent(m)}&d=${encodeURIComponent(d)}${x || ''}`;
  root.innerHTML = `
    <header class="page-head"><a class="btn" href="#/items">رجوع</a><h1>${esc(d)}</h1>${can('items.edit') ? `<a class="btn" href="#/design/new?${q()}">+ لون</a>` : ''}</header>
    <div class="card">
      <div class="muted">${esc(m)} · ${items.length} لون</div>
      <div class="kv total" id="dTotal"><span>إجمالي الرسمة</span><span>${fmtNum(total)} متر</span></div>
      ${prices.size > 1 ? '<div class="muted bad" id="mixed">الألوان مش كلها بنفس السعر</div>' : ''}
    </div>
    <div class="list" id="colors">${items.map((i) => `<a class="row-card" href="#/item/${i.id}">
      <div class="row-top"><b>${esc(i.color || i.name)}</b><span class="code">${esc(i.code)}</span></div>
      <div class="row-top"><span>${formatQty(i.stockMeters || 0, i.topSize)}</span><span>المتر ${fmtMoney(i.pricePerMeter)} · التوب ${fmtMoney(effectiveTopPrice(i.pricePerMeter, i.pricePerTop, i.topSize))}</span></div>
      ${topPriceMismatch(i) ? `<div class="row-sub bad" data-topwarn>⚠ سعر التوب ${fmtMoney(topPriceMismatch(i).stored)} ≠ المتر × ${i.topSize} = ${fmtMoney(topPriceMismatch(i).computed)}</div>` : ''}</a>`).join('')}</div>
    ${can('items.edit') ? `<form class="card form post-only" id="pf">
      <h2>سعر واحد لكل الألوان</h2>
      <div class="grid2">
        <label>سعر المتر<input name="pricePerMeter" inputmode="decimal" value="${items[0].pricePerMeter}"></label>
        <label>سعر التوب (اختياري)<input name="pricePerTop" inputmode="decimal" value="${items[0].pricePerTop || ''}" placeholder="فاضي = سعر المتر × الطول"></label>
      </div>
      <button class="btn primary big post-btn" id="apply">طبّق السعر على كل الألوان (${items.length})</button>
    </form>` : ''}`;
  const pf = root.querySelector('#pf');
  if (pf) pf.onsubmit = (e) => {
    e.preventDefault();
    busy(root.querySelector('#apply'), async () => {
      const n = await applyDesignPrice({ material: m, design: d, pricePerMeter: numVal(pf.pricePerMeter), pricePerTop: numVal(pf.pricePerTop) });
      toast(`اتطبق السعر على ${n} لون`);
      await render(root);
    });
  };
}
