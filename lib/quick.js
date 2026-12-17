// الحساب السريع: ناس مش عملاء ولا موردين (اشترينا من / بعنا لـ / فلوس خرجت لـ / فلوس دخلت من)
// الرصيد = اللي عليه لينا (موجب) أو اللي ليه عندنا (سالب). حسابات بحتة من غير Firebase.

export const QUICK_TYPES = [['sold', 'بعنا لـ'], ['bought', 'اشترينا من'], ['in', 'فلوس دخلت من'], ['out', 'فلوس خرجت لـ']];
export const quickTypeName = (k) => (QUICK_TYPES.find(([t]) => t === k) || [, k])[1];
// بيع وشرا ليهم "مدفوع دلوقتي"، والفلوس اللي دخلت/خرجت المبلغ كله بيتحرك في الحساب
export const hasDeal = (type) => type === 'sold' || type === 'bought';

const C = (x) => Math.round(Number(x || 0) * 100);

// أثر القيد على رصيد الشخص (عليه لينا +)
export function effectOf(type, amount, paid = 0) {
  const a = C(amount), p = C(paid);
  if (type === 'sold') return (a - p) / 100;
  if (type === 'bought') return (p - a) / 100;
  if (type === 'in') return -a / 100;
  if (type === 'out') return a / 100;
  throw new Error(`نوع غير معروف: ${type}`);
}
// الفلوس اللي بتتحرك في الحساب (خزنة/بنك) وقت التسجيل
export function cashOf(type, amount, paid = 0) {
  if (type === 'sold') return { direction: 'in', amount: C(paid) / 100 };
  if (type === 'bought') return { direction: 'out', amount: C(paid) / 100 };
  if (type === 'in') return { direction: 'in', amount: C(amount) / 100 };
  return { direction: 'out', amount: C(amount) / 100 };
}

export function balanceText(b) {
  if (!C(b)) return 'خالص';
  return b > 0 ? 'عليه لينا' : 'ليه عندنا';
}

// رصيد كل شخص من القيود الشغالة
export function quickBalances(entries) {
  const m = new Map();
  for (const e of entries) if (e.status !== 'cancelled') m.set(e.personId, (m.get(e.personId) || 0) + C(e.effect));
  return new Map([...m].map(([k, v]) => [k, v / 100]));
}

// الناس مع أرصدتهم: اللي عليهم/ليهم فلوس الأول (الأكبر الأول)، وبعدين اللي خالصين بالاسم
export function quickPeopleList(people, entries) {
  const bal = quickBalances(entries);
  const last = new Map();
  for (const e of entries) if (!last.has(e.personId) || last.get(e.personId) < e.date) last.set(e.personId, e.date);
  return people.map((p) => ({ ...p, balance: bal.get(p.id) || 0, lastDate: last.get(p.id) || '' }))
    .sort((a, b) => (C(b.balance) !== 0) - (C(a.balance) !== 0) || Math.abs(b.balance) - Math.abs(a.balance) || a.name.localeCompare(b.name, 'ar'));
}
export function quickTotals(list) {
  let owe = 0, owed = 0;
  for (const p of list) { const v = C(p.balance); if (v > 0) owe += v; else owed -= v; }
  return { theyOwe: owe / 100, weOwe: owed / 100 };
}

// كشف شخص: القيود بالترتيب برصيد جاري (الملغي بيظهر من غير ما يأثر)
export function quickStatement(entries, personId) {
  let bal = 0;
  return entries.filter((e) => e.personId === personId)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.at || '').localeCompare(b.at || ''))
    .map((e) => { if (e.status !== 'cancelled') bal += C(e.effect); return { ...e, balance: bal / 100 }; });
}
