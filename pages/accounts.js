// الحسابات (كاش / فودافون كاش / بنك …): الأرصدة، الأرصدة الافتتاحية، والتحويل بينها
import { listAll, saveAccount, addTransfer, cancelTransfer } from '../lib/db.js';
import { accountBalances, accountTotals, ACCOUNT_TYPES, typeName } from '../lib/accounts.js';
import { withBalanceOverride } from '../lib/policyui.js';
import { esc, busy, toast, numVal, today } from '../lib/ui.js';
import { fmtMoney } from '../lib/units.js';
import { loadRefs, store, accountOptions } from '../lib/store.js';
import { can } from '../lib/perms.js';

export async function render(root) {
  await loadRefs('accounts');
  const [moves, transfers] = await Promise.all([listAll('cashMoves'), listAll('transfers')]);
  transfers.sort((a, b) => (b.date + b.at).localeCompare(a.date + a.at));
  const bal = accountBalances(store.accounts, moves, today());
  const edit = can('accounts');
  const active = store.accounts.filter((a) => a.active !== false);
  const tot = accountTotals(store.accounts, bal);
  root.innerHTML = `
    <header class="page-head"><a class="btn" href="#/cash">رجوع</a><h1>الحسابات</h1></header>
    <div class="card" id="totals">
      <div class="muted">إجمالي كل الأرصدة النهارده</div>
      <div class="big-cash ${tot.all < 0 ? 'bad' : ''}">${fmtMoney(tot.all)} ج</div>
      <div class="kv"><span>إجمالي الكاش</span><b class="nowrap">${fmtMoney(tot.cash)} ج</b></div>
      <div class="kv"><span>إجمالي البنوك</span><b class="nowrap">${fmtMoney(tot.bank)} ج</b></div>
    </div>
    <div class="card" id="accList">
      <h2>الأرصدة النهارده</h2>
      ${store.accounts.map((a) => `<div class="row-card ${a.active === false ? 'muted' : ''}">
        <div class="row-top"><b>${esc(a.name)}</b><b class="nowrap ${bal.get(a.id) < 0 ? 'bad' : ''}">${fmtMoney(bal.get(a.id))} ج</b></div>
        <div class="row-sub">${a.name !== typeName(a.type) ? typeName(a.type) : 'حساب أساسي'}${a.openingDate ? ` · رصيد افتتاحي ${fmtMoney(a.opening)} يوم <bdi dir="ltr">${a.openingDate}</bdi>` : ''}${a.active === false ? ' · <span class="bad">متوقف</span>' : ''}</div>
        <div class="actions"><a class="btn small" href="#/account/${a.id}">حركة الحساب</a>${edit ? `<button class="btn small" data-edit="${a.id}">تعديل</button>` : ''}</div>
      </div>`).join('')}
      ${edit ? '<button class="btn big" id="addAcc">+ حساب جديد</button>' : ''}
    </div>
    <form class="card form" id="af" hidden>
      <h2 id="afTitle">حساب جديد</h2>
      <div class="grid2">
        <label>اسم الحساب<input name="name" placeholder="مثلاً: بنك مصر"></label>
        <label>النوع<select name="type">${ACCOUNT_TYPES.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
        <label>الرصيد الافتتاحي<input name="opening" inputmode="decimal" placeholder="0.00"></label>
        <label>تاريخ الرصيد الافتتاحي<input type="date" name="openingDate" max="${today()}"></label>
      </div>
      <small class="muted">الرصيد الافتتاحي = اللي كان في الحساب أول اليوم ده قبل أي حركة. الحركات اللي قبل التاريخ ده مش بتتحسب على الحساب.</small>
      <label class="check" id="activeBox"><input type="checkbox" name="active" checked> الحساب شغال (لو وقفته مش هيظهر في الفواتير والدفعات)</label>
      <div class="actions"><button class="btn primary big" id="afSave">حفظ</button><button type="button" class="btn big" id="afCancel">إلغاء</button></div>
    </form>
    <form class="card form" id="tf">
      <h2>تحويل بين الحسابات</h2>
      <div class="grid2">
        <label>من<select name="fromId">${accountOptions('cash')}</select></label>
        <label>إلى<select name="toId">${accountOptions(active.find((a) => a.id !== 'cash')?.id || '')}</select></label>
        <label>المبلغ<input name="amount" inputmode="decimal" placeholder="0.00"></label>
        <label>التاريخ<input type="date" name="date" value="${today()}" max="${today()}"></label>
      </div>
      <label>البيان<input name="note" placeholder="مثلاً: إيداع كاش في البنك"></label>
      <button class="btn primary big" id="tSave">تحويل</button>
    </form>
    <h2>التحويلات</h2>
    <div id="tl" class="list">${transfers.map((t) => `<div class="row-card">
      <div class="row-top"><b>${esc(t.fromName)} ← ${esc(t.toName)}</b><b class="${t.status === 'cancelled' ? 'muted strike' : ''}">${fmtMoney(t.amount)}</b></div>
      <div class="row-sub"><bdi dir="ltr">${t.date}</bdi>${t.note ? ` · ${esc(t.note)}` : ''}${t.balanceOverride ? ` · <span class="bad">أكتر من الرصيد (${fmtMoney(t.balanceOverride.balance)}) بتجاوز المدير: ${esc(t.balanceOverride.reason)}</span>` : ''}${t.status === 'cancelled' ? ` · <span class="bad">ملغي: ${esc(t.cancelReason || '')}</span>` : ''}</div>
      ${t.status !== 'cancelled' ? `<button class="btn small danger" data-cancel="${t.id}">إلغاء</button>` : ''}
    </div>`).join('') || '<div class="empty">لسه مفيش تحويلات</div>'}</div>`;

  const af = root.querySelector('#af');
  let editing = null;
  const openForm = (a) => {
    editing = a;
    af.hidden = false;
    root.querySelector('#afTitle').textContent = a ? `تعديل: ${a.name}` : 'حساب جديد';
    af.name.value = a ? a.name : '';
    af.type.value = a ? a.type : 'bank';
    af.type.disabled = !!a;
    af.opening.value = a && a.opening ? a.opening : '';
    af.openingDate.value = a ? a.openingDate || '' : today();
    af.active.checked = a ? a.active !== false : true;
    root.querySelector('#activeBox').hidden = !a || a.id === 'cash';
    af.name.focus();
  };
  if (edit) {
    root.querySelector('#addAcc').onclick = () => openForm(null);
    root.querySelector('#afCancel').onclick = () => { af.hidden = true; };
    root.querySelectorAll('[data-edit]').forEach((b) => { b.onclick = () => openForm(store.accounts.find((a) => a.id === b.dataset.edit)); });
    af.onsubmit = (e) => {
      e.preventDefault();
      busy(root.querySelector('#afSave'), async () => {
        await saveAccount(editing ? editing.id : null, { name: af.name.value, type: af.type.value, opening: numVal(af.opening), openingDate: af.openingDate.value, active: af.active.checked });
        toast('اتحفظ الحساب'); render(root);
      });
    };
  }
  const tf = root.querySelector('#tf');
  tf.onsubmit = (e) => {
    e.preventDefault();
    busy(root.querySelector('#tSave'), async () => {
      const t = { fromId: tf.fromId.value, toId: tf.toId.value, amount: numVal(tf.amount), date: tf.date.value, note: tf.note.value.trim() };
      await withBalanceOverride((override) => addTransfer(t, { override }));
      toast('اتسجل التحويل'); render(root);
    });
  };
  root.querySelector('#tl').onclick = (e) => {
    const id = e.target.dataset.cancel; if (!id) return;
    const reason = prompt('سبب إلغاء التحويل؟');
    if (reason === null) return;
    busy(e.target, async () => { await cancelTransfer(id, reason.trim()); toast('اتلغى التحويل'); render(root); });
  };
}
