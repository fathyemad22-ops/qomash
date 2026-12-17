// حسابات التقارير ولوحة التحكم — بحتة (من غير Firebase) عشان تتختبر لوحدها. كله بالقرش.
const C = (n) => Math.round(Number(n || 0) * 100);
const E = (c) => c / 100;
const inRange = (d, from, to) => (!from || d >= from) && (!to || d <= to);

// قيمة البند الصافية بعد خصم البند والخصم الإجمالي والضريبة (نفس اللي المرتجع بيتحسب بيه)
// صافي البند: نصيبه من الإجمالي بعد الخصم والضريبة، من غير الشحن/المشال (مش بيع صنف)
// «المبيعات» في كل التقارير = من غير الضريبة (الضريبة فلوس للحكومة مش إيراد)، والشحن داخل فيها
export const lineNet = (inv, l) => (inv.subtotal ? Math.round(C(l.lineTotal) * (C(inv.total) - C(inv.shipping || 0) - C(inv.tax)) / C(inv.subtotal)) : 0);
// صافي الفاتورة من غير ضريبة (بالقرش)
export const invNet = (x) => C(x.total) - C(x.tax);
// المرتجع بيتحسب شامل نصيبه من الضريبة؛ في التقارير بيتشال منه نصيب الضريبة بنفس نسبة فاتورته
export const retNet = (amount, inv) => {
  const base = inv ? C(inv.total) - C(inv.shipping || 0) : 0;
  return inv && C(inv.tax) && base ? Math.round(C(amount) * (base - C(inv.tax)) / base) : C(amount);
};
const byId = (invoices) => new Map(invoices.map((x) => [x.id, x]));

const posted = (invoices) => invoices.filter((x) => x.status === 'posted');
const activeSaleReturns = (returns) => returns.filter((r) => r.kind === 'sale' && r.status !== 'cancelled');

// بداية الأسبوع السبت
function weekStart(d) {
  const t = Date.parse(`${d}T00:00:00Z`);
  const dow = new Date(t).getUTCDay(); // 6 = السبت
  const off = (dow + 1) % 7;
  return new Date(t - off * 86400000).toISOString().slice(0, 10);
}
export function periodKey(d, group) {
  if (group === 'month') return d.slice(0, 7);
  if (group === 'week') return weekStart(d);
  return d;
}

// مبيعات فترة مجمّعة يومي/أسبوعي/شهري: عدد الفواتير، المبيعات، المرتجعات، الصافي
export function salesByPeriod(invoices, returns, from, to, group = 'day') {
  const m = new Map();
  const row = (k) => { if (!m.has(k)) m.set(k, { key: k, count: 0, sales: 0, returns: 0 }); return m.get(k); };
  const ib = byId(invoices);
  for (const x of posted(invoices)) if (inRange(x.date, from, to)) { const r = row(periodKey(x.date, group)); r.count++; r.sales += invNet(x); }
  for (const r0 of activeSaleReturns(returns)) if (inRange(r0.date, from, to)) row(periodKey(r0.date, group)).returns += retNet(r0.amount, ib.get(r0.invoiceId));
  const rows = [...m.values()].sort((a, b) => a.key.localeCompare(b.key)).map((r) => ({ ...r, net: E(r.sales - r.returns), sales: E(r.sales), returns: E(r.returns) }));
  return { rows, total: sumRows(rows, ['count', 'sales', 'returns', 'net']) };
}

function sumRows(rows, keys) {
  return Object.fromEntries(keys.map((k) => [k, k === 'count' || k === 'meters' ? rows.reduce((s, r) => s + r[k], 0) : E(rows.reduce((s, r) => s + C(r[k]), 0))]));
}

