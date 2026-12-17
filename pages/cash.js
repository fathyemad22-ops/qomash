import { listAll, cashSummary, addCashMove, cancelCashMove, METHODS } from '../lib/db.js';
import { exportSheet } from '../lib/excel.js';
import { esc, busy, toast, numVal, today } from '../lib/ui.js';
import { fmtMoney } from '../lib/units.js';
import { methods } from './sale-edit.js';
import { loadRefs, store, accountOptions, pickAccount, accountLabel } from '../lib/store.js';
import { activeClosing, MOVE_CATS } from '../lib/accounts.js';
import { can } from '../lib/perms.js';
import { openClosingSheet } from './closing.js';

const mName = Object.fromEntries(methods);
const catName = MOVE_CATS;

export async function render(root) {
  await loadRefs('settings', 'accounts');
  const moves = (await listAll('cashMoves')).sort((a, b) => (b.date + b.at).localeCompare(a.date + a.at));
  root.innerHTML = `
    <header class="page-head"><a class="btn" href="#/more">رجوع</a><h1>الخزنة</h1></header>
    <div class="card no-print">
      <div class="grid2"><label>من<input type="date" id="from" value="${today()}"></label><label>إلى<input type="date" id="to" value="${today()}"></label></div>
    </div>
    <div class="card" id="sum"></div>
    <div class="actions"><button class="btn primary big" id="addBtn">+ حركة يدوية</button><button class="btn big" id="xl">تصدير إكسل</button><button class="btn big" id="closeImg">صورة تقفيل اليوم / واتساب</button></div>
    <div class="actions">${can('cash') ? '<a class="btn big" href="#/accounts">الحسابات والتحويل بينها</a>' : ''}${can('closing') ? '<a class="btn big" href="#/closing">تقفيل اليوم</a>' : ''}</div>
    <form class="card form post-only" id="mf" hidden>
      <h2>حركة يدوية</h2>
      <div class="seg"><label class="check"><input type="radio" name="direction" value="in" checked> داخل</label><label class="check"><input type="radio" name="direction" value="out"> خارج</label></div>
      <div class="grid2">
        <label>المبلغ<input name="amount" inputmode="decimal" placeholder="0.00"></label>
        <label>الحساب<select name="method">${accountOptions()}</select></label>
        <label>التاريخ<input type="date" name="date" value="${today()}"></label>
        <label>البيان<input name="note" placeholder="مثلاً: إيداع من صاحب المحل"></label>
      </div>
      <button class="btn primary big post-btn" id="mSave">تسجيل</button>
    </form>
    <h2>الحركات</h2>
    <div id="list" class="list"></div>`;
  let sum;
  const draw = () => {
    const from = root.querySelector('#from').value, to = root.querySelector('#to').value;
    sum = cashSummary(moves, from, to, store.accounts);
    root.querySelector('#sum').innerHTML = `
      <div class="muted">حركة الكاش (داخل − خارج) ${from === to ? (to === today() ? 'النهاردة' : `يوم <bdi dir="ltr">${to}</bdi>`) : `من <bdi dir="ltr">${from}</bdi> لـ <bdi dir="ltr">${to}</bdi>`}</div>
      <div class="big-cash ${sum.cashMove < 0 ? 'bad' : ''}" id="cashMove">${fmtMoney(sum.cashMove)} ج</div>
      <div class="kv"><span>رصيد الدرج آخر يوم <bdi dir="ltr">${to || today()}</bdi></span><b class="nowrap" id="drawer">${fmtMoney(sum.cashBalance)} ج</b></div>
      <small class="muted" id="drawerEq">الرصيد = رصيد ${from === to ? 'بداية اليوم' : 'بداية الفترة'} ${fmtMoney(sum.cashStart)} ${sum.cashMove < 0 ? '−' : '+'} حركة الكاش ${fmtMoney(Math.abs(sum.cashMove))}</small>
      <h3>أرصدة الحسابات آخر يوم <bdi dir="ltr">${to || today()}</bdi></h3>
      <div id="accBal">${store.accounts.filter((a) => a.active !== false || sum.balances.get(a.id)).map((a) => `<div class="kv"><span>${esc(a.name)}</span><b class="nowrap ${sum.balances.get(a.id) < 0 ? 'bad' : ''}">${fmtMoney(sum.balances.get(a.id))} ج</b></div>`).join('')}</div>
      <div class="method-grid" style="margin-top:8px">
        <div class="h">الطريقة</div><div class="h">داخل</div><div class="h">خارج</div><div class="h">الصافي</div>
        ${METHODS.map((k) => { const b = sum.byMethod[k]; return `<div>${mName[k]}</div><div class="good">${fmtMoney(b.in)}</div><div class="bad">${fmtMoney(b.out)}</div><div><b>${fmtMoney(b.net)}</b></div>`; }).join('')}
        <div class="h">الإجمالي</div><div><b>${fmtMoney(sum.totalIn)}</b></div><div><b>${fmtMoney(sum.totalOut)}</b></div><div><b>${fmtMoney(Math.round((sum.totalIn - sum.totalOut) * 100) / 100)}</b></div>
      </div>
      <small class="muted">حركة الكاش = حسابات الكاش بس. إنستاباي وفودافون كاش والشيكات والتحويل البنكي متسجلين كل واحد بطريقته.</small>`;
    root.querySelector('#list').innerHTML = sum.moves.map((m) => `<div class="row-card">
      <div class="row-top"><b>${esc(m.note || catName[m.category] || '')}</b><b class="${m.direction === 'in' ? 'good' : 'bad'} ${m.status === 'cancelled' ? 'strike' : ''}">\u200E${m.direction === 'in' ? '+' : '−'}${fmtMoney(m.amount)}</b></div>
      <div class="row-sub"><bdi dir="ltr">${m.date}</bdi> · ${esc(accountLabel(m))} · ${catName[m.category] || m.category}${m.status === 'cancelled' ? ` · <span class="bad">ملغية</span>` : ''}</div>
      ${m.refType === 'manual' && m.status !== 'cancelled' ? `<button class="btn small danger post-btn" data-cancel="${m.id}">إلغاء</button>` : ''}
    </div>`).join('') || '<div class="empty">مفيش حركات في الفترة دي</div>';
  };
  root.querySelector('#closeImg').onclick = (e) => busy(e.target, async () => {
    const day = root.querySelector('#to').value || today();
    const cl = can('closing') ? activeClosing(await listAll('closings'), day) : null;
    await openClosingSheet(day, cl);
  });
  root.querySelector('#from').onchange = draw; root.querySelector('#to').onchange = draw;
  const mf = root.querySelector('#mf');
  root.querySelector('#addBtn').onclick = () => { mf.hidden = !mf.hidden; };
  mf.onsubmit = (e) => {
    e.preventDefault();
    busy(root.querySelector('#mSave'), async () => {
      const dir = mf.querySelector('[name=direction]:checked').value;
      await addCashMove({ direction: dir, amount: numVal(mf.amount), ...pickAccount(mf.method.value), category: dir === 'in' ? 'deposit' : 'withdraw', date: mf.date.value, note: mf.note.value.trim() });
      toast('اتسجلت الحركة'); render(root);
    });
  };
  root.querySelector('#list').onclick = (e) => {
    const id = e.target.dataset.cancel; if (!id) return;
    const reason = prompt('سبب إلغاء الحركة؟');
    if (reason === null) return;
    busy(e.target, async () => { await cancelCashMove(id, reason.trim()); toast('اتلغت الحركة'); render(root); });
  };
  root.querySelector('#xl').onclick = (e) => busy(e.target, () => exportSheet(
    `الخزنة ${root.querySelector('#from').value} إلى ${root.querySelector('#to').value}`, 'الخزنة',
    ['التاريخ', 'البيان', 'التصنيف', 'الحساب', 'داخل', 'خارج', 'الحالة'],
    sum.moves.map((m) => [m.date, m.note || '', catName[m.category] || m.category, accountLabel(m), m.direction === 'in' ? m.amount : '', m.direction === 'out' ? m.amount : '', m.status === 'cancelled' ? 'ملغية' : '']),
    [`حركة الكاش (داخل − خارج): ${sum.cashMove}`, `رصيد الدرج آخر الفترة: ${sum.cashBalance}`, ...METHODS.map((k) => `${mName[k]}: داخل ${sum.byMethod[k].in} / خارج ${sum.byMethod[k].out}`)],
  ));
  draw();
}
