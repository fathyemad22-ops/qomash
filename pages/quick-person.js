// حساب شخص في الحساب السريع: كل القيود برصيد جاري، تسديد، إلغاء قيد بسبب، وتعديل الاسم والتليفون
import { listAll, getOne, addQuickEntry, cancelQuickEntry, saveQuickPerson } from '../lib/db.js';
import { quickStatement, quickTypeName, balanceText } from '../lib/quick.js';
import { esc, busy, toast, numVal, today } from '../lib/ui.js';
import { fmtMoney } from '../lib/units.js';
import { loadRefs, accountOptions, pickAccount, accountLabel } from '../lib/store.js';

export async function render(root, [id]) {
  await loadRefs('accounts');
  const [person, entries] = await Promise.all([getOne('quickPeople', id), listAll('quickEntries')]);
  if (!person) { root.innerHTML = '<header class="page-head"><a class="btn" href="#/quick">رجوع</a><h1>الشخص مش موجود</h1></header>'; return; }
  const rows = quickStatement(entries, id);
  const bal = rows.length ? rows[rows.length - 1].balance : 0;
  const owes = Math.round(bal * 100);
  root.innerHTML = `
    <header class="page-head"><a class="btn" href="#/quick">رجوع</a><h1>${esc(person.name)}</h1></header>
    <div class="card">
      ${person.phone ? `<div class="kv"><span>تليفون</span><bdi dir="ltr">${esc(person.phone)}</bdi></div>` : ''}
      <div class="muted">${balanceText(bal)}</div>
      <div class="big-cash ${bal < 0 ? 'bad' : ''}" id="bal">${owes ? fmtMoney(Math.abs(bal)) : '0.00'} ج</div>
      <div class="actions">
        ${owes ? `<button class="btn primary" id="settleBtn">${owes > 0 ? 'سجّل فلوس دخلت منه' : 'سجّل فلوس خرجت له'}</button>` : ''}
        <a class="btn" href="#/quick?p=${id}">+ تسجيل جديد</a>
        <button class="btn" id="editBtn">تعديل الاسم والتليفون</button>
      </div>
    </div>
    <form class="card form" id="sf" hidden>
      <h2>${owes > 0 ? `فلوس دخلت من ${esc(person.name)}` : `فلوس خرجت لـ ${esc(person.name)}`}</h2>
      <div class="grid2">
        <label>المبلغ<input name="amount" inputmode="decimal" value="${owes ? Math.abs(bal) : ''}"></label>
        <label>الحساب<select name="account">${accountOptions('cash')}</select></label>
        <label>التاريخ<input type="date" name="date" value="${today()}" max="${today()}"></label>
        <label>البيان<input name="note" placeholder="اختياري"></label>
      </div>
      <button class="btn primary big" id="sSave">تسجيل</button>
    </form>
    <form class="card form" id="ef" hidden>
      <div class="grid2">
        <label>الاسم<input name="name" value="${esc(person.name)}"></label>
        <label>تليفون<input name="phone" inputmode="tel" value="${esc(person.phone || '')}"></label>
      </div>
      <button class="btn primary" id="eSave">حفظ</button>
    </form>
    <h2>الحركات</h2>
    <div id="rows" class="list">${rows.slice().reverse().map((e) => `<div class="row-card">
      <div class="row-top"><b>${quickTypeName(e.type)} ${esc(person.name)}</b><b class="nowrap ${e.status === 'cancelled' ? 'muted strike' : ''}">${fmtMoney(e.amount)}</b></div>
      <div class="row-sub"><bdi dir="ltr">${e.date}</bdi>${e.note ? ` · ${esc(e.note)}` : ''}${e.paid !== null && e.paid !== undefined ? ` · المدفوع ${fmtMoney(e.paid)}` : ''}${e.accountId ? ` · ${esc(accountLabel(e))}` : ''}</div>
      ${e.stock ? `<div class="row-sub">${e.type === 'sold' ? 'خرج من المخزن' : 'دخل المخزن'}: ${esc(e.stock.itemName)} ${fmtMoney(e.stock.qtyMeters)} متر (توب ${e.stock.tops.map((t) => esc(t.no)).join('، ')})</div>` : ''}
      <div class="row-sub">${e.status === 'cancelled' ? `<span class="bad">ملغي: ${esc(e.cancelReason || '')}</span>` : `بعدها: ${balanceText(e.balance)} ${Math.round(e.balance * 100) ? fmtMoney(Math.abs(e.balance)) : ''}`}</div>
      ${e.status !== 'cancelled' ? `<button class="btn small danger" data-cancel="${e.id}">إلغاء</button>` : ''}
    </div>`).join('') || '<div class="empty">مفيش حركات</div>'}</div>`;
  const sf = root.querySelector('#sf'), ef = root.querySelector('#ef');
  if (owes) root.querySelector('#settleBtn').onclick = () => { sf.hidden = !sf.hidden; };
  root.querySelector('#editBtn').onclick = () => { ef.hidden = !ef.hidden; };
  sf.onsubmit = (e) => {
    e.preventDefault();
    busy(root.querySelector('#sSave'), async () => {
      await addQuickEntry({ type: owes > 0 ? 'in' : 'out', person: { id }, amount: numVal(sf.amount), ...pickAccount(sf.account.value), date: sf.date.value, note: sf.note.value.trim() });
      toast('اتسجل'); render(root, [id]);
    });
  };
  ef.onsubmit = (e) => {
    e.preventDefault();
    busy(root.querySelector('#eSave'), async () => { await saveQuickPerson(id, { name: ef.name.value, phone: ef.phone.value, note: person.note || '' }); toast('اتحفظ'); render(root, [id]); });
  };
  root.querySelector('#rows').onclick = (e) => {
    const cid = e.target.dataset.cancel; if (!cid) return;
    const reason = prompt('سبب إلغاء القيد؟');
    if (reason === null) return;
    busy(e.target, async () => { await cancelQuickEntry(cid, reason.trim()); toast('اتلغى القيد'); render(root, [id]); });
  };
}