// مبيعات بالصنف: أمتار وقيمة، ناقص المرتجع
export function salesByItem(invoices, returns, from, to) {
  const m = new Map();
  const row = (id, l) => { if (!m.has(id)) m.set(id, { itemId: id, code: l.itemCode || '', name: l.itemName, topSize: l.topSize, meters: 0, value: 0, retMeters: 0, retValue: 0 }); return m.get(id); };
  const ib = byId(invoices);
  for (const x of posted(invoices)) {
    if (!inRange(x.date, from, to)) continue;
    for (const l of x.lines) { const r = row(l.itemId, l); r.meters += C(l.qtyMeters); r.value += lineNet(x, l); }
  }
  for (const r0 of activeSaleReturns(returns)) {
    if (!inRange(r0.date, from, to)) continue;
    for (const l of r0.lines) { const r = row(l.itemId, l); r.retMeters += C(l.qtyMeters); r.retValue += retNet(l.amount, ib.get(r0.invoiceId)); }
  }
  const rows = [...m.values()].map((r) => ({ ...r, netMeters: E(r.meters - r.retMeters), netValue: E(r.value - r.retValue), meters: E(r.meters), value: E(r.value), retMeters: E(r.retMeters), retValue: E(r.retValue) }))
    .sort((a, b) => b.netValue - a.netValue);
  return { rows, total: sumRows(rows, ['value', 'retValue', 'netValue']) };
}

// مبيعات بالعميل
export function salesByCustomer(invoices, returns, from, to) {
  const m = new Map();
  const row = (id, name) => { if (!m.has(id)) m.set(id, { customerId: id, name, count: 0, sales: 0, returns: 0 }); return m.get(id); };
  const ib = byId(invoices);
  for (const x of posted(invoices)) if (inRange(x.date, from, to)) { const r = row(x.customerId, x.customerName); r.count++; r.sales += invNet(x); }
  for (const r0 of activeSaleReturns(returns)) if (inRange(r0.date, from, to)) row(r0.partyId, r0.partyName).returns += retNet(r0.amount, ib.get(r0.invoiceId));
  const rows = [...m.values()].map((r) => ({ ...r, net: E(r.sales - r.returns), sales: E(r.sales), returns: E(r.returns) })).sort((a, b) => b.net - a.net);
  return { rows, total: sumRows(rows, ['count', 'sales', 'returns', 'net']) };
}

// تكلفة المتر وقت البيع: من حركة الصرف بتاعة الفاتورة (متوسط التكلفة لحظتها)
export function saleCostMap(moves) {
  const m = new Map();
  for (const x of moves) if (x.refType === 'salesInvoice') m.set(`${x.refId}__${x.itemId}`, Number(x.costPerMeter || 0));
  return m;
}

