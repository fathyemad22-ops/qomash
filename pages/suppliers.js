import { allPartiesData } from '../lib/db.js';
import { balanceOf } from '../lib/ledger.js';
import { esc, busy, today } from '../lib/ui.js';
import { exportSheet } from '../lib/excel.js';
import { fmtMoney } from '../lib/units.js';

export async function render(root) {
  const data = (await allPartiesData('supplier')).map((d) => ({ ...d.party, balance: balanceOf(d.entries) })).sort((a, b) => b.balance - a.balance);
  root.innerHTML = `
    <header class="page-head"><a class="btn" href="#/more">رجوع</a><h1>الموردين</h1><button class="btn" id="xl">إكسل</button><a class="btn primary" href="#/supplier/new">+ مورد</a></header>
    <input id="q" class="search" type="search" placeholder="بحث بالاسم أو الموبايل">
    <div class="card"><div class="kv total"><span>إجمالي المستحق للموردين</span><span>${fmtMoney(data.reduce((s, c) => s + Math.round(c.balance * 100), 0) / 100)} ج</span></div></div>
    <div id="list" class="list"></div>`;
  const draw = () => {
    const q = root.querySelector('#q').value.trim();
    root.querySelector('#list').innerHTML = data.filter((c) => !q || c.name.includes(q) || (c.phone || '').includes(q)).map((c) => `
      <a class="row-card" href="#/supplier/${c.id}">
        <div class="row-top"><b>${esc(c.name)}</b><b class="${c.balance > 0 ? 'bad' : c.balance < 0 ? 'good' : ''}">${fmtMoney(c.balance)} ج</b></div>
        <div class="row-sub">${esc(c.phone || '')}${c.balance > 0 ? ' · عليك له' : c.balance < 0 ? ' · ليك عنده' : ''}</div>
      </a>`).join('') || `<div class="empty">${data.length ? 'مفيش موردين مطابقين' : 'مفيش موردين لسه. اضغط "+ مورد"'}</div>`;
  };
  root.querySelector('#q').oninput = draw;
  root.querySelector('#xl').onclick = (e) => busy(e.target, () => exportSheet(`الموردين ${today()}`, 'الموردين',
    ['الاسم', 'الموبايل', 'العنوان', 'المستحق للمورد'], data.map((c) => [c.name, c.phone || '', c.address || '', c.balance])));
  draw();
}
