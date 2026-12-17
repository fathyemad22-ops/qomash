// كشف حركة حساب واحد (لمطابقة كشف البنك): كل الحركات بتاريخها ورصيد جاري، وطباعة وتصدير إكسل
import { listAll } from '../lib/db.js';
import { accountStatement, MOVE_CATS, typeName } from '../lib/accounts.js';
import { exportSheet } from '../lib/excel.js';
import { esc, busy, today } from '../lib/ui.js';
import { fmtMoney } from '../lib/units.js';
import { loadRefs, store } from '../lib/store.js';

export async function render(root, [id]) {
  await loadRefs('accounts');
  const acc = store.accounts.find((a) => a.id === id);
  if (!acc) { root.innerHTML = '<header class="page-head"><a class="btn" href="#/accounts">رجوع</a><h1>الحساب مش موجود</h1></header>'; return; }
  const moves = await listAll('cashMoves');
  const T = today();
  root.innerHTML = `
    <header class="page-head no-print"><a class="btn" href="#/accounts">رجوع</a><h1>حركة الحساب</h1></header>
    <div class="card no-print">
      <div class="grid2"><label>من<input type="date" id="from" value="${T.slice(0, 8)}01"></label><label>إلى<input type="date" id="to" value="${T}"></label></div>
      <div class="actions"><button class="btn primary" id="pr">طباعة / PDF</button><button class="btn" id="xl">تصدير إكسل</button></div>
    </div>
    <div class="card" id="out"></div>`;
  let st;
  const $ = (s) => root.querySelector(s);
  const draw = () => {
    const from = $('#from').value, to = $('#to').value;
    st = accountStatement(acc, moves, from, to);
    $('#out').innerHTML = `
      <h2>حركة حساب: ${esc(acc.name)}</h2>
      <div class="muted">${typeName(acc.type)} · من <bdi dir="ltr">${from || 'البداية'}</bdi> لـ <bdi dir="ltr">${to || T}</bdi>${acc.openingDate ? ` · الحركات قبل <bdi dir="ltr">${acc.openingDate}</bdi> (تاريخ الرصيد الافتتاحي) مش محسوبة على الحساب` : ''}</div>
      <div class="report-wrap"><div class="table-scroll">
      <table class="report-table" id="stTable">
        <thead><tr><th>البيان</th><th class="num">المبلغ</th><th class="num">الرصيد</th></tr></thead>
        <tbody>
          <tr class="hl"><td>رصيد أول المدة</td><td></td><td class="num"><b>${fmtMoney(st.opening)}</b></td></tr>
          ${st.rows.map((r) => `<tr>
            <td class="st-desc">${esc(r.note || '')}${r.status === 'cancelled' ? ' <span class="bad">(ملغية)</span>' : ''}<small class="muted"><bdi dir="ltr">${r.date}</bdi> · ${MOVE_CATS[r.category] || esc(r.category || '')}</small></td>
            <td class="num ${r.in ? 'good' : 'bad'}" data-amt="${r.in ? r.in : -r.out}">\u200E${r.in ? '+' : '−'}${fmtMoney(r.in || r.out)}</td>
            <td class="num">${fmtMoney(r.balance)}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">مفيش حركات في الفترة دي</td></tr>'}
        </tbody>
        <tfoot><tr><td>رصيد آخر المدة<small class="muted">داخل ${fmtMoney(st.totalIn)} · خارج ${fmtMoney(st.totalOut)}</small></td><td></td><td class="num" id="closingBal">${fmtMoney(st.closing)}</td></tr></tfoot>
      </table></div></div>`;
  };
  $('#from').onchange = draw; $('#to').onchange = draw;
  $('#pr').onclick = () => window.print();
  $('#xl').onclick = (e) => busy(e.target, () => exportSheet(
    `حركة حساب ${acc.name} ${$('#from').value} إلى ${$('#to').value}`, 'حركة الحساب',
    ['التاريخ', 'البيان', 'النوع', 'داخل', 'خارج', 'الرصيد'],
    [['', 'رصيد أول المدة', '', '', '', st.opening], ...st.rows.map((r) => [r.date, `${r.note || ''}${r.status === 'cancelled' ? ' (ملغية)' : ''}`, MOVE_CATS[r.category] || r.category || '', r.in || '', r.out || '', r.balance]), ['', 'الإجمالي · رصيد آخر المدة', '', st.totalIn, st.totalOut, st.closing]],
    [`حركة حساب: ${acc.name} (${typeName(acc.type)})`, `من ${$('#from').value || 'البداية'} إلى ${$('#to').value}`],
  ));
  draw();
}
