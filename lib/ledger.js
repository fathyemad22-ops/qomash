// كشف الحساب وأعمار الديون — حسابات بحتة (بالقرش عشان المطابقة تبقى للمليم)
const c = (n) => Math.round(Number(n || 0) * 100);
const e = (cents) => cents / 100;

// حركات الحساب من المستندات: الرصيد الافتتاحي + الفواتير المرحّلة (مدين) − الدفعات (دائن)
// party: { openingBalance, openingDate, createdAt }
// debit = بيزوّد الرصيد، credit = بيقلّله. للمورد: الرصيد = اللي عليّا له (الشراء بيزوّده، الدفع والمرتجع بيقلّلوه)
// درجة البند في كشف الحساب: " · تانية: QM-50، QM-30 · شريط: QM-60" (البنود من غير درجة مش بتتكتب)
export function gradeText(lines = []) {
  const by = new Map();
  for (const l of lines) if (l.grade) { if (!by.has(l.grade)) by.set(l.grade, []); by.get(l.grade).push(l.itemCode || l.itemName); }
  return [...by].map(([g, codes]) => ` · ${g}: ${codes.join('، ')}`).join('');
}
export function buildEntries(party, invoices, payments, returns = [], opts = {}) {
  const invDesc = opts.invDesc || 'فاتورة بيع';
  const out = [];
  const ob = c(party.openingBalance);
  if (ob) {
    out.push({ date: party.openingDate || (party.createdAt || '').slice(0, 10) || '2000-01-01', at: '', kind: 'opening', doc: 'رصيد افتتاحي', desc: 'رصيد أول المدة', debit: ob > 0 ? ob : 0, credit: ob < 0 ? -ob : 0 });
  }
  for (const x of invoices) {
    if (x.status !== 'posted') continue;
    out.push({ date: x.date, at: x.postedAt || '', kind: 'invoice', id: x.id, doc: `فاتورة ${x.number}`, desc: `${invDesc} (${x.lines.length + (x.extras || []).length} بند)${gradeText(x.lines)}${x.supplierRef ? ` · رقم المورد ${x.supplierRef}` : ''}`, debit: c(x.total), credit: 0 });
  }
  for (const p of payments) {
    if (p.status === 'cancelled') continue;
    out.push({ date: p.date, at: p.at || '', kind: 'payment', id: p.id, doc: p.receiptNo ? `${p.partyType === 'supplier' ? 'سند صرف' : 'إيصال'} ${p.receiptNo}` : 'دفعة', desc: p.note || 'دفعة', method: p.method, invoiceId: p.invoiceId || null, debit: 0, credit: c(p.amount) });
  }
  for (const r of returns) {
    if (r.status === 'cancelled') continue;
    out.push({ date: r.date, at: r.at || '', kind: 'return', id: r.id, doc: r.number ? `مرتجع ${r.number}` : 'مرتجع', desc: `مرتجع${r.invoiceNumber ? ` من فاتورة ${r.invoiceNumber}` : ''}${r.reason ? `: ${r.reason}` : ''}`, debit: 0, credit: c(r.amount) });
  }
  // قيود يدوية (شيك راجع / خصم / تعويض …): effect +1 بيزوّد الرصيد، −1 بيقلّله
  for (const a of opts.adjustments || []) {
    if (a.status === 'cancelled') continue;
    out.push({ date: a.date, at: a.at || '', kind: 'adjust', id: a.id, doc: `قيد يدوي${a.number ? ` ${a.number}` : ''}`, desc: `${a.kind}: ${a.reason}`, debit: a.effect > 0 ? c(a.amount) : 0, credit: a.effect < 0 ? c(a.amount) : 0 });
  }
  const order = { opening: 0, invoice: 1, adjust: 2, return: 3, payment: 4 };
  out.sort((a, b) => a.date.localeCompare(b.date) || order[a.kind] - order[b.kind] || a.at.localeCompare(b.at));
  return out;
}

export function balanceOf(entries, upTo = null) {
  let b = 0;
  for (const x of entries) { if (upTo && x.date > upTo) break; b += x.debit - x.credit; }
  return e(b);
}

// كشف حساب لفترة: سطر رصيد أول الفترة، الحركات برصيد جاري، رصيد آخر الفترة
export function statement(entries, from = '', to = '') {
  let run = 0, i = 0;
  for (; i < entries.length && from && entries[i].date < from; i++) run += entries[i].debit - entries[i].credit;
  const rows = [{ date: from || '', doc: '', desc: from ? 'رصيد سابق' : 'رصيد أول', debit: 0, credit: 0, balance: e(run), isOpening: true }];
  let td = 0, tc = 0;
  for (; i < entries.length; i++) {
    const x = entries[i];
    if (to && x.date > to) break;
    run += x.debit - x.credit; td += x.debit; tc += x.credit;
    rows.push({ ...x, debit: e(x.debit), credit: e(x.credit), balance: e(run) });
  }
  return { rows, totalDebit: e(td), totalCredit: e(tc), closing: e(run) };
}

const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
export const BUCKETS = [['b0', '0-30'], ['b30', '31-60'], ['b60', '61-90'], ['b90', 'أكثر من 90']];

// أعمار الديون FIFO: كل الدائن (دفعات/مرتجعات) يتخصم من أقدم مدين الأول
export function aging(entries, asOf) {
  const debits = entries.filter((x) => x.debit > 0 && x.date <= asOf).map((x) => ({ ...x, open: x.debit }));
  let credit = entries.filter((x) => x.credit > 0 && x.date <= asOf).reduce((s, x) => s + x.credit, 0);
  for (const d of debits) { const use = Math.min(d.open, credit); d.open -= use; credit -= use; }
  const res = { b0: 0, b30: 0, b60: 0, b90: 0, unapplied: credit, open: [] };
  for (const d of debits) {
    if (!d.open) continue;
    const days = daysBetween(d.date, asOf);
    const k = days <= 30 ? 'b0' : days <= 60 ? 'b30' : days <= 90 ? 'b60' : 'b90';
    res[k] += d.open;
    res.open.push({ kind: d.kind, id: d.id, doc: d.doc, date: d.date, amount: e(d.debit), open: e(d.open), days });
  }
  for (const [k] of BUCKETS) res[k] = e(res[k]);
  res.unapplied = e(res.unapplied);
  res.total = e(Math.round((res.b0 + res.b30 + res.b60 + res.b90) * 100) - Math.round(res.unapplied * 100));
  return res;
}
