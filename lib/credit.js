// سياسة الآجل والأقساط الأسبوعية — حسابات بحتة (من غير Firebase) عشان تتختبر لوحدها. كله بالقرش.
const C = (n) => Math.round(Number(n || 0) * 100);
const E = (c) => c / 100;
const DAY = 86400000;
const t0 = (d) => Date.parse(`${d}T00:00:00Z`);
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (d, n) => iso(t0(d) + n * DAY);
export const daysBetween = (a, b) => Math.round((t0(b) - t0(a)) / DAY);
export const weekdayOf = (d) => new Date(t0(d)).getUTCDay(); // 0 الحد … 6 السبت
export const WEEKDAYS = [[6, 'السبت'], [0, 'الحد'], [1, 'الاتنين'], [2, 'التلات'], [3, 'الأربع'], [4, 'الخميس'], [5, 'الجمعة']];
export const weekdayName = (n) => WEEKDAYS.find(([k]) => k === Number(n))?.[1] || '';

// الإعدادات الافتراضية (بتتغير من الإعدادات ← سياسة الآجل)
export const CREDIT_DEFAULTS = { defaultCreditLimit: 0, defaultDownPct: 0, defaultWeeklyInstallment: 0, installmentDay: 6, lateGraceDays: 0, installmentsFrom: '' };
const setting = (s, k) => (s?.[k] === undefined || s?.[k] === null || s?.[k] === '' ? CREDIT_DEFAULTS[k] : s[k]);
const isSet = (v) => v !== undefined && v !== null && v !== '';

// السياسة الفعلية للعميل: اللي متحدد له، وإلا الافتراضي من الإعدادات
// customer.creditPolicy = { limit, downPct, weekly, from } — كل خانة فاضية (null) = الافتراضي
// creditLimit القديم (قبل السياسات) أكبر من صفر = حد خاص بالعميل
export function policyOf(customer, settings) {
  if (!customer || customer.id === 'cash') return { limit: 0, downPct: 0, weekly: 0, from: '', custom: {} };
  const cp = customer.creditPolicy || {};
  const custom = { limit: isSet(cp.limit) ? Number(cp.limit) : Number(customer.creditLimit) > 0 ? Number(customer.creditLimit) : null, downPct: isSet(cp.downPct) ? Number(cp.downPct) : null, weekly: isSet(cp.weekly) ? Number(cp.weekly) : null, from: isSet(cp.from) ? cp.from : null };
  const from = custom.from || setting(settings, 'installmentsFrom') || customer.openingDate || (customer.createdAt || '').slice(0, 10) || '2000-01-01';
  return {
    limit: custom.limit ?? Number(setting(settings, 'defaultCreditLimit')),
    downPct: custom.downPct ?? Number(setting(settings, 'defaultDownPct')),
    weekly: custom.weekly ?? Number(setting(settings, 'defaultWeeklyInstallment')),
    from, custom,
  };
}

// مواعيد الأقساط: كل أسبوع في يوم القسط، بعد تاريخ البداية ولحد asOf
export function dueDates(from, asOf, day) {
  const out = [];
  if (!from || !asOf || asOf <= from) return out;
  let d = addDays(from, 1);
  while (weekdayOf(d) !== Number(day)) d = addDays(d, 1);
  for (; d <= asOf; d = addDays(d, 7)) out.push(d);
  return out;
}

// حالة الأقساط في تاريخ asOf
// المطلوب عند كل ميعاد = المطلوب قبله + قسط، بحد أقصى الرصيد وقت البداية + المسحوب من بعدها لحد الميعاد
// المدفوع = كل الدائن (دفعات ومرتجعات) من بعد البداية. الدفعات بتغطي أقدم قسط الأول
// المستحق = المطلوب لحد النهارده − المدفوع (ومش أكتر من الرصيد). أيام التأخير من أقدم قسط مااتغطّاش
export function installmentStatus(entries, policy, asOf, { day = 6, grace = 0 } = {}) {
  const W = C(policy?.weekly);
  if (!W) return null;
  const S = policy.from;
  let startBal = 0, bal = 0;
  for (const x of entries) { if (x.date > asOf) break; bal += x.debit - x.credit; if (x.date <= S) startBal += x.debit - x.credit; }
  // الفلوس اللي اتدفعت مع الفاتورة نفسها مش قسط: الفاتورة بتتحسب بالباقي منها بس
  const withInv = new Map();
  for (const x of entries) if (x.invoiceId && x.credit) withInv.set(x.invoiceId, (withInv.get(x.invoiceId) || 0) + x.credit);
  const after = entries.filter((x) => x.date > S && x.date <= asOf && !(x.invoiceId && x.credit))
    .map((x) => (x.kind === 'invoice' && withInv.has(x.id) ? { ...x, debit: Math.max(0, x.debit - withInv.get(x.id)) } : x));
  const paid = after.reduce((s, x) => s + x.credit, 0);
  const dates = dueDates(S, asOf, day);
  // كل ميعاد بيزوّد قسط واحد بس، ومش أكتر من اللي اتسحب لحد الميعاد ده (العميل اللي لسه ماخدش مش عليه قسط)
  const cap = (d) => startBal + after.filter((x) => x.date <= d).reduce((s, x) => s + x.debit, 0);
  let required = 0, oldest = null;
  for (const d of dates) { required = Math.max(0, Math.min(required + W, cap(d))); if (!oldest && required > paid) oldest = d; }
  const due = Math.max(0, Math.min(required - paid, bal));
  const lateDays = due > 0 && oldest ? daysBetween(oldest, asOf) : 0;
  let next = addDays(asOf, 1);
  while (next <= S || weekdayOf(next) !== Number(day)) next = addDays(next, 1);
  return {
    weekly: E(W), from: S, count: dates.length, required: E(required), paid: E(paid), due: E(due), balance: E(bal),
    oldestDue: due > 0 ? oldest : null, lateDays, isLate: due > 0 && lateDays > Number(grace || 0), nextDate: bal > 0 ? next : null,
  };
}

