// استيراد إكسل: القوالب والتحقق صف بصف — بحت (من غير Firebase)
export const TEMPLATES = {
  items: {
    title: 'الأصناف', file: 'قالب الأصناف',
    cols: [['code', 'الكود', true], ['name', 'الاسم', true], ['category', 'التصنيف'], ['topSize', 'معامل التوب'], ['pricePerMeter', 'سعر المتر', true], ['pricePerTop', 'سعر التوب'], ['minStockMeters', 'الحد الأدنى بالمتر'], ['notes', 'ملاحظات']],
    help: ['الكود لازم ميتكررش (لا في الملف ولا في الأصناف الموجودة)', 'معامل التوب رقم صحيح، ولو فاضي هيبقى 50', 'سعر التوب اختياري: لو فاضي بيتحسب سعر المتر × المعامل'],
  },
  customers: {
    title: 'العملاء', file: 'قالب العملاء',
    cols: [['name', 'الاسم', true], ['phone', 'الموبايل'], ['address', 'العنوان'], ['openingBalance', 'الرصيد الافتتاحي'], ['openingDate', 'تاريخ الرصيد'], ['creditLimit', 'حد الائتمان'], ['notes', 'ملاحظات']],
    help: ['الاسم لازم ميتكررش', 'الرصيد الافتتاحي: موجب = العميل عليه، سالب = ليه عندك', 'تاريخ الرصيد مطلوب لو فيه رصيد (بالشكل 2026-12-01)', 'حد الائتمان صفر أو فاضي = من غير حد'],
  },
  suppliers: {
    title: 'الموردين', file: 'قالب الموردين',
    cols: [['name', 'الاسم', true], ['phone', 'الموبايل'], ['address', 'العنوان'], ['openingBalance', 'الرصيد الافتتاحي'], ['openingDate', 'تاريخ الرصيد'], ['notes', 'ملاحظات']],
    help: ['الاسم لازم ميتكررش', 'الرصيد الافتتاحي: موجب = عليك للمورد، سالب = ليك عنده', 'تاريخ الرصيد مطلوب لو فيه رصيد (بالشكل 2026-12-01)'],
  },
  openingStock: {
    title: 'أرصدة المخزون الافتتاحية', file: 'قالب أرصدة المخزون',
    cols: [['code', 'كود الصنف', true], ['tops', 'توب'], ['meters', 'متر'], ['costPerMeter', 'تكلفة المتر'], ['warehouse', 'المخزن']],
    help: ['الصنف لازم يكون موجود في الأصناف', 'اكتب توب (عدد صحيح) أو متر أو الاتنين', 'المخزن اختياري: لو فاضي هيبقى المخزن الرئيسي، ولو مكتوب لازم يطابق اسم مخزن موجود'],
  },
};

