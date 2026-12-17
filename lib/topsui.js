// واجهة التوبات المشتركة: إدخال توبات داخلة (أرقام وأطوال) واختيار توبات خارجة
import { esc, numVal } from './ui.js';
import { fmtNum, r2 } from './units.js';
import { isRemnant, sortByNo, DEFAULT_REMNANT_METERS, topKind, countTops } from './tops.js';
import { store } from './store.js';

export const remnantLimit = () => Number(store.settings?.remnantMeters) > 0 ? Number(store.settings.remnantMeters) : DEFAULT_REMNANT_METERS;
// نفس الشكل في كل مكان: "8 كامل + 1 مقطوع + 2 فضلة · الإجمالي 460.75 متر"
export function countText(list, topSize) {
  const c = countTops(list, topSize, remnantLimit());
  return `${c.full} كامل + ${c.cut} مقطوع + ${c.rem} فضلة · الإجمالي ${fmtNum(c.meters)} متر`;
}
// سطر ملخص الكمية تحت خانتي التوب والمتر: "1 توب + 3.00 متر = 53.00 متر"
export function qtySumText(tops, meters, qtyMeters) {
  const t = Number(tops) || 0, m = Number(meters) || 0;
  if (!t && !m) return '';
  const parts = [t ? `${t} توب` : '', m ? `${fmtNum(m)} متر` : ''].filter(Boolean);
  return `${parts.join(' + ')} = ${fmtNum(qtyMeters)} متر`;
}
export const TOPS_LEGEND = '<div class="tlegend"><span class="tchip full">كامل</span><span class="tchip cut">مقطوع</span><span class="tchip rem">فضلة</span><span class="tlegend-on">مختار</span></div>';
export const topChip = (t, topSize) => {
  const kind = topKind(t.length, topSize, remnantLimit()), rem = kind === 'rem';
  return `<span class="tchip ${kind}"><b>${esc(t.no)}</b> · ${fmtNum(t.length)} م${rem ? ' · فضلة' : ''}${rem && t.pricePerMeter != null ? ` · ${fmtNum(t.pricePerMeter)} ج/م` : ''}</span>`;
};

// ---------- توبات داخلة (شراء / إضافة / مرتجع يدوي) ----------
// line: { tops, meters, topLens, topNos, looseNo } — بيتعدّل في مكانه
// لو كل الأطوال = الطول الافتراضي، عدد التوبات لوحده يكفي (الأرقام بتتعمل تلقائي)
export function incomingHtml(line, topSize) {
  const t = Number(line.tops) || 0, m = Number(line.meters) || 0;
  if (!t && !m) return '';
  const lens = Array.isArray(line.topLens) && line.topLens.length === t ? line.topLens : [];
  const nos = Array.isArray(line.topNos) ? line.topNos : [];
  const open = line._open || lens.length || nos.some((x) => String(x ?? '').trim()) || (m && String(line.looseNo || '').trim());
  return `<details class="topsbox" data-incoming ${open ? 'open' : ''}><summary>أرقام وأطوال التوبات <small class="muted">(اختياري — لو سبتها: كل توب ${fmtNum(topSize)} م والأرقام تلقائي)</small></summary>
    ${t ? `<div class="grid2 tops-same"><label>نفس الطول لكل التوبات<input data-same inputmode="decimal" placeholder="${fmtNum(topSize)}"></label></div>` : ''}
    <div class="tops-rows">
      ${Array.from({ length: t }, (_, i) => `<div class="tops-row"><span class="muted">${i + 1}</span>
        <input data-no="${i}" value="${esc(nos[i] ?? '')}" placeholder="رقم تلقائي" autocomplete="off">
        <input data-len="${i}" inputmode="decimal" value="${lens[i] != null ? lens[i] : ''}" placeholder="${fmtNum(topSize)}"><span class="muted">م</span></div>`).join('')}
      ${m ? `<div class="tops-row"><span class="muted">+</span><input data-loose value="${esc(line.looseNo || '')}" placeholder="رقم تلقائي" autocomplete="off"><span>${fmtNum(m)} م (توب لوحده)</span></div>` : ''}
    </div></details>`;
}
// بيقرا الخانات ويحدّث line. بيرجّع true لو الأمتار اتغيرت (عشان الإجمالي)
export function readIncoming(box, line, topSize) {
  const det = box.querySelector('[data-incoming]');
  if (!det) return;
  line._open = det.open;
  const t = Number(line.tops) || 0;
  const same = det.querySelector('[data-same]');
  if (same && document.activeElement === same && same.value.trim()) det.querySelectorAll('[data-len]').forEach((el) => { el.value = same.value; });
  const lens = [...det.querySelectorAll('[data-len]')].map((el) => (el.value.trim() === '' ? Number(topSize) : numVal(el)));
  line.topLens = lens.length === t && lens.some((x) => Math.abs(x - Number(topSize)) >= 0.005) ? lens.map((x) => r2(x)) : [];
  line.topNos = [...det.querySelectorAll('[data-no]')].map((el) => el.value.trim());
  const loose = det.querySelector('[data-loose]');
  line.looseNo = loose ? loose.value.trim() : '';
}