// أرباح تقديرية = صافي سعر البيع − (الأمتار × متوسط تكلفة المتر وقت البيع)، والمرتجع بيتخصم من الاتنين
export function profit(invoices, returns, costMap, from, to, itemsById = new Map()) {
  const m = new Map();
  const row = (id, l) => { if (!m.has(id)) m.set(id, { itemId: id, code: l.itemCode || itemsById.get(id)?.code || '', name: l.itemName, revenue: 0, cost: 0, meters: 0 }); return m.get(id); };
  const invById = new Map(invoices.map((x) => [x.id, x]));
  for (const x of posted(invoices)) {
    if (!inRange(x.date, from, to)) continue;
    for (const l of x.lines) {
      const cpm = costMap.get(`${x.id}__${l.itemId}`) ?? Number(itemsById.get(l.itemId)?.avgCostPerMeter || 0);
      const r = row(l.itemId, l); r.revenue += lineNet(x, l); r.cost += Math.round(l.qtyMeters * cpm * 100); r.meters += C(l.qtyMeters);
    }
  }
  for (const r0 of activeSaleReturns(returns)) {
    if (!inRange(r0.date, from, to)) continue;
    const inv = invById.get(r0.invoiceId);
    for (const l of r0.lines) {
      const cpm = costMap.get(`${r0.invoiceId}__${l.itemId}`) ?? Number(itemsById.get(l.itemId)?.avgCostPerMeter || 0);
      const r = row(l.itemId, { itemName: l.itemName, itemCode: inv?.lines[l.lineIndex]?.itemCode });
      r.revenue -= retNet(l.amount, inv); r.cost -= Math.round(l.qtyMeters * cpm * 100); r.meters -= C(l.qtyMeters);
    }
  }
  // السطور الحرة والشحن مش على صنف: سطرين لوحدهم عشان إجمالي التقرير = إجمالي المبيعات
  let ex = 0, sh = 0;
  for (const x of posted(invoices)) {
    if (!inRange(x.date, from, to)) continue;
    sh += C(x.shipping);
    // بالفرق: ولو أقل من 5 قروش يبقى تقريب بنود مش سطر حر
    if ((x.extras || []).length) { const d = invNet(x) - C(x.shipping) - x.lines.reduce((s, l) => s + lineNet(x, l), 0); if (Math.abs(d) >= 5) ex += d; }
  }
  const special = [[ex, 'سطور حرة'], [sh, 'شحن / مشال']].filter(([v]) => v).map(([v, name]) => ({ itemId: '', code: '', name, revenue: v, cost: 0, meters: 0, special: true }));
  const rows = [...m.values(), ...special].map((r) => ({ ...r, profit: E(r.revenue - r.cost), margin: r.revenue ? Math.round((r.revenue - r.cost) * 1000 / r.revenue) / 10 : 0, revenue: E(r.revenue), cost: E(r.cost), meters: E(r.meters) }))
    .sort((a, b) => (a.special ? 1 : 0) - (b.special ? 1 : 0) || b.profit - a.profit);
  const total = sumRows(rows, ['revenue', 'cost', 'profit']);
  total.margin = total.revenue ? Math.round(C(total.profit) * 1000 / C(total.revenue)) / 10 : 0;
  return { rows, total };
}

const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

// مخزون راكد: صنف عنده رصيد ومتباعش منه من N يوم أو أكتر
export function stagnant(items, moves, asOf, days = 60) {
  const lastSale = new Map();
  for (const x of moves) if (x.refType === 'salesInvoice' && x.date <= asOf && (!lastSale.has(x.itemId) || x.date > lastSale.get(x.itemId))) lastSale.set(x.itemId, x.date);
  const rows = items.filter((i) => Number(i.stockMeters || 0) > 0).map((i) => {
    const ls = lastSale.get(i.id) || null;
    const ref = ls || (i.createdAt || '').slice(0, 10) || asOf;
    return { itemId: i.id, code: i.code, name: i.name, topSize: i.topSize, stockMeters: Number(i.stockMeters), lastSale: ls, idleDays: daysBetween(ref, asOf), value: E(Math.round(Number(i.stockMeters) * Number(i.avgCostPerMeter || 0) * 100)) };
  }).filter((r) => r.idleDays >= days).sort((a, b) => b.idleDays - a.idleDays);
  return { rows, total: { value: E(rows.reduce((s, r) => s + C(r.value), 0)) } };
}

// حركة صنف: رصيد أول الفترة + الحركات برصيد جاري (كل المخازن أو مخزن واحد)
export function itemMovement(moves, itemId, from, to, warehouseId = '') {
  const list = moves.filter((x) => x.itemId === itemId && (!warehouseId || x.warehouseId === warehouseId)).sort((a, b) => a.date.localeCompare(b.date) || (a.at || '').localeCompare(b.at || ''));
  let bal = 0; const rows = []; let inQ = 0, outQ = 0;
  for (const x of list) {
    const q = C(x.qtyMeters);
    if (from && x.date < from) { bal += q; continue; }
    if (to && x.date > to) break;
    if (!rows.length) rows.push({ opening: true, date: from || '', balance: E(bal) });
    bal += q; if (q > 0) inQ += q; else outQ -= q;
    rows.push({ ...x, inQty: q > 0 ? E(q) : 0, outQty: q < 0 ? E(-q) : 0, balance: E(bal) });
  }
  if (!rows.length) rows.push({ opening: true, date: from || '', balance: E(bal) });
  return { rows, totalIn: E(inQ), totalOut: E(outQ), closing: E(bal) };
}

