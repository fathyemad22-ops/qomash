import { allCustomersData } from '../lib/db.js';
import { balanceOf } from '../lib/ledger.js';
import { esc, busy, today } from '../lib/ui.js';
import { exportSheet } from '../lib/excel.js';
import { can } from '../lib/perms.js';
import { fmtMoney } from '../lib/units.js';
import { loadRefs, store } from '../lib/store.js';
import { policyOf, installmentStatus, creditSetting } from '../lib/credit.js';

export async function render(root) {
  const [all] = await Promise.all([allCustomersData(), loadRefs('settings')]);
  const s = store.settings, opt = { day: creditSetting(s, 'installmentDay'), grace: creditSetting(s, 'lateGraceDays') };
  const data = all.map((d) => { const pol = policyOf(d.customer, s); return { ...d.customer, balance: balanceOf(d.entries), limit: pol.limit, inst: installmentStatus(d.entries, pol, today(), opt) }; });
  let sort = 'balance';
  root.innerHTML = `
    <header class="page-head"><h1>العملاء</h1><button class="btn" id="xl">إكسل</button>${can('aging') ? '<a class="btn" href="#/aging">أعمار الديون</a>' : ''}<a class="btn primary" href="#/customer/new">+ عميل</a></header>
    <input id="q" class="search" type="search" placeholder="بحث بالاسم أو الموبايل">
    <div class="seg" id="seg"><button data-s="balance" class="on">الأعلى مديونية</button><button data-s="name">بالاسم</button></div>
    <div class="card"><div class="kv total"><span>إجمالي المديونيات</span><span id="sum"></span></div></div>
    <div id="list" class="list"></div>`;
  root.querySelector('#sum').textContent = `${fmtMoney(data.reduce((s, c) => s + Math.round(c.balance * 100), 0) / 100)} ج`;
  const draw = () => {
    const q = root.querySelector('#q').value.trim();
    const rows = data.filter((c) => !q || c.name.includes(q) || (c.phone || '').includes(q))
      .sort((a, b) => (sort === 'balance' ? b.balance - a.balance : a.name.localeCompare(b.name, 'ar')));
    root.querySelector('#list').innerHTML = rows.map((c) => {
      const over = c.limit > 0 && c.balance > c.limit;
      return `<a class="row-card" href="#/customer/${c.id}">
        <div class="row-top"><b>${esc(c.name)}</b><b class="${c.balance > 0 ? 'bad' : c.balance < 0 ? 'good' : ''}">${fmtMoney(c.balance)} ج</b></div>
        <div class="row-sub">${esc(c.phone || '')}${c.limit > 0 ? ` · الحد ${fmtMoney(c.limit)}` : ''}${over ? ' · <span class="bad">عدّى الحد</span>' : ''}${c.inst?.isLate ? ` · <span class="bad">متأخر قسط ${fmtMoney(c.inst.due)}</span>` : ''}${c.balance < 0 ? ' · ليه عندك' : ''}</div>
      </a>`;
    }).join('') || '<div class="empty">مفيش عملاء مطابقين</div>';
  };
  root.querySelector('#q').oninput = draw;
  root.querySelector('#seg').onclick = (e) => { if (e.target.dataset.s) { sort = e.target.dataset.s; root.querySelectorAll('#seg button').forEach((b) => b.classList.toggle('on', b.dataset.s === sort)); draw(); } };
  root.querySelector('#xl').onclick = (e) => busy(e.target, () => exportSheet(`العملاء ${today()}`, 'العملاء',
    ['الاسم', 'الموبايل', 'العنوان', 'الرصيد الحالي', 'حد الائتمان'], data.map((c) => [c.name, c.phone || '', c.address || '', c.balance, c.limit || 0])));
  draw();
}
