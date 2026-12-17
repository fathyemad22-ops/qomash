// رسمة جديدة بألوانها (أو ألوان جديدة لرسمة موجودة): صنف لكل لون في عملية واحدة
import { loadRefs, store } from '../lib/store.js';
import { addDesign } from '../lib/db.js';
import { esc, busy, toast, numVal } from '../lib/ui.js';
import { fmtMoney, effectiveTopPrice } from '../lib/units.js';
import { can } from '../lib/perms.js';
import { parseColors, nextCodes, designItems } from '../lib/designs.js';

export async function render(root) {
  if (!can('items.edit')) { root.innerHTML = '<div class="card error">إضافة الأصناف للمدير والمحاسب بس</div>'; return; }
  await loadRefs('items', 'settings');
  const qs = new URLSearchParams(location.hash.split('?')[1] || '');
  const m0 = qs.get('m') || '', d0 = qs.get('d') || '';
  const ex = d0 ? designItems(store.items, m0, d0) : [];
  const first = ex[0];
  const prefix0 = first ? String(first.code).replace(/-\d+$/, '') : '';
  const uniq = (k) => [...new Set(store.items.map((x) => x[k]).filter(Boolean))].map((x) => `<option value="${esc(x)}">`).join('');
  root.innerHTML = `
    <header class="page-head"><a class="btn" href="${first ? `#/design?m=${encodeURIComponent(m0)}&d=${encodeURIComponent(d0)}` : '#/items'}">رجوع</a><h1>${first ? `ألوان جديدة — ${esc(d0)}` : 'رسمة جديدة بألوانها'}</h1></header>
    <form class="card form" id="f">
      <div class="grid2">
        <label>الخامة<input name="material" list="matList" value="${esc(m0)}" ${first ? 'readonly' : ''}></label>
        <label>اسم الرسمة<input name="design" list="desList" value="${esc(d0)}" ${first ? 'readonly' : ''}></label>
        <label>كود الرسمة<input name="codePrefix" value="${esc(prefix0)}" placeholder="مثال: SH-12"></label>
        <label>طول التوب (متر)<input name="topSize" inputmode="numeric" value="${first ? first.topSize : Number(store.settings?.defaultTopSize) || 50}"></label>
        <label>سعر المتر<input name="pricePerMeter" inputmode="decimal" value="${first ? first.pricePerMeter : ''}"></label>
        <label>سعر التوب (اختياري)<input name="pricePerTop" inputmode="decimal" value="${first && first.pricePerTop ? first.pricePerTop : ''}" placeholder="فاضي = سعر المتر × الطول"></label>
        <label>الحد الأدنى لكل لون (متر)<input name="minStockMeters" inputmode="decimal" value="${first ? first.minStockMeters || 0 : 0}"></label>
      </div>
      <datalist id="matList">${uniq('category')}</datalist><datalist id="desList">${uniq('design')}</datalist>
      ${first ? `<div class="muted">الألوان الموجودة: ${ex.map((i) => esc(i.color || i.name)).join('، ')}</div>` : ''}
      <label>الألوان (لون في كل سطر)<textarea name="colors" rows="5" placeholder="أحمر&#10;كحلي&#10;بيج"></textarea></label>
      <div id="preview" class="list"></div>
      <button class="btn primary big post-btn" id="save">حفظ ${first ? 'الألوان' : 'الرسمة'}</button>
    </form>`;
  const f = root.querySelector('#f');
  const preview = () => {
    const colors = parseColors(f.colors.value);
    const prefix = f.codePrefix.value.trim();
    const codes = prefix ? nextCodes(prefix, colors.length, store.items.map((i) => i.code)) : [];
    const ts = numVal(f.topSize), top = ts > 0 ? effectiveTopPrice(numVal(f.pricePerMeter), numVal(f.pricePerTop), ts) : 0;
    root.querySelector('#preview').innerHTML = colors.length ? `<div class="muted">هيتعمل ${colors.length} صنف (سعر المتر ${fmtMoney(numVal(f.pricePerMeter))} · التوب ${fmtMoney(top)}):</div>`
      + colors.map((c, k) => `<div class="kv" data-color><span>${esc(f.design.value.trim())} ${esc(c)}</span><span class="code">${esc(codes[k] || '—')}</span></div>`).join('') : '';
  };
  f.oninput = preview;
  f.onsubmit = (e) => {
    e.preventDefault();
    busy(root.querySelector('#save'), async () => {
      const r = await addDesign({ material: f.material.value, design: f.design.value, codePrefix: f.codePrefix.value, topSize: numVal(f.topSize), pricePerMeter: numVal(f.pricePerMeter), pricePerTop: numVal(f.pricePerTop), minStockMeters: numVal(f.minStockMeters), colors: f.colors.value });
      toast(`اتعمل ${r.ids.length} لون: ${r.codes.join('، ')}`);
      location.hash = `#/design?m=${encodeURIComponent(f.material.value.trim())}&d=${encodeURIComponent(f.design.value.trim())}`;
    });
  };
}
