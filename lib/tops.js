// التوبات: كل توب ليه رقم وطول. المنطق هنا من غير Firebase عشان يتختبر لوحده.
import { r2, fmtNum } from './units.js';

export const DEFAULT_REMNANT_METERS = 10;
export const topId = (itemId, no) => `${itemId}__${no}`;
// فضلة = توب طوله أقل من الحد اللي في الإعدادات
export const isRemnant = (length, threshold = DEFAULT_REMNANT_METERS) => Number(length) > 0.004 && Number(length) < Number(threshold) - 1e-9;
// نوع التوب للعرض: فضلة (أقل من الحد) / كامل (طوله الافتراضي أو أكتر) / مقطوع (اتقص منه)
export const topKind = (length, topSize, threshold = DEFAULT_REMNANT_METERS) =>
  isRemnant(length, threshold) ? 'rem' : Number(length) >= Number(topSize) - 0.005 ? 'full' : 'cut';
// عدّ التوبات من مصدر واحد: { full, cut, rem, n, meters }
export function countTops(list, topSize, threshold = DEFAULT_REMNANT_METERS) {
  const c = { full: 0, cut: 0, rem: 0, n: 0, meters: 0 };
  for (const t of list) { if (!(Number(t.length) > 0.004)) continue; c[topKind(t.length, topSize, threshold)]++; c.n++; c.meters += Number(t.length); }
  c.meters = Math.round(c.meters * 100) / 100;
  return c;
}

