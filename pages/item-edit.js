import { loadRefs, store, whName } from '../lib/store.js';
import { saveItem, getOne, stockForItem, movesForItem } from '../lib/db.js';
import { esc, busy, toast, numVal } from '../lib/ui.js';
import { formatQty, fmtMoney, fmtNum, effectiveTopPrice, topPriceMismatch, topMismatchText } from '../lib/units.js';
import { can } from '../lib/perms.js';

const typeLabel = { in: 'إضافة', out: 'صرف', adjust: 'جرد', transfer: 'تحويل', return: 'مرتجع' };

export async function render(root, [id]) {
  const isNew = id === 'new';
  const ro = !can('items.edit');
  if (isNew && ro) { root.innerHTML = '<div class="card error">إضافة الأصناف للمدير والمحاسب بس</div>'; return; }
  await loadRefs('warehouses', 'settings', 'items');
  const it = isNew ? { code: '', name: '', category: '', topSize: Number(store.settings?.defaultTopSize) || 50, pricePerMeter: 0, pricePerTop: 0, minStockMeters: 0, notes: '' } : await getOne('items', id);
  if (!it) { root.innerHTML = '<div class="card error">الصنف مش موجود</div>'; return; }
  root.innerHTML = `
    <header class="page-head"><a class="btn" href="#/items">رجوع</a><h1>${isNew ? 'صنف جديد' : esc(it.name)}</h1></header>
    <form class="card form" id="f">
      <div class="grid2">
        <label>الكود<input name="code" value="${esc(it.code)}" required></label>
        <label>الخامة (التصنيف)<input name="category" list="matList" value="${esc(it.category || '')}"></label>
        <label>الرسمة (اختياري)<input name="design" list="desList" value="${esc(it.design || '')}"></label>
        <label>اللون<input name="color" value="${esc(it.color || '')}"></label>
      </div>
      <datalist id="matList">${[...new Set(store.items.map((x) => x.category).filter(Boolean))].map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
      <datalist id="desList">${[...new Set(store.items.map((x) => x.design).filter(Boolean))].map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
      ${it.design ? `<a class="btn small" href="#/design?m=${encodeURIComponent(it.category || '')}&d=${encodeURIComponent(it.design)}">كل ألوان الرسمة</a>` : ''}
      <label>الاسم<input name="name" value="${esc(it.name)}" required></label>
      <div class="grid2">
        <label>طول التوب الافتراضي (متر)<input name="topSize" inputmode="numeric" value="${it.topSize}"></label>
        <label>الحد الأدنى (متر)<input name="minStockMeters" inputmode="decimal" value="${it.minStockMeters || 0}"></label>
        <label>سعر المتر<input name="pricePerMeter" inputmode="decimal" value="${it.pricePerMeter}"></label>
        <label>سعر التوب (اختياري)<input name="pricePerTop" inputmode="decimal" value="${it.pricePerTop || ''}" placeholder="فاضي = سعر المتر × المعامل"></label>
      </div>
      <div class="muted" id="topHint"></div>
      <div class="card warn" id="topWarn" hidden><span></span> ${ro ? '' : '<button type="button" class="btn small" id="topFix"></button>'}</div>
      <label>ملاحظات<textarea name="notes" rows="2">${esc(it.notes || '')}</textarea></label>
      ${ro ? '' : '<button class="btn primary big" id="save">حفظ</button>'}
    </form>
    ${isNew ? '' : '<div id="extra"></div>'}`;
  const f = root.querySelector('#f');
  const hint = () => {
    const ts = numVal(f.topSize), ppm = numVal(f.pricePerMeter), ppt = numVal(f.pricePerTop);
    root.querySelector('#topHint').textContent = ts > 0 ? `سعر التوب المستخدم في البيع: ${fmtMoney(effectiveTopPrice(ppm, ppt, ts))} ج` : '';
    const mm = ts > 0 ? topPriceMismatch({ pricePerMeter: ppm, pricePerTop: ppt, topSize: ts }) : null;
    const w = root.querySelector('#topWarn');
    w.hidden = !mm;
    if (mm) {
      w.querySelector('span').textContent = `⚠ ${topMismatchText(mm, ts)}.`;
      const fx = w.querySelector('#topFix'); if (fx) fx.textContent = `حدّث سعر التوب لـ ${fmtMoney(mm.computed)}`;
    }
  };
  f.oninput = hint; hint();
  // «حدّث سعر التوب»: بيحط المتر × الطول في الخانة؛ بيتحفظ بزرار حفظ زي أي تعديل
  const fx = root.querySelector('#topFix');
  if (fx) fx.onclick = () => { const mm = topPriceMismatch({ pricePerMeter: numVal(f.pricePerMeter), pricePerTop: numVal(f.pricePerTop), topSize: numVal(f.topSize) }); if (mm) { f.pricePerTop.value = mm.computed; hint(); } };
  if (ro) f.querySelectorAll('input, textarea').forEach((el) => { el.disabled = true; });
  f.onsubmit = (e) => {
    e.preventDefault();
    busy(root.querySelector('#save'), async () => {
      const data = {
        code: f.code.value.trim(), name: f.name.value.trim(), category: f.category.value.trim(), design: f.design.value.trim(), color: f.color.value.trim(),
        topSize: numVal(f.topSize), pricePerMeter: numVal(f.pricePerMeter), pricePerTop: numVal(f.pricePerTop),
        minStockMeters: numVal(f.minStockMeters), notes: f.notes.value.trim(),
      };
      await saveItem(isNew ? null : id, data);
      toast('اتحفظ الصنف');
      location.hash = '#/items';
    });
  };
  if (isNew) return;
  const [stocks, moves] = await Promise.all([stockForItem(id), movesForItem(id)]);
  root.querySelector('#extra').innerHTML = `
    <div class="card"><h2>الرصيد</h2>
      <div class="big-num">${formatQty(it.stockMeters || 0, it.topSize)}</div>
      ${stocks.filter((s) => s.qtyMeters).map((s) => `<div class="kv"><span>${esc(whName(s.warehouseId))}</span><span>${formatQty(s.qtyMeters, it.topSize)}</span></div>`).join('')}
      ${can('costs.view') ? `<div class="kv"><span>متوسط تكلفة المتر</span><span>${fmtMoney(it.avgCostPerMeter || 0)}</span></div>` : ''}
      <a class="btn" href="#/tops?item=${id}">أرقام التوبات والفضلات</a>
    </div>
    <div class="card"><h2>آخر الحركات</h2>
      ${moves.slice(0, 20).map((m) => `<div class="kv"><span><bdi dir="ltr">${m.date}</bdi> · ${typeLabel[m.type] || m.type} · ${esc(whName(m.warehouseId))}<br><small class="muted">${esc(m.note || '')}${m.docNo ? ` · مستند ${esc(m.docNo)}` : ''}${m.tops?.length ? ` · توب ${m.tops.map((t) => esc(t.no)).join('، ')}` : ''}</small></span>
        <span class="${m.qtyMeters < 0 ? 'bad' : 'good'}" dir="ltr">${m.qtyMeters > 0 ? '+' : ''}${fmtNum(m.qtyMeters)} م</span></div>`).join('') || '<div class="empty">مفيش حركات</div>'}
    </div>`;
}