// لوحة التحكم
export function dashboard({ invoices, payments, expenses, cashMoves, items, agingByCustomer, today, termsDays = 30 }) {
  const sales = posted(invoices).filter((x) => x.date === today);
  const coll = payments.filter((p) => p.partyType === 'customer' && p.status !== 'cancelled' && p.date === today);
  const exp = expenses.filter((x) => x.status !== 'cancelled' && x.date === today);
  let cash = 0;
  for (const m of cashMoves) if (m.method === 'cash' && m.date === today) cash += (m.direction === 'in' ? 1 : -1) * C(m.amount);
  const debtors = agingByCustomer.filter((r) => r.balance > 0).sort((a, b) => b.balance - a.balance).slice(0, 5);
  const low = items.filter((i) => Number(i.minStockMeters || 0) > 0 && Number(i.stockMeters || 0) < Number(i.minStockMeters)).sort((a, b) => (a.stockMeters / a.minStockMeters) - (b.stockMeters / b.minStockMeters));
  const overdue = [];
  for (const r of agingByCustomer) for (const o of r.open) if (o.kind === 'invoice' && o.days > termsDays) overdue.push({ ...o, customerId: r.customerId, customerName: r.name, lateDays: o.days - termsDays });
  overdue.sort((a, b) => b.days - a.days);
  return {
    salesToday: E(sales.reduce((s, x) => s + C(x.total), 0)), salesCount: sales.length,
    collectionsToday: E(coll.reduce((s, x) => s + C(x.amount), 0)),
    expensesToday: E(exp.reduce((s, x) => s + C(x.amount), 0)),
    netCashToday: E(cash), debtors, low, overdue,
  };
}

// ملخص يوم (لصورة تقفيل اليوم): المبيعات والتحصيل والمرتجعات والمصاريف وسداد الموردين في التاريخ ده
// نقل المشتريات اللي اتدفع من حساب (صافي بعد العكس) في فترة — مش مصروف، داخل في تكلفة البضاعة، بس فلوسه خرجت فعلاً
export function transportPaid(cashMoves, from, to = from) {
  const inR = (m) => m.date >= from && m.date <= to;
  const c = cashMoves.reduce((s, m) => s + (inR(m) && m.category === 'transport' ? C(m.amount) : inR(m) && m.refType === 'purchaseTransportCancel' ? -C(m.amount) : 0), 0);
  return E(c);
}
export function dayClosing(date, { invoices = [], payments = [], returns = [], expenses = [], cashMoves = [] }) {
  const sales = posted(invoices).filter((x) => x.date === date);
  const coll = payments.filter((p) => p.partyType === 'customer' && !p.invoiceId && p.status !== 'cancelled' && p.date === date);
  const supPay = payments.filter((p) => p.partyType === 'supplier' && !p.invoiceId && p.status !== 'cancelled' && p.date === date);
  const ret = activeSaleReturns(returns).filter((r) => r.date === date);
  const exp = expenses.filter((x) => x.status !== 'cancelled' && x.date === date);
  const sum = (a, k) => E(a.reduce((s, x) => s + C(x[k]), 0));
  return {
    date,
    salesCount: sales.length, salesTotal: sum(sales, 'total'), salesPaid: sum(sales, 'paid'), salesCredit: sum(sales, 'remaining'),
    collectCount: coll.length, collectTotal: sum(coll, 'amount'),
    returnsTotal: sum(ret, 'amount'), expensesTotal: sum(exp, 'amount'), transportTotal: transportPaid(cashMoves, date), supplierPaid: sum(supPay, 'amount'),
  };
}

