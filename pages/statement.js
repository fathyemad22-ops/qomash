import { partyData } from '../lib/db.js';
import { statement } from '../lib/ledger.js';
import { loadRefs, store } from '../lib/store.js';
import { exportSheet } from '../lib/excel.js';
import { esc, busy, today } from '../lib/ui.js';
import { fmtMoney } from '../lib/units.js';
import { methods } from './sale-edit.js';
import { renderDocImage } from '../lib/docimage.js';
import { statementSpec } from '../lib/docspecs.js';
import { openSendSheet, fillTemplate, waSetting, officeVars, ltrDate } from '../lib/wa.js';

const mName = Object.fromEntries(methods);
const descOf = (r) => (r.method ? `${r.desc} (${mName[r.method] || r.method})` : r.desc);

export async function render(root, params) {
  // #/statement/{id} = عميل، #/statement/supplier/{id} = مورد
  const type = params.length === 2 ? 'supplier' : 'customer';
  const id = params[params.length - 1];
  const sup = type === 'supplier';
  const [d] = await Promise.all([partyData(type, id), loadRefs('settings')]);
  const c = d.party;
  if (!c) { root.innerHTML = `<div class="card error">${sup ? 'المورد' : 'العميل'} مش موجود</div>`; return; }
  // للمورد: الشراء دائن (بيزوّد المستحق له)، والسداد والمرتجع مدين
  const dr = (r) => (sup ? r.credit : r.debit), cr = (r) => (sup ? r.debit : r.credit);
  const s = store.settings;
  let from = '', to = today();
  root.innerHTML = `
    <header class="page-head no-print"><a class="btn" href="#/${type}/${id}">رجوع</a><h1>كشف حساب</h1></header>
    <div class="card no-print">
      <div class="grid2">
        <label>من<input type="date" id="from"></label>
        <label>إلى<input type="date" id="to" value="${to}"></label>
      </div>
      <div class="actions"><button class="btn primary" id="wa">صورة / واتساب</button><button class="btn" id="pr">طباعة / PDF</button><button class="btn" id="xl">تصدير إكسل</button></div>
    </div>
    <article class="invoice-a4 stmt">
      <header class="inv-head">
        <div><h1>${esc(s.logoText || s.officeName || '')}</h1><div>${esc(s.address || '')}</div><div><bdi dir="ltr">${esc(s.phone || '')}</bdi></div></div>
        <div class="inv-meta"><h2>كشف حساب ${sup ? 'مورد' : 'عميل'}</h2><div>${sup ? 'المورد' : 'العميل'}: <b>${esc(c.name)}</b></div><div id="period"></div><div>تاريخ الطباعة: <bdi dir="ltr">${today()}</bdi></div></div>
      </header>
      <div class="table-scroll"><table class="inv-table"><thead><tr><th>التاريخ</th><th>المستند</th><th>البيان</th><th>مدين</th><th>دائن</th><th>الرصيد</th></tr></thead><tbody id="rows"></tbody><tfoot id="foot"></tfoot></table></div>
    </article>`;
  let st;
  const draw = () => {
    from = root.querySelector('#from').value; to = root.querySelector('#to').value;
    st = statement(d.entries, from, to);
    root.querySelector('#period').innerHTML = `الفترة: <bdi dir="ltr">${from || 'من البداية'}</bdi> إلى <bdi dir="ltr">${to || 'الآن'}</bdi>`;
    root.querySelector('#rows').innerHTML = st.rows.map((r) => `<tr class="${r.isOpening ? 'opening' : ''}">
      <td><bdi dir="ltr">${r.date}</bdi></td>
      <td>${r.kind === 'invoice' ? `<a href="#/${sup ? 'purchase' : 'sale'}/${r.id}">${esc(r.doc)}</a>` : esc(r.doc)}</td>
      <td>${esc(descOf(r))}</td><td>${dr(r) ? fmtMoney(dr(r)) : ''}</td><td>${cr(r) ? fmtMoney(cr(r)) : ''}</td><td><b>${fmtMoney(r.balance)}</b></td></tr>`).join('');
    root.querySelector('#foot').innerHTML = `<tr><th colspan="3">الإجمالي</th><th>${fmtMoney(sup ? st.totalCredit : st.totalDebit)}</th><th>${fmtMoney(sup ? st.totalDebit : st.totalCredit)}</th><th>${fmtMoney(st.closing)}</th></tr>
      <tr class="grand"><th colspan="5">${sup ? 'المستحق للمورد' : 'الرصيد الحالي'}</th><th>${fmtMoney(st.closing)} ج.م</th></tr>`;
  };
  root.querySelector('#from').onchange = draw; root.querySelector('#to').onchange = draw;
  root.querySelector('#pr').onclick = () => window.print();
  root.querySelector('#wa').onclick = (e) => busy(e.target, async () => {
    const text = fillTemplate(waSetting('waStatementText'), { ...officeVars(), 'الاسم': c.name, 'من': from ? ltrDate(from) : 'البداية', 'إلى': ltrDate(to || today()), 'الرصيد': fmtMoney(st.closing) });
    await openSendSheet({ title: `كشف حساب ${c.name}`, name: c.name, phone: c.phone || '', text, fileName: `كشف-حساب-${c.name}-${to || today()}.png`,
      makeImage: () => renderDocImage(statementSpec(c, st, from, to, sup, descOf)), log: [sup ? 'suppliers' : 'customers', id, { kind: 'statement', from, to }] });
  });
  root.querySelector('#xl').onclick = (e) => busy(e.target, () => exportSheet(
    `كشف حساب ${c.name} ${to}`, 'كشف حساب',
    ['التاريخ', 'المستند', 'البيان', 'مدين', 'دائن', 'الرصيد'],
    [...st.rows.map((r) => [r.date, r.doc, descOf(r), dr(r) || '', cr(r) || '', r.balance]), ['', '', 'الإجمالي', sup ? st.totalCredit : st.totalDebit, sup ? st.totalDebit : st.totalCredit, st.closing]],
    [`كشف حساب ${sup ? 'مورد' : 'عميل'}: ${c.name}`, `الفترة: ${from || 'من البداية'} إلى ${to || 'الآن'}`],
  ));
  draw();
}
