// تجهيز بيانات الصور (فاتورة / كشف حساب / إيصال / تقفيل يوم) لـ renderDocImage
import { store } from './store.js';
import { fmtMoney, fmtNum, formatEntered } from './units.js';
import { picksText } from './tops.js';
import { capRows } from './docimage.js';
import { ltrDate as D } from './wa.js';
import { methods } from '../pages/sale-edit.js';

const mName = Object.fromEntries(methods);
// أقصى عدد سطور في صورة كشف الحساب (الأقدم بيتجمع في سطر "رصيد منقول")
export const STATEMENT_IMAGE_ROWS = 60;

export function officeHead() {
  const s = store.settings || {};
  return { name: s.logoText || s.officeName || '', sub: s.logoText && s.officeName ? s.officeName : '', address: s.address || '', phone: s.phone || '' };
}

export function invoiceSpec(x, bal) {
  const rows = x.lines.map((l, i) => [
    String(i + 1),
    `${l.itemName}${l.grade ? ` (${l.grade})` : ''}${l.picks?.length ? `\n${picksText(l.picks)}` : ''}`,
    `${formatEntered(l.tops, l.meters)}\n(${fmtNum(l.qtyMeters)} م)`,
    fmtMoney(l.pricePerMeter),
    fmtMoney(l.lineTotal),
  ]).concat((x.extras || []).map((e, j) => [String(x.lines.length + j + 1), e.text, '', '', fmtMoney(e.amount)]));
  const totals = [['إجمالي البنود', fmtMoney(x.subtotal)]];
  if (x.invoiceDiscount) totals.push(['خصم إجمالي', fmtMoney(x.invoiceDiscount)]);
  if (x.tax) totals.push([`ضريبة ${x.taxRate}%`, fmtMoney(x.tax)]);
  if (x.shipping) totals.push(['شحن / مشال', fmtMoney(x.shipping)]);
  totals.push(['الإجمالي', `${fmtMoney(x.total)} ج`, { big: true }]);
  totals.push([`المدفوع${x.paid ? ` (${mName[x.payMethod] || ''})` : ''}`, fmtMoney(x.paid)]);
  totals.push(['المتبقي من الفاتورة', fmtMoney(x.remaining), { bad: x.remaining > 0 }]);
  if (bal != null && x.customerId !== 'cash') totals.push(['رصيد حسابك الحالي', `${fmtMoney(bal)} ج`, { big: true }]);
  return {
    office: officeHead(), title: `فاتورة بيع رقم ${x.number}`, badge: x.status === 'cancelled' ? 'ملغية' : '',
    meta: [['العميل', x.customerName], ['التاريخ', D(x.date)]],
    table: { cols: [{ label: '#', w: 0.5 }, { label: 'الصنف', w: 3.2 }, { label: 'الكمية', w: 2.2 }, { label: 'سعر المتر', w: 1.5, align: 'end' }, { label: 'الإجمالي', w: 1.7, align: 'end' }], rows },
    totals, note: x.note ? `ملاحظة: ${x.note}` : '', footer: store.settings?.invoiceFooter || '',
  };
}

// st = statement(...) من ledger. sup = كشف مورد
export function statementSpec(party, st, from, to, sup, descOf) {
  const dr = (r) => (sup ? r.credit : r.debit), cr = (r) => (sup ? r.debit : r.credit);
  const all = st.rows.map((r) => ({ cells: [D(r.date || ''), r.doc || '', descOf(r), dr(r) ? fmtMoney(dr(r)) : '', cr(r) ? fmtMoney(cr(r)) : '', fmtMoney(r.balance)], balance: r.balance, strong: r.isOpening }));
  const { rows, cut } = capRows(all, STATEMENT_IMAGE_ROWS, (old) => ({ cells: ['', '', `رصيد منقول (${old.length - 1} حركة أقدم)`, '', '', fmtMoney(old[old.length - 1].balance)], strong: true }));
  return {
    office: officeHead(), title: `كشف حساب ${sup ? 'مورد' : 'عميل'}`,
    meta: [[sup ? 'المورد' : 'العميل', party.name], ['الفترة', `${from ? D(from) : 'من البداية'} إلى ${to ? D(to) : 'الآن'}`]],
    table: {
      cols: [{ label: 'التاريخ', w: 1.6 }, { label: 'المستند', w: 1.5 }, { label: 'البيان', w: 3 }, { label: 'مدين', w: 1.4, align: 'end' }, { label: 'دائن', w: 1.4, align: 'end' }, { label: 'الرصيد', w: 1.5, align: 'end' }],
      rows, foot: [['', '', 'الإجمالي', fmtMoney(sup ? st.totalCredit : st.totalDebit), fmtMoney(sup ? st.totalDebit : st.totalCredit), fmtMoney(st.closing)]],
      note: cut ? `الصورة فيها آخر ${STATEMENT_IMAGE_ROWS - 1} حركة. للكشف كامل اطبعه PDF أو صغّر الفترة.` : '',
    },
    totals: [[sup ? 'المستحق للمورد' : 'الرصيد الحالي', `${fmtMoney(st.closing)} ج`, { big: true }]],
  };
}