// ===== المرحلة 10 =====
// المكسب الحقيقي = المبيعات − الضريبة − المرتجعات − تكلفة البضاعة المباعة − المصاريف − عجز الجرد
// عجز الجرد = قيمة فرق الجرد بالتكلفة (النقص بيطرح، والزيادة بتقلل العجز)
export function realProfit({ invoices, returns, moves, expenses }, from, to, itemsById = new Map()) {
  const inv = posted(invoices).filter((x) => inRange(x.date, from, to));
  const ret = activeSaleReturns(returns).filter((r) => inRange(r.date, from, to));
  const ib = byId(invoices);
  const sales = inv.reduce((s, x) => s + invNet(x), 0);
  const tax = inv.reduce((s, x) => s + C(x.tax), 0); // للعلم بس: مش داخلة في المبيعات
  const returnsV = ret.reduce((s, r) => s + retNet(r.amount, ib.get(r.invoiceId)), 0);
  const cost = C(profit(invoices, returns, saleCostMap(moves), from, to, itemsById).total.cost);
  const exp = expenses.filter((x) => x.status !== 'cancelled' && inRange(x.date, from, to)).reduce((s, x) => s + C(x.amount), 0);
  const shortage = -moves.filter((m) => m.type === 'adjust' && inRange(m.date, from, to)).reduce((s, m) => s + Math.round(Number(m.qtyMeters || 0) * Number(m.costPerMeter || 0) * 100), 0);
  const net = sales - returnsV - cost - exp - shortage;
  return { sales: E(sales), tax: E(tax), returns: E(returnsV), cost: E(cost), expenses: E(exp), shortage: E(shortage), profit: E(net) };
}

// مبيعات الموظفين: بحسب اللي رحّل الفاتورة، والمرتجع بيتخصم من صاحب الفاتورة الأصلية
export function salesByUser(invoices, returns, users, from, to) {
  const name = new Map(users.map((u) => [u.id, u.name || u.email || '']));
  const m = new Map();
  const row = (uid) => { const k = uid || ''; if (!m.has(k)) m.set(k, { userId: k, name: name.get(k) || 'مش معروف', count: 0, sales: 0, returns: 0 }); return m.get(k); };
  const invById = new Map(invoices.map((x) => [x.id, x]));
  for (const x of posted(invoices)) if (inRange(x.date, from, to)) { const r = row(x.userId); r.count += 1; r.sales += invNet(x); }
  for (const r0 of activeSaleReturns(returns)) if (inRange(r0.date, from, to)) { const iv = invById.get(r0.invoiceId); row(iv?.userId).returns += retNet(r0.amount, iv); }
  const rows = [...m.values()].map((r) => ({ ...r, net: E(r.sales - r.returns), sales: E(r.sales), returns: E(r.returns) })).sort((a, b) => b.net - a.net);
  return { rows, total: { count: rows.reduce((s, r) => s + r.count, 0), ...sumRows(rows, ['sales', 'returns', 'net']) } };
}

// المصروفات بالبند (من غير الملغي)
export function expensesByCat(expenses, from, to) {
  const m = new Map();
  for (const x of expenses) if (x.status !== 'cancelled' && inRange(x.date, from, to)) { const r = m.get(x.category) || { category: x.category, count: 0, amount: 0 }; r.count += 1; r.amount += C(x.amount); m.set(x.category, r); }
  const rows = [...m.values()].map((r) => ({ ...r, amount: E(r.amount) })).sort((a, b) => b.amount - a.amount);
  return { rows, total: { count: rows.reduce((s, r) => s + r.count, 0), ...sumRows(rows, ['amount']) } };
}

// النقدية الداخلة والخارجة بالنوع (كل الحسابات). حركات العكس بتظهر في سطر لوحدها.
export function cashFlow(cashMoves, from, to, names = {}) {
  const m = new Map();
  for (const x of cashMoves) {
    if (!inRange(x.date, from, to)) continue;
    const r = m.get(x.category) || { category: x.category, name: names[x.category] || x.category, in: 0, out: 0 };
    r[x.direction === 'in' ? 'in' : 'out'] += C(x.amount); m.set(x.category, r);
  }
  const rows = [...m.values()].map((r) => ({ ...r, net: E(r.in - r.out), in: E(r.in), out: E(r.out) })).sort((a, b) => (b.in + b.out) - (a.in + a.out));
  return { rows, total: sumRows(rows, ['in', 'out', 'net']) };
                }