// مخالفات سياسة الآجل لفاتورة: inv = { total, paid, remaining }. bal = رصيد العميل من غير الفاتورة دي، status = حالة الأقساط
export function policyViolations(inv, policy, bal, status) {
  const v = [];
  if (!(inv.remaining > 0)) return v;
  const after = E(C(bal) + C(inv.remaining));
  if (policy.limit > 0 && after > policy.limit + 1e-9) v.push(`هيعدّي حد الائتمان: رصيده ${fmt(bal)} + المتبقي ${fmt(inv.remaining)} = ${fmt(after)}، والحد ${fmt(policy.limit)}`);
  if (policy.downPct > 0) {
    const min = Math.ceil(C(inv.total) * policy.downPct / 100) / 100;
    if (inv.paid < min - 1e-9) v.push(`المقدم ${fmt(inv.paid)} أقل من ${fmtP(policy.downPct)}% من الفاتورة (لازم ${fmt(min)} على الأقل)`);
  }
  if (status?.isLate) v.push(`متأخر في الأقساط: مستحق عليه ${fmt(status.due)} من ${status.lateDays} يوم`);
  return v;
}
const fmt = (n) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtP = (n) => String(Math.round(Number(n) * 100) / 100);

// تقرير أسبوعي بالمستحق: الأسبوع [ws .. ws+6]
// متأخر من قبل = المستحق آخر يوم قبل الأسبوع. قسط الأسبوع = الأقساط اللي ميعادها جوه الأسبوع
// المطلوب = اللي لازم يدفعه في الأسبوع عشان يبقى منتظم. الباقي = المستحق آخر الأسبوع
export function weeklyDue(parties, settings, ws, asOf) {
  const we = addDays(ws, 6), before = addDays(ws, -1), end = asOf && asOf < we ? asOf : we;
  const opt = { day: setting(settings, 'installmentDay'), grace: setting(settings, 'lateGraceDays') };
  const rows = [];
  for (const d of parties) {
    const c = d.party;
    const pol = policyOf(c, settings);
    if (!pol.weekly) continue;
    const s0 = installmentStatus(d.entries, pol, before, opt);
    const s1 = installmentStatus(d.entries, pol, we, opt);
    const sNow = installmentStatus(d.entries, pol, end, opt);
    if (!s1 || (!s1.balance && !s0.due && !(s1.paid - s0.paid))) continue;
    const weekInst = E(C(s1.required) - C(s0.required));
    const paidWeek = E(C(sNow.paid) - C(s0.paid));
    const needed = E(Math.max(0, C(s1.required) - C(s0.paid)));
    rows.push({ id: c.id, name: c.name, phone: c.phone || '', weekly: pol.weekly, before: s0.due, weekInst, needed, paid: paidWeek, remaining: E(Math.max(0, C(needed) - C(paidWeek))), balance: sNow.balance });
  }
  rows.sort((a, b) => b.remaining - a.remaining || a.name.localeCompare(b.name, 'ar'));
  const sum = (k) => E(rows.reduce((s, r) => s + C(r[k]), 0));
  return { from: ws, to: we, rows, total: { before: sum('before'), weekInst: sum('weekInst'), needed: sum('needed'), paid: sum('paid'), remaining: sum('remaining') } };
}
// بداية أسبوع التقرير: اليوم اللي بعد يوم القسط (فالقسط بيبقى آخر يوم في الأسبوع)
export function reportWeekStart(d, day) {
  let s = d;
  const first = (Number(day) + 1) % 7;
  while (weekdayOf(s) !== first) s = addDays(s, -1);
  return s;
}

// شاشة المتأخرين: كل عميل عليه قسط مستحق، الأكتر تأخير الأول
export function lateList(parties, settings, asOf) {
  const opt = { day: setting(settings, 'installmentDay'), grace: setting(settings, 'lateGraceDays') };
  const rows = [];
  for (const d of parties) {
    const pol = policyOf(d.party, settings);
    const st = installmentStatus(d.entries, pol, asOf, opt);
    if (!st || !(st.due > 0)) continue;
    const lastPay = [...d.entries].reverse().find((x) => x.kind === 'payment' && x.date <= asOf);
    rows.push({ id: d.party.id, name: d.party.name, phone: d.party.phone || '', ...st, lastPay: lastPay?.date || null });
  }
  rows.sort((a, b) => Number(b.isLate) - Number(a.isLate) || b.lateDays - a.lateDays || b.due - a.due);
  return rows;
}
export const creditSetting = setting;
