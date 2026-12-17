// الحساب السريع: تسجيل اشترينا من / بعنا لـ / فلوس خرجت لـ / فلوس دخلت من، ومتابعة اللي لسه متدفعش
import { listAll, addQuickEntry } from '../lib/db.js';
import { QUICK_TYPES, hasDeal, quickPeopleList, quickTotals, balanceText } from '../lib/quick.js';
import { esc, busy, toast, numVal, today } from '../lib/ui.js';
import { fmtMoney } from '../lib/units.js';
import { loadRefs, store, accountOptions, pickAccount } from '../lib/store.js';

export async function render(root) {
  await loadRefs('accounts', 'items', 'warehouses');
  const itemLabel = (i) => `${i.code} — ${i.name}`;
  const [people, entries] = await Promise.all([listAll('quickPeople'), listAll('quickEntries')]);
  const list = quickPeopleList(people, entries);
  const tot = quickTotals(list);
  const qs = new URLSearchParams(location.hash.split('?')[1] || '');
  const pre = people.find((p) => p.id === qs.get('p'));
  const preType = QUICK_TYPES.some(([k]) => k === qs.get('t')) ? qs.get('t') : 'sold';
  root.innerHTML = `
    <header class="page-head"><a class="btn" href="#/more">رجوع</a><h1>الحساب السريع</h1></header>
    <p class="muted">لناس مش عملاء ولا موردين: سلفة، حاجة اشتريناها أو بعناها مرة، فلوس اتدفعت أو اتقبضت.</p>
    <div class="card" id="totals">
      <div class="kv"><span>عليهم لينا (لسه مادفعوش)</span><b class="nowrap good">${fmtMoney(tot.theyOwe)} ج</b></div>
      <div class="kv"><span>علينا ليهم (لسه مادفعناش)</span><b class="nowrap bad">${fmtMoney(tot.weOwe)} ج</b></div>
    </div>
    <form class="card form" id="qf">
      <h2>تسجيل جديد</h2>
      <div class="seg" id="types">${QUICK_TYPES.map(([k, l]) => `<label class="check"><input type="radio" name="type" value="${k}" ${k === preType ? 'checked' : ''}> ${l}</label>`).join('')}</div>
      <div class="grid2">
        <label>الاسم<input name="person" list="peopleList" autocomplete="off" value="${esc(pre?.name || '')}" placeholder="اسم الشخص"></label>
        <label id="phoneBox" hidden>تليفون (شخص جديد)<input name="phone" inputmode="tel" placeholder="اختياري"></label>
        <label><span id="amtLabel">المبلغ</span><input name="amount" inputmode="decimal" placeholder="0.00"></label>
        <label id="paidBox">المدفوع دلوقتي<input name="paid" inputmode="decimal" placeholder="0.00"></label>
        <label id="accBox">الحساب<select name="account">${accountOptions('cash')}</select></label>
        <label>التاريخ<input type="date" name="date" value="${today()}" max="${today()}"></label>
      </div>
      <label><span id="noteLabel">البيان</span><input name="note"></label>
      <fieldset id="stockBox" class="card">
        <legend>ربط بصنف من المخزن (اختياري)</legend>
        <small class="muted" id="stockHint"></small>
        <div class="grid2">
          <label>الصنف<input name="item" list="itemsList" autocomplete="off" placeholder="سيبه فاضي لو فلوس بس"></label>
          <label>المخزن<select name="wh">${store.warehouses.map((w) => `<option value="${w.id}">${esc(w.name)}</option>`).join('')}</select></label>
          <label>عدد التوب<input name="tops" inputmode="numeric" placeholder="0"></label>
          <label>متر<input name="meters" inputmode="decimal" placeholder="0.00"></label>
        </div>
      </fieldset>
      <div class="muted" id="effect"></div>
      <button class="btn primary big" id="qSave">تسجيل</button>
    </form>
    <datalist id="itemsList">${store.items.map((i) => `<option value="${esc(itemLabel(i))}">`).join('')}</datalist>
    <datalist id="peopleList">${people.map((p) => `<option value="${esc(p.name)}">`).join('')}</datalist>
    <h2>الناس</h2>
    <label class="check"><input type="checkbox" id="showAll"> اعرض اللي خالصين كمان</label>
    <div id="list" class="list"></div>`;
  const f = root.querySelector('#qf');
  const type = () => f.querySelector('[name=type]:checked').value;
  const existing = () => people.find((p) => p.name === f.person.value.trim());
  const sync = () => {
    const t = type(), deal = hasDeal(t);
    root.querySelector('#paidBox').hidden = !deal;
    root.querySelector('#stockBox').hidden = !deal;
    root.querySelector('#stockHint').textContent = t === 'sold' ? 'البضاعة هتتخصم من المخزن (أقدم التوبات الأول)' : 'هيدخل توبات جديدة بأرقام تلقائية، وتكلفة المتر = القيمة ÷ الأمتار';
    root.querySelector('#amtLabel').textContent = deal ? (t === 'sold' ? 'قيمة اللي بعناه' : 'قيمة اللي اشتريناه') : 'المبلغ';
    root.querySelector('#noteLabel').textContent = deal ? (t === 'sold' ? 'بعنا إيه' : 'اشترينا إيه') : 'البيان (اختياري)';
    root.querySelector('#phoneBox').hidden = !f.person.value.trim() || !!existing();
    const amt = numVal(f.amount), paid = deal ? numVal(f.paid) : 0;
    root.querySelector('#accBox').hidden = deal && !(paid > 0);
    const name = f.person.value.trim() || 'الشخص';
    let msg = '';
    if (amt > 0 && paid <= amt) {
      const rest = Math.round((amt - paid) * 100) / 100;
      if (t === 'sold') msg = rest ? `${name} هيبقى عليه لينا ${fmtMoney(rest)} زيادة` : 'اتدفع كله';
      else if (t === 'bought') msg = rest ? `هيبقى علينا لـ ${name} ${fmtMoney(rest)} زيادة` : 'اتدفع كله';
      else if (t === 'in') msg = `فلوس داخلة ${fmtMoney(amt)} — بتقلل اللي على ${name} (أو بتبقى ليه عندنا)`;
      else msg = `فلوس خارجة ${fmtMoney(amt)} — بتقلل اللي علينا لـ ${name} (أو بتبقى عليه لينا)`;
    }
    root.querySelector('#effect').textContent = msg;
  };
  f.oninput = sync; f.onchange = sync;
  f.onsubmit = (e) => {
    e.preventDefault();
    busy(root.querySelector('#qSave'), async () => {
      const ex = existing();
      const itemTxt = f.item.value.trim();
      const item = itemTxt ? store.items.find((i) => itemLabel(i) === itemTxt || i.code === itemTxt) : null;
      if (itemTxt && !item) { toast('الصنف مش موجود — اختاره من القايمة', 'error'); return; }
      const stock = item && hasDeal(type()) ? { itemId: item.id, warehouseId: f.wh.value, tops: f.tops.value.trim(), meters: f.meters.value.trim() } : null;
      const r = await addQuickEntry({ type: type(), person: ex ? { id: ex.id } : { name: f.person.value, phone: f.phone.value }, amount: numVal(f.amount), paid: numVal(f.paid), ...pickAccount(f.account.value), date: f.date.value, note: f.note.value.trim(), stock });
      toast('اتسجل');
      location.hash = `#/quick/${r.personId}`;
    });
  };
  const drawList = () => {
    const all = root.querySelector('#showAll').checked;
    const rows = list.filter((p) => all || Math.round(p.balance * 100) !== 0);
    root.querySelector('#list').innerHTML = rows.map((p) => `<a class="row-card" href="#/quick/${p.id}" data-person="${p.id}">
      <div class="row-top"><b>${esc(p.name)}</b><b class="nowrap ${p.balance > 0 ? 'good' : p.balance < 0 ? 'bad' : 'muted'}">${balanceText(p.balance)}${Math.round(p.balance * 100) ? ` ${fmtMoney(Math.abs(p.balance))}` : ''}</b></div>
      <div class="row-sub">${p.phone ? `<bdi dir="ltr">${esc(p.phone)}</bdi> · ` : ''}${p.lastDate ? `آخر حركة <bdi dir="ltr">${p.lastDate}</bdi>` : ''}</div>
    </a>`).join('') || `<div class="empty">${all ? 'لسه مفيش حد' : 'مفيش حد عليه أو ليه فلوس'}</div>`;
  };
  root.querySelector('#showAll').onchange = drawList;
  sync(); drawList();
}