export function receiptSpec(p, party, balAfter) {
  return {
    office: officeHead(), title: `إيصال استلام رقم ${p.receiptNo}`, badge: p.status === 'cancelled' ? 'ملغي' : '',
    meta: [['استلمنا من', party?.name || ''], ['التاريخ', D(p.date)], ['الطريقة', mName[p.method] || p.method], ['البيان', p.note || '']],
    totals: [
      ['المبلغ', `${fmtMoney(p.amount)} ج`, { big: true }],
      ...(balAfter == null ? [] : [['الرصيد قبل الدفعة', fmtMoney(balAfter + p.amount)], ['الرصيد بعد الدفعة', `${fmtMoney(balAfter)} ج`, { strong: true }]]),
    ],
    footer: store.settings?.invoiceFooter || '',
  };
}

// d = dayClosing(...) من reports، sum = cashSummary(...) لنفس اليوم
// cl = تقفيل اليوم المتسجل (لو موجود): النظام والفعلي والفرق لكل حساب
export function closingSpec(d, sum, cl = null) {
  const diffs = cl ? [
    ...cl.rows.map((r) => [`${r.name} — النظام ${fmtMoney(r.system)} · الفعلي ${fmtMoney(r.actual)}`, r.diff ? `${r.diff > 0 ? 'زيادة' : 'عجز'} ${fmtMoney(Math.abs(r.diff))}` : 'مظبوط', { bad: r.diff < 0 }]),
    ['إجمالي الفرق', cl.totals.diff ? `${cl.totals.diff > 0 ? 'زيادة' : 'عجز'} ${fmtMoney(Math.abs(cl.totals.diff))} ج` : 'مظبوط', { strong: true, bad: cl.totals.diff < 0 }],
  ] : [];
  return {
    office: officeHead(), title: `تقفيل يوم ${D(d.date)}`, totalsWidth: 1,
    meta: [], note: cl?.note ? `ملاحظة التقفيل: ${cl.note}` : '',
    table: {
      cols: [{ label: 'البند', w: 3 }, { label: 'العدد', w: 1, align: 'end' }, { label: 'المبلغ', w: 2, align: 'end' }],
      rows: [
        ['مبيعات (فواتير مرحّلة)', String(d.salesCount), fmtMoney(d.salesTotal)],
        ['  منها مدفوع وقت الفاتورة', '', fmtMoney(d.salesPaid)],
        ['  منها آجل', '', fmtMoney(d.salesCredit)],
        ['تحصيل من العملاء', String(d.collectCount), fmtMoney(d.collectTotal)],
        ['مرتجعات من العملاء', '', fmtMoney(d.returnsTotal)],
        ['مصاريف', '', fmtMoney(d.expensesTotal)],
        ...(d.transportTotal ? [['نقل مشتريات (داخل في تكلفة البضاعة)', '', fmtMoney(d.transportTotal)]] : []),
        ['سداد للموردين', '', fmtMoney(d.supplierPaid)],
      ],
    },
    totals: [
      ...Object.keys(sum.byMethod).filter((k) => sum.byMethod[k].in || sum.byMethod[k].out).map((k) => [`${mName[k]} — داخل ${fmtMoney(sum.byMethod[k].in)} · خارج ${fmtMoney(sum.byMethod[k].out)}`, `صافي ${fmtMoney(sum.byMethod[k].net)}`]),
      ['حركة الكاش النهاردة (داخل − خارج)', `${fmtMoney(sum.cashMove)} ج`, { strong: true, bad: sum.cashMove < 0 }],
      ['رصيد الدرج آخر اليوم', `${fmtMoney(sum.cashBalance)} ج`, { big: true }],
      [`الرصيد = رصيد بداية اليوم ${fmtMoney(sum.cashStart)} ${sum.cashMove < 0 ? '−' : '+'} حركة النهاردة ${fmtMoney(Math.abs(sum.cashMove))}`, '', { small: true }],
      ...diffs,
    ],
  };
}