const AR = '٠١٢٣٤٥٦٧٨٩';
const isEmpty = (v) => v === null || v === undefined || String(v).trim() === '';
export function toNum(v) {
  if (typeof v === 'number') return v;
  const s = String(v).trim().replace(/[٠-٩]/g, (d) => AR.indexOf(d)).replace(/٫/g, '.').replace(/[,٬\s]/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return NaN;
  return Number(s);
}
const pad = (n) => String(n).padStart(2, '0');
export function toDate(v) {
  if (v instanceof Date && !isNaN(v)) return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
  const s = String(v).trim().replace(/[٠-٩]/g, (d) => AR.indexOf(d));
  let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (m) return valid(+m[3], +m[2], +m[1]);
  return null;
}
function valid(y, mo, d) {
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? `${y}-${pad(mo)}-${pad(d)}` : null;
}
const dec2 = (n) => Math.abs(Math.round(n * 100) / 100 - n) < 1e-9;
const norm = (h) => String(h ?? '').replace(/\*/g, '').replace(/\s+/g, ' ').trim();

// aoa: صفوف الشيت (أول صف = العناوين). ctx: { existingCodes:Set, existingNames:Set, itemsByCode:Map, warehousesByName:Map }
export function validateSheet(kind, aoa, ctx) {
  const T = TEMPLATES[kind];
  const errors = [], records = [];
  if (!aoa.length) return { records, errors: [{ row: 1, msg: 'الملف فاضي' }], count: 0 };
  const header = aoa[0].map(norm);
  const idx = {};
  for (const [key, label, req] of T.cols) {
    const i = header.indexOf(label);
    if (i < 0 && req) errors.push({ row: 1, msg: `العمود "${label}" مش موجود في أول صف. استخدم القالب من غير ما تغيّر العناوين` });
    idx[key] = i;
  }
  if (errors.length) return { records, errors, count: 0 };
  const get = (r, k) => (idx[k] >= 0 ? r[idx[k]] : '');
  const seen = new Map();
  const dataRows = aoa.slice(1).map((r, i) => ({ r, row: i + 2 })).filter(({ r }) => r.some((v) => !isEmpty(v)));
  for (const { r, row } of dataRows) {
    const errs = [];
    const req = (k, label) => { const v = get(r, k); if (isEmpty(v)) { errs.push(`"${label}" فاضي وهو مطلوب`); return ''; } return String(v).trim(); };
    const num = (k, label, { required = false, int = false, min = null, def = 0 } = {}) => {
      const v = get(r, k);
      if (isEmpty(v)) { if (required) errs.push(`"${label}" فاضي وهو مطلوب`); return def; }
      const n = toNum(v);
      if (!Number.isFinite(n)) { errs.push(`"${label}" لازم يكون رقم (المكتوب: ${String(v).trim()})`); return def; }
      if (int && !Number.isInteger(n)) errs.push(`"${label}" لازم يكون رقم صحيح من غير كسور`);
      else if (!int && !dec2(n)) errs.push(`"${label}" بحد أقصى منزلتين عشريتين`);
      if (min !== null && n < min) errs.push(`"${label}" مينفعش يكون أقل من ${min}`);
      return n;
    };
    const txt = (k) => String(get(r, k) ?? '').trim();
    let rec;
    if (kind === 'items') {
      const code = req('code', 'الكود');
      rec = { code, name: req('name', 'الاسم'), category: txt('category'), topSize: num('topSize', 'معامل التوب', { int: true, min: 1, def: 50 }), pricePerMeter: num('pricePerMeter', 'سعر المتر', { required: true, min: 0 }), pricePerTop: num('pricePerTop', 'سعر التوب', { min: 0 }), minStockMeters: num('minStockMeters', 'الحد الأدنى بالمتر', { min: 0 }), notes: txt('notes') };
      const key = code.toUpperCase();
      if (code && ctx.existingCodes?.has(key)) errs.push(`الكود "${code}" موجود بالفعل في الأصناف`);
      if (code && seen.has(key)) errs.push(`الكود "${code}" متكرر في الملف (صف ${seen.get(key)})`);
      if (code) seen.set(key, row);
    } else if (kind === 'customers' || kind === 'suppliers') {
      const name = req('name', 'الاسم');
      rec = { name, phone: txt('phone'), address: txt('address'), openingBalance: num('openingBalance', 'الرصيد الافتتاحي'), openingDate: '', creditLimit: kind === 'customers' ? num('creditLimit', 'حد الائتمان', { min: 0 }) : 0, notes: txt('notes') };
      const dv = get(r, 'openingDate');
      if (!isEmpty(dv)) { rec.openingDate = toDate(dv) || ''; if (!rec.openingDate) errs.push(`"تاريخ الرصيد" مش تاريخ صحيح (المكتوب: ${String(dv).trim()}). اكتبه بالشكل 2026-12-01`); }
      if (rec.openingBalance && !rec.openingDate && isEmpty(dv)) errs.push('فيه رصيد افتتاحي من غير "تاريخ الرصيد"');
      if (name && ctx.existingNames?.has(name)) errs.push(`الاسم "${name}" موجود بالفعل`);
      if (name && seen.has(name)) errs.push(`الاسم "${name}" متكرر في الملف (صف ${seen.get(name)})`);
      if (name) seen.set(name, row);
    } else if (kind === 'openingStock') {
      const code = req('code', 'كود الصنف');
      const tops = num('tops', 'توب', { int: true, min: 0 }), meters = num('meters', 'متر', { min: 0 });
      const item = code ? ctx.itemsByCode?.get(code.toUpperCase()) : null;
      if (code && !item) errs.push(`الصنف "${code}" مش موجود في الأصناف. استورد الأصناف الأول`);
      if (!errs.length && !tops && !meters) errs.push('اكتب الكمية في "توب" أو "متر"');
      const whText = txt('warehouse');
      const wh = whText ? ctx.warehousesByName?.get(whText) : { id: 'main' };
      if (!wh) errs.push(`المخزن "${whText}" مش موجود. المخازن الموجودة: ${[...(ctx.warehousesByName?.keys() || [])].join('، ')}`);
      rec = { code, itemId: item?.id, itemName: item?.name, topSize: item?.topSize, tops, meters, qtyMeters: item ? Math.round((tops * item.topSize + meters) * 100) / 100 : 0, costPerMeter: num('costPerMeter', 'تكلفة المتر', { min: 0 }), warehouseId: wh?.id, warehouseName: whText || 'المخزن الرئيسي' };
    }
    if (errs.length) errors.push(...errs.map((msg) => ({ row, msg })));
    else records.push({ ...rec, _row: row });
  }
  if (!dataRows.length) errors.push({ row: 2, msg: 'مفيش صفوف بيانات تحت العناوين' });
  return { records, errors, count: dataRows.length, preview: dataRows.slice(0, 10).map(({ r, row }) => ({ row, cells: T.cols.map(([k]) => (idx[k] >= 0 ? r[idx[k]] : '')) })) };
}
