// منطق الوحدات والحسابات — بدون أي اعتماد على Firebase عشان يتختبر لوحده.

export const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

export function isMax2Decimals(n) {
  return Math.abs(r2(n) - Number(n)) < 1e-9;
}

// التحويل لمتر: توب (عدد صحيح) + متر (عشري بمنزلتين)
export function toMeters(tops, meters, topSize) {
  return r2((Number(tops) || 0) * Number(topSize) + (Number(meters) || 0));
}

// تقسيم رصيد بالمتر إلى توب كامل + متر
export function splitMeters(totalMeters, topSize) {
  const m = r2(totalMeters);
  const sign = m < 0 ? -1 : 1;
  const abs = Math.abs(m);
  const tops = Math.floor((abs + 1e-9) / Number(topSize));
  const rest = r2(abs - tops * Number(topSize));
  return { tops: tops * sign, meters: rest * sign, sign };
}

// الرقم السالب جوه كلام عربي بيتقلب ("1,505.00-")، فبنسبقه بعلامة اتجاه شمال-يمين مخفية (LRM) عشان يتعرض "-1,505.00"
export function fmtNum(n, digits = 2) {
  const s = Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return s.startsWith('-') ? `\u200E${s}` : s;
}
export const fmtMoney = (n) => fmtNum(n, 2);

// "3 توب + 12.50 متر (162.50 متر)"
export function formatQty(totalMeters, topSize) {
  const m = r2(totalMeters);
  const { tops, meters, sign } = splitMeters(m, topSize);
  const neg = sign < 0 ? '-' : '';
  const t = Math.abs(tops), mm = Math.abs(meters);
  let main;
  if (t && mm) main = `${t} توب + ${fmtNum(mm)} متر`;
  else if (t) main = `${t} توب`;
  else main = `${fmtNum(mm)} متر`;
  return `${neg}${main} (${fmtNum(m)} متر)`;
}

// سعر التوب الفعلي: لو متسجل يتاخد، غير كده سعر المتر × المعامل
export function effectiveTopPrice(pricePerMeter, pricePerTop, topSize) {
  return Number(pricePerTop) > 0 ? r2(pricePerTop) : r2(Number(pricePerMeter) * Number(topSize));
}

// سعر توب متسجل بإيد ومختلف عن سعر المتر × طول التوب → { stored, computed, diff } (وإلا null)
export function topPriceMismatch(it) {
  const ppt = Number(it.pricePerTop) || 0;
  if (!(ppt > 0)) return null;
  const computed = r2(Number(it.pricePerMeter) * Number(it.topSize));
  return Math.abs(ppt - computed) > 0.004 ? { stored: r2(ppt), computed, diff: r2(ppt - computed) } : null;
}
export const topMismatchText = (m, topSize) => `سعر التوب المتسجل ${fmtMoney(m.stored)} مختلف عن سعر المتر × ${topSize} = ${fmtMoney(m.computed)} (${m.diff < 0 ? 'أقل' : 'أكتر'} بـ ${fmtMoney(Math.abs(m.diff))} في التوب)`;

// التحقق من إدخال الكمية — يرجّع رسالة خطأ أو null
export function validateQtyInput(tops, meters) {
  const t = tops === '' || tops == null ? 0 : Number(tops);
  const m = meters === '' || meters == null ? 0 : Number(meters);
  if (!Number.isFinite(t) || !Number.isFinite(m)) return 'الكمية لازم تكون رقم';
  if (t < 0 || m < 0) return 'الكمية مينفعش تكون بالسالب';
  if (!Number.isInteger(t)) return 'عدد التوب لازم يكون رقم صحيح من غير كسور';
  if (!isMax2Decimals(m)) return 'المتر بحد أقصى منزلتين عشريتين (مثال 12.50)';
  if (t === 0 && m === 0) return 'اكتب الكمية بالتوب أو بالمتر';
  return null;
}

// حساب بند فاتورة
// topLens: أطوال التوبات الفعلية (لو مختلفة عن الطول الافتراضي). التوب اللي طوله = الافتراضي بيتحسب بسعر التوب،
// وأي توب طوله مختلف + الأمتار الزيادة بيتحسبوا بسعر المتر
export function calcLine({ tops = 0, meters = 0, topSize, pricePerMeter, pricePerTop, lineDiscount = 0, topLens = null }) {
  const t = Number(tops) || 0, m = Number(meters) || 0;
  const topPrice = effectiveTopPrice(pricePerMeter, pricePerTop, topSize);
  let qtyMeters, gross;
  if (Array.isArray(topLens) && topLens.length && topLens.length === t) {
    const lens = topLens.map((x) => r2(x));
    const nDef = lens.filter((x) => Math.abs(x - Number(topSize)) < 0.005).length;
    const other = r2(lens.filter((x) => Math.abs(x - Number(topSize)) >= 0.005).reduce((a, x) => a + x, 0));
    qtyMeters = r2(lens.reduce((a, x) => a + x, 0) + m);
    gross = r2(nDef * topPrice + (other + m) * Number(pricePerMeter));
  } else {
    qtyMeters = toMeters(t, m, topSize);
    gross = r2(t * topPrice + m * Number(pricePerMeter));
  }
  const lineTotal = r2(gross - (Number(lineDiscount) || 0));
  let unitInput = 'meter', qtyInput = m;
  if (t && m) { unitInput = 'mixed'; qtyInput = qtyMeters; }
  else if (t) { unitInput = 'top'; qtyInput = t; }
  return { tops: t, meters: m, qtyMeters, topPrice, gross, lineTotal, unitInput, qtyInput };
}

// إجمالي الفاتورة: مجموع البنود - خصم إجمالي + ضريبة (نسبة % على الصافي بعد الخصم)
export function calcInvoice(lines, invoiceDiscount = 0, taxRate = 0, paid = 0) {
  const subtotal = r2(lines.reduce((s, l) => s + Number(l.lineTotal || 0), 0));
  const afterDiscount = r2(subtotal - (Number(invoiceDiscount) || 0));
  const tax = r2(afterDiscount * (Number(taxRate) || 0) / 100);
  const total = r2(afterDiscount + tax);
  const remaining = r2(total - (Number(paid) || 0));
  return { subtotal, tax, total, remaining };
}

// الكمية زي ما اتكتبت في البند (مش إعادة تقسيم للمتر)، عشان الحساب يبان على الفاتورة
export function formatEntered(tops, meters) {
  const t = Number(tops) || 0, m = Number(meters) || 0;
  if (t && m) return `${t} توب + ${fmtNum(m)} متر`;
  if (t) return `${t} توب`;
  return `${fmtNum(m)} متر`;
}

// تقسيم بند للعرض: كام توب بسعر التوب، وكام متر بسعر المتر (التوب اللي طوله مختلف بيتحسب بالمتر)
export function lineParts(l) {
  const t = Number(l.tops) || 0;
  const lens = Array.isArray(l.topLens) && l.topLens.length === t && t ? l.topLens.map(Number) : null;
  const isDef = (x) => Math.abs(x - Number(l.topSize)) < 0.005;
  const nDef = lens ? lens.filter(isDef).length : t;
  const meterQty = r2((lens ? lens.filter((x) => !isDef(x)).reduce((a, x) => a + x, 0) : 0) + (Number(l.meters) || 0));
  return { nDef, meterQty };
}
