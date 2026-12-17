import { listAll, addExpense, cancelExpense } from '../lib/db.js';
import { listSetting } from '../lib/lists.js';
import { exportSheet } from '../lib/excel.js';
import { esc, busy, toast, numVal, today } from '../lib/ui.js';
import { fmtMoney } from '../lib/units.js';
import { transportPaid } from '../lib/reports.js';
import { loadRefs, store, accountOptions, pickAccount, accountLabel } from '../lib/store.js';

export async function render(root) {
  await loadRefs('accounts', 'settings');
  const cats = listSetting(store.settings, 'expenseCats');
  const all = (await listAll('expenses')).sort((a, b) => (b.date + (b.at || '')).localeCompare(a.date + (a.at || '')));
  const moves = await listAll('cashMoves');
  const month = today().slice(0, 7);
  root.innerHTML = `
    <header class="page-head"><a class="btn" href="#/more">رجوع</a><h1>المصاريف</h1></header>
    <form class="card form post-only" id="f">
      <div class="grid2">
        <label>البند<input name="category" list="expCats" value="${esc(cats[0])}" autocomplete="off"></label>
        <datalist id="expCats">${cats.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
        <label>المبلغ<input name="amount" inputmode="decimal" placeholder="0.00"></label>
        <label>التاريخ<input type="date" name="date" value="${today()}"></label>
        <label>طريقة الدفع<select name="method">${accountOptions()}</select></label>
      </div>
      <label>ملاحظة<input name="note"></label>
      <button class="btn primary big post-btn" id="save">تسجيل المصروف</button>
    </form>
    <div class="card"><label>الشهر<input type="month" id="m" value="${month}"></label><div id="cats"></div>
      <button class="btn" id="xl">تصدير إكسل</button></div>
    <div id="list" class="list"></div>`;
  let rows = [];
  const draw = () => {
    const m = root.querySelector('#m').value;
    rows = all.filter((x) => !m || x.date.startsWith(m));
    const active = rows.filter((x) => x.status !== 'cancelled');
    // الإجمالي بالبند: البنود اللي اتسجلت فعلاً (حتى لو اتشالت من القايمة في الإعدادات)، الأكبر الأول
    const by = new Map();
    active.forEach((x) => { by.set(x.category, (by.get(x.category) || 0) + Math.round(x.amount * 100)); });
    const tot = [...by.values()].reduce((a, b) => a + b, 0);
    root.querySelector('#cats').innerHTML = [...by].sort((a, b) => b[1] - a[1]).map(([c, v]) => `<div class="kv" data-cat><span>${esc(c)}</span><span>${fmtMoney(v / 100)}</span></div>`).join('')
      + `<div class="kv total"><span>إجمالي الشهر</span><span>${fmtMoney(tot / 100)} ج</span></div>`;
    // نقل المشتريات: مش مصروف (بيدخل في تكلفة المتر)، بس فلوسه خرجت من الخزنة — بيبان جنب المصاريف
    const tr = m ? transportPaid(moves, `${m}-01`, `${m}-31`) : transportPaid(moves, '0000-00-00', '9999-12-31');
    if (tr) root.querySelector('#cats').innerHTML += `<div class="kv" id="trRow"><span>نقل مشتريات (من فواتير الشراء — داخل في تكلفة البضاعة)</span><span>${fmtMoney(tr)}</span></div>
      <div class="kv"><span>اللي خرج فعلاً (مصاريف + نقل)</span><span>${fmtMoney(Math.round(tot + tr * 100) / 100)} ج</span></div>`;
    root.querySelector('#list').innerHTML = rows.map((x) => `<div class="row-card">
      <div class="row-top"><b>${esc(x.category)}${x.note ? ` · ${esc(x.note)}` : ''}</b><b class="${x.status === 'cancelled' ? 'strike muted' : 'bad'}">${fmtMoney(x.amount)}</b></div>
      <div class="row-sub"><bdi dir="ltr">${x.date}</bdi> · ${esc(accountLabel(x))}${x.status === 'cancelled' ? ` · <span class="bad">ملغي: ${esc(x.cancelReason || '')}</span>` : ''}</div>
      ${x.status !== 'cancelled' ? `<button class="btn small danger post-btn" data-cancel="${x.id}">إلغاء</button>` : ''}
    </div>`).join('') || '<div class="empty">مفيش مصاريف في الشهر ده</div>';
  };
  root.querySelector('#m').onchange = draw;
  const f = root.querySelector('#f');
  f.onsubmit = (e) => {
    e.preventDefault();
    busy(root.querySelector('#save'), async () => {
      await addExpense({ category: f.category.value, amount: numVal(f.amount), ...pickAccount(f.method.value), date: f.date.value, note: f.note.value.trim() });
      toast('اتسجل المصروف'); render(root);
    });
  };
  root.querySelector('#list').onclick = (e) => {
    const id = e.target.dataset.cancel; if (!id) return;
    const reason = prompt('سبب إلغاء المصروف؟ (المبلغ هيرجع الخزنة)');
    if (reason === null) return;
    busy(e.target, async () => { await cancelExpense(id, reason.trim()); toast('اتلغى المصروف'); render(root); });
  };
  root.querySelector('#xl').onclick = (e) => busy(e.target, () => exportSheet(`المصاريف ${root.querySelector('#m').value}`, 'المصاريف',
    ['التاريخ', 'التصنيف', 'المبلغ', 'الطريقة', 'ملاحظة', 'الحالة'],
    rows.map((x) => [x.date, x.category, x.amount, accountLabel(x), x.note, x.status === 'cancelled' ? 'ملغي' : ''])));
  draw();
}