// رقم التوب: نص قصير من غير "/" — يرجّع الرقم بعد التنظيف أو رسالة خطأ
export function checkTopNo(raw) {
  const no = String(raw ?? '').trim();
  if (!no) return { no: '' };
  if (no.length > 20) return { error: `رقم التوب "${no}" طويل (أقصى حد 20 حرف)` };
  if (/[/\\]/.test(no) || no === '.' || no === '..' || no.includes('__')) return { error: `رقم التوب "${no}" فيه علامة مش مسموحة (/ أو \\ أو __)` };
  return { no };
}
const numCmp = (a, b) => {
  const na = /^\d+$/.test(a), nb = /^\d+$/.test(b);
  if (na && nb) return Number(a) - Number(b);
  if (na !== nb) return na ? -1 : 1;
  return a.localeCompare(b, 'ar');
};
// الأقدم الأول، وبعدين بالرقم
export const topOrder = (a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || numCmp(String(a.no), String(b.no));
export const sortByNo = (a, b) => numCmp(String(a.no), String(b.no));

// تحقق من توبات الوارد (شراء / إضافة / مرتجع يدوي): الأطوال والأرقام
// line: { tops, meters, topLens, topNos, looseNo } — بيرجّع { entries: [{no, length}], error }
export function incomingEntries(line, topSize) {
  const t = Number(line.tops) || 0, m = Number(line.meters) || 0;
  const lens = Array.isArray(line.topLens) && line.topLens.length === t ? line.topLens.map(Number) : Array(t).fill(Number(topSize));
  const nos = Array.isArray(line.topNos) ? line.topNos : [];
  const entries = [];
  for (let i = 0; i < t; i++) {
    const L = lens[i];
    if (!(L > 0)) return { error: `طول التوب ${i + 1} لازم يكون أكبر من صفر` };
    if (Math.abs(r2(L) - L) > 1e-9) return { error: `طول التوب ${i + 1} بحد أقصى منزلتين عشريتين` };
    const c = checkTopNo(nos[i]);
    if (c.error) return { error: c.error };
    entries.push({ no: c.no, length: r2(L) });
  }
  if (m > 0) {
    const c = checkTopNo(line.looseNo);
    if (c.error) return { error: c.error };
    entries.push({ no: c.no, length: r2(m), loose: true });
  }
  return { entries };
}
// أرقام متكررة في نفس العملية (لنفس الصنف)
export function duplicateNo(lines) {
  const seen = new Set();
  for (const l of lines) for (const e of l.entries || []) {
    if (!e.no) continue;
    const k = `${l.itemId}__${e.no}`;
    if (seen.has(k)) return e.no;
    seen.add(k);
  }
  return null;
}

// اختيار التوبات اللي هتطلع (بيع / صرف / تحويل)
// avail: توبات الصنف المتاحة في المخزن [{no, length, createdAt}]
// used: Map رقم → أمتار اتاخدت منه في بنود تانية من نفس العملية (بيتحدّث)
// wholeNos: أرقام توبات كاملة اختارها المستخدم · wholeCount: عدد توبات كاملة بالطول الافتراضي (لو مختارش أرقام)
// meters: أمتار قص · cutFrom: رقم التوب اللي يتقص منه (اختياري)
// بيرجّع { picks: [{no, take, whole}], error }
export function planTake({ topSize, avail, used = new Map(), wholeNos = [], wholeCount = 0, meters = 0, cutFrom = '', wholeOnly = false }) {
  const byNo = new Map(avail.map((t) => [String(t.no), t]));
  const rem = (t) => r2(Number(t.length) - (used.get(String(t.no)) || 0));
  const picks = [];
  const take = (t, m, whole) => { used.set(String(t.no), r2((used.get(String(t.no)) || 0) + m)); picks.push({ no: String(t.no), take: r2(m), whole }); };
  if (wholeNos.length) {
    for (const raw of wholeNos) {
      const no = String(raw), t = byNo.get(no);
      if (!t) return { error: `التوب رقم ${no} مش موجود في المخزن ده (يمكن اتباع أو في مخزن تاني)` };
      if (used.get(no)) return { error: `التوب رقم ${no} متاخد مرتين في نفس العملية` };
      take(t, Number(t.length), true);
    }
  } else if (wholeCount > 0) {
    const cands = avail.filter((t) => !used.get(String(t.no)) && Math.abs(Number(t.length) - Number(topSize)) < 0.005).sort(topOrder);
    if (cands.length < wholeCount) {
      return { error: `المتاح ${cands.length} توب كامل (${fmtNum(topSize)} م) بس، والمطلوب ${wholeCount}. اختار التوبات بالأرقام لو عايز تبيع توبات أطوالها مختلفة` };
    }
    cands.slice(0, wholeCount).forEach((t) => take(t, Number(t.length), true));
  }
  let need = r2(meters);
  if (need > 0 && wholeOnly) return { error: 'التحويل بالتوب الكامل بس (اختار أرقام أو عدد توبات)' };
  if (need > 0) {
    if (cutFrom) {
      const t = byNo.get(String(cutFrom));
      if (!t) return { error: `التوب رقم ${cutFrom} مش موجود في المخزن ده` };
      if (rem(t) < need - 1e-9) return { error: `التوب رقم ${cutFrom} فيه ${fmtNum(rem(t))} متر بس، والمطلوب ${fmtNum(need)}` };
      take(t, need, false);
    } else {
      const free = avail.filter((t) => rem(t) > 0.004);
      // أصغر توب يكفي لوحده (عشان الفضلات والمقطوع يخلصوا الأول، والكامل ميتقصش)
      const best = free.filter((t) => rem(t) >= need - 1e-9).sort((a, b) => rem(a) - rem(b) || topOrder(a, b))[0];
      if (best) take(best, need, false);
      else {
        const total = r2(free.reduce((s, t) => s + rem(t), 0));
        const others = [...used.values()].reduce((a, x) => a + x, 0) > 0.004;
        if (total < need - 1e-9) return { error: `المتاح ${fmtNum(total)} متر بس${others ? ' (بعد اللي اتاخد في بنود تانية من نفس العملية)' : ''}، والمطلوب ${fmtNum(need)}`, shortage: { avail: total, need } };
        for (const t of free.sort((a, b) => rem(a) - rem(b) || topOrder(a, b))) {
          if (need <= 0.004) break;
          const r = rem(t);
          if (r >= need - 1e-9) { take(t, need, false); need = 0; } else { take(t, r, false); need = r2(need - r); }
        }
      }
    }
  }
  return { picks };
}

// "توب 17، 18 · قص 12.50 م من 22"
export function picksText(picks = []) {
  const whole = picks.filter((p) => p.whole).map((p) => p.no);
  const cuts = picks.filter((p) => !p.whole).map((p) => `${fmtNum(p.take)} م من ${p.no}`);
  const parts = [];
  if (whole.length) parts.push(`توب ${whole.join('، ')}`);
  if (cuts.length) parts.push(`قص ${cuts.join('، ')}`);
  return parts.join(' · ');
}