// ---------- توبات خارجة (بيع / صرف / تحويل) ----------
// avail: التوبات المتاحة للصنف في المخزن [{no, length, pricePerMeter}]
// line: { tops, meters, topNos, topLens, cutFrom }
export function pickerHtml(line, avail, topSize, { wholeOnly = false } = {}) {
  const nos = (line.topNos || []).map(String);
  const m = Number(line.meters) || 0;
  const list = [...avail].sort(sortByNo);
  const q = (line._q || '').trim();
  const shown = list.filter((t) => !q || String(t.no).includes(q));
  const cutOpts = list.filter((t) => !nos.includes(String(t.no)) && Number(t.length) >= m - 1e-9);
  return `<details class="topsbox" data-picker ${line._open || nos.length ? 'open' : ''}>
    <summary>${nos.length ? `<b>توبات مختارة: ${nos.map(esc).join('، ')}</b>` : `التوبات: ${wholeOnly ? 'اختار بالأرقام أو اكتب العدد' : 'تلقائي'}`}
      <small class="muted"> · المتاح: ${countText(list, topSize)}</small></summary>
    ${TOPS_LEGEND}
    <input data-q class="search" inputmode="numeric" placeholder="دوّر برقم التوب" value="${esc(q)}">
    <div class="tchips">${shown.length ? shown.map((t) => `<button type="button" class="tpick${nos.includes(String(t.no)) ? ' on' : ''}" data-pick="${esc(t.no)}">${topChip(t, topSize)}</button>`).join('') : '<span class="muted">مفيش توبات مطابقة</span>'}</div>
    ${nos.length ? '<button type="button" class="btn link" data-clear>إلغاء الاختيار (يرجع تلقائي)</button>' : ''}
    ${!wholeOnly && m ? `<label>الـ ${fmtNum(m)} متر تتقص من<select data-cut><option value="">تلقائي (أصغر توب يكفي)</option>${cutOpts.map((t) => `<option value="${esc(t.no)}" ${String(line.cutFrom) === String(t.no) ? 'selected' : ''}>توب ${esc(t.no)} · ${fmtNum(t.length)} م${isRemnant(t.length, remnantLimit()) ? ' · فضلة' : ''}</option>`).join('')}</select></label>` : ''}
  </details>`;
}
// بيتعامل مع ضغطة على توب / بحث / قص. بيرجّع 'pick' | 'q' | 'cut' | null
export function pickerEvent(e, line, avail) {
  const det = e.target.closest('[data-picker]');
  if (!det) return null;
  if (e.type === 'click' && e.target.closest('summary')) { line._open = !det.open; return null; }
  line._open = true;
  if (e.type === 'input' && e.target.matches('[data-q]')) { line._q = e.target.value; return 'q'; }
  if (e.type === 'change' && e.target.matches('[data-cut]')) { line.cutFrom = e.target.value; return 'cut'; }
  if (e.type !== 'click') return null;
  if (e.target.closest('[data-clear]')) { line.topNos = []; line.topLens = []; line.tops = 0; return 'pick'; }
  const b = e.target.closest('[data-pick]');
  if (!b) return null;
  const no = b.dataset.pick;
  const nos = (line.topNos || []).map(String);
  const k = nos.indexOf(no);
  if (k >= 0) nos.splice(k, 1); else nos.push(no);
  const byNo = new Map(avail.map((t) => [String(t.no), t]));
  line.topNos = nos;
  line.topLens = nos.map((x) => Number(byNo.get(x)?.length || 0));
  line.tops = nos.length;
  if (line.cutFrom && nos.includes(String(line.cutFrom))) line.cutFrom = '';
  return 'pick';
}
// سعر الفضلة: لو كل التوبات المختارة (أو التوب اللي هيتقص منه) فضلات ليها سعر، بيتقترح أقل سعر فيهم
export function remnantPrice(line, avail) {
  const byNo = new Map(avail.map((t) => [String(t.no), t]));
  const used = [...(line.topNos || []), ...(Number(line.meters) && line.cutFrom ? [line.cutFrom] : [])].map((x) => byNo.get(String(x))).filter(Boolean);
  if (!used.length || !used.every((t) => isRemnant(t.length, remnantLimit()) && t.pricePerMeter != null)) return null;
  return Math.min(...used.map((t) => Number(t.pricePerMeter)));
}
