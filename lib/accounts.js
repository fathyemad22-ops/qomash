// الحسابات (الخزن): كاش / فودافون كاش / بنك …، ولكل نوع حساب أو أكتر.
// كل حركة خزنة بتتبع حساب (accountId). الحركات القديمة من غير accountId بتتبع الحساب الأساسي لنوعها (id = النوع).
// حسابات بحتة من غير Firebase عشان تتختبر لوحدها.

export const ACCOUNT_TYPES = [['cash', 'كاش'], ['instapay', 'إنستاباي'], ['vodafone', 'فودافون كاش'], ['cheque', 'شيك'], ['bank', 'تحويل بنكي']];
const TYPE_KEYS = ACCOUNT_TYPES.map(([k]) => k);
export const typeName = (k) => (ACCOUNT_TYPES.find(([t]) => t === k) || [, k])[1];
export const isType = (k) => TYPE_KEYS.includes(k);

const C = (x) => Math.round(Number(x || 0) * 100);

// الحسابات المتسجلة + الحساب الأساسي لكل نوع (لو لسه ماتسجلش بيبقى رصيده الافتتاحي 0)
export function accountsList(stored = []) {
  const byId = new Map(stored.map((a) => [a.id, a]));
  const out = [];
  for (const [k, label] of ACCOUNT_TYPES) {
    const a = byId.get(k);
    out.push({ id: k, type: k, name: label, opening: 0, openingDate: '', active: true, ...(a || {}), base: true });
  }
  for (const a of stored) if (!isType(a.id)) out.push({ opening: 0, openingDate: '', active: true, ...a, base: false });
  const order = (a) => TYPE_KEYS.indexOf(a.type);
  return out.sort((a, b) => order(a) - order(b) || (a.base ? -1 : b.base ? 1 : a.name.localeCompare(b.name, 'ar')));
}
export const accountOf = (m) => m.accountId || m.method;

// رصيد كل حساب في آخر يوم `date` (أو كل الحركات لو مفيش تاريخ).
// الرصيد الافتتاحي = الرصيد أول يوم openingDate قبل حركاته، فالحركات اللي قبله مش بتتحسب على الحساب.
// skip(m) = حركات تتشال من الحساب (تسويات تقفيل اليوم نفسه لما بيتعاد)
export function accountBalances(accounts, moves, date, skip = () => false) {
  const res = new Map(accounts.map((a) => [a.id, (!date || !a.openingDate || a.openingDate <= date) ? C(a.opening) : 0]));
  const from = new Map(accounts.map((a) => [a.id, a.openingDate || '']));
  for (const m of moves) {
    const id = accountOf(m);
    if (!res.has(id) || (date && m.date > date) || m.date < from.get(id) || skip(m)) continue;
    res.set(id, res.get(id) + (m.direction === 'in' ? 1 : -1) * C(m.amount));
  }
  return new Map([...res].map(([k, v]) => [k, v / 100]));
}

// صفوف تقفيل يوم: النظام (الرصيد المتوقع) والفعلي والفرق لكل حساب شغال.
// لو اليوم ده متقفل قبل كده، تسويات التقفيل القديم بتتشال من "النظام" (هتتعكس مع التقفيل الجديد)
export function closingRows(accounts, moves, date, actuals = {}, prev = null) {
  const skip = prev ? (m) => m.refType === 'closing' && m.refId === prev.id : () => false;
  const bal = accountBalances(accounts, moves, date, skip);
  return accounts.filter((a) => (a.active !== false || bal.get(a.id) !== 0) && (!a.openingDate || a.openingDate <= date)).map((a) => {
    const system = bal.get(a.id);
    const raw = actuals[a.id];
    const actual = raw === '' || raw === undefined || raw === null ? null : Number(raw);
    return { accountId: a.id, name: a.name, type: a.type, system, actual, diff: actual === null ? null : (C(actual) - C(system)) / 100 };
  });
}
export function closingTotals(rows) {
  const s = (k) => rows.reduce((t, r) => t + C(r[k]), 0) / 100;
  return { system: s('system'), actual: s('actual'), diff: s('diff') };
}
// التقفيل الشغال لكل يوم (اللي ماتعادش)
export function activeClosing(closings, date) {
  return closings.find((c) => c.date === date && c.status === 'active') || null;
}

export const MOVE_CATS = { sales: 'مبيعات', collection: 'تحصيل', purchases: 'مشتريات', supplierPayment: 'سداد مورد', expense: 'مصروف', reversal: 'عكس حركة', manual: 'يدوي', deposit: 'إيداع', withdraw: 'سحب', transfer: 'تحويل بين الحسابات', closingDiff: 'فرق تقفيل', opening: 'رصيد افتتاحي', quick: 'حساب سريع', bounced: 'شيك راجع', transport: 'نقل مشتريات' };

// كشف حركة حساب من `from` لـ `to`: رصيد أول المدة، وكل حركة برصيد جاري، ورصيد آخر المدة.
// الرصيد الافتتاحي بيظهر سطر يوم تاريخه، والحركات اللي قبل تاريخه مش على الحساب (زي الأرصدة بالظبط).
export function accountStatement(account, moves, from, to) {
  const start0 = account.openingDate || '';
  const ev = moves.filter((m) => accountOf(m) === account.id && m.date >= start0)
    .map((m) => ({ ...m, v: (m.direction === 'in' ? 1 : -1) * C(m.amount) }));
  if (account.openingDate && C(account.opening)) ev.push({ id: 'opening', date: account.openingDate, at: '', category: 'opening', note: 'رصيد افتتاحي', direction: account.opening > 0 ? 'in' : 'out', amount: Math.abs(account.opening), v: C(account.opening) });
  ev.sort((a, b) => a.date.localeCompare(b.date) || (a.at || '').localeCompare(b.at || ''));
  let bal = 0, tin = 0, tout = 0;
  for (const e of ev) if (from && e.date < from) bal += e.v;
  const opening = bal / 100;
  const rows = [];
  for (const e of ev) {
    if ((from && e.date < from) || (to && e.date > to)) continue;
    bal += e.v; if (e.v > 0) tin += e.v; else tout -= e.v;
    const { v, ...m } = e;
    rows.push({ ...m, in: v > 0 ? v / 100 : 0, out: v < 0 ? -v / 100 : 0, balance: bal / 100 });
  }
  return { opening, rows, totalIn: tin / 100, totalOut: tout / 100, closing: bal / 100 };
}

// إجماليات شاشة الحسابات: الكل، والكاش لوحده، والبنوك لوحدها
export function accountTotals(accounts, balances) {
  const sum = (f) => accounts.filter(f).reduce((t, a) => t + C(balances.get(a.id)), 0) / 100;
  return { all: sum(() => true), cash: sum((a) => a.type === 'cash'), bank: sum((a) => a.type === 'bank') };
}
