// إيصال استلام دفعة من عميل: عرض + طباعة + صورة/واتساب
import { getOne, customerData } from '../lib/db.js';
import { loadRefs, store } from '../lib/store.js';
import { esc, busy } from '../lib/ui.js';
import { fmtMoney } from '../lib/units.js';
import { renderDocImage } from '../lib/docimage.js';
import { receiptSpec, officeHead } from '../lib/docspecs.js';
import { openSendSheet, fillTemplate, waSetting, officeVars, ltrDate } from '../lib/wa.js';
import { methods } from './sale-edit.js';

const mName = Object.fromEntries(methods);

// الرصيد بعد الدفعة دي بالظبط (بترتيب كشف الحساب)
export function balanceAfter(entries, paymentId) {
  let b = 0;
  for (const x of entries) { b += x.debit - x.credit; if (x.kind === 'payment' && x.id === paymentId) return b / 100; }
  return null;
}

export async function render(root, [id]) {
  await loadRefs('settings');
  const p = await getOne('payments', id);
  if (!p || p.partyType !== 'customer' || !p.receiptNo) { root.innerHTML = '<div class="card error">الإيصال مش موجود</div>'; return; }
  const d = await customerData(p.partyId);
  const c = d.customer || { name: '' };
  const after = p.status === 'cancelled' ? null : balanceAfter(d.entries, id);
  const o = officeHead();
  root.innerHTML = `
    <div class="no-print print-bar"><a class="btn" href="#/customer/${p.partyId}">رجوع</a><button class="btn primary" id="wa">صورة / واتساب</button><button class="btn" id="pr">طباعة / PDF</button></div>
    <article class="invoice-a4 receipt">
      <header class="inv-head">
        <div><h1>${esc(o.name)}</h1>${o.sub ? `<div>${esc(o.sub)}</div>` : ''}<div>${esc(o.address)}</div><div><bdi dir="ltr">${esc(o.phone)}</bdi></div></div>
        <div class="inv-meta"><h2>إيصال استلام ${p.status === 'cancelled' ? '<span class="bad">(ملغي)</span>' : ''}</h2><div>رقم: <b>${p.receiptNo}</b></div><div>التاريخ: <bdi dir="ltr">${p.date}</bdi></div></div>
      </header>
      <div class="kv"><span>استلمنا من</span><b>${esc(c.name)}</b></div>
      <div class="kv total"><span>المبلغ</span><span>${fmtMoney(p.amount)} ج.م</span></div>
      <div class="kv"><span>الطريقة</span><span>${esc(mName[p.method] || p.method)}</span></div>
      ${p.note ? `<div class="kv"><span>البيان</span><span>${esc(p.note)}</span></div>` : ''}
      ${after != null ? `<div class="kv"><span>الرصيد قبل الدفعة</span><span>${fmtMoney(after + p.amount)}</span></div><div class="kv total"><span>الرصيد بعد الدفعة</span><span>${fmtMoney(after)} ج.م</span></div>` : ''}
      ${p.status === 'cancelled' ? `<div class="kv"><span>سبب الإلغاء</span><span class="bad">${esc(p.cancelReason || '')}</span></div>` : ''}
      <div class="sign-row"><span>توقيع المستلم: ............</span></div>
      <footer class="inv-foot">${esc(store.settings.invoiceFooter || '')}</footer>
    </article>`;
  root.querySelector('#pr').onclick = () => window.print();
  root.querySelector('#wa').onclick = (e) => busy(e.target, async () => {
    const text = fillTemplate(waSetting('waReceiptText'), { ...officeVars(), 'الاسم': c.name, 'رقم': p.receiptNo, 'التاريخ': ltrDate(p.date), 'المبلغ': fmtMoney(p.amount), 'الطريقة': mName[p.method] || p.method, 'الرصيد': after == null ? '—' : fmtMoney(after) });
    await openSendSheet({ title: `إيصال ${p.receiptNo}`, name: c.name, phone: c.phone || '', text, fileName: `إيصال-${p.receiptNo}.png`,
      makeImage: () => renderDocImage(receiptSpec(p, c, after)), log: ['payments', id, { kind: 'receipt', receiptNo: p.receiptNo }] });
  });
}
