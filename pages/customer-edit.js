import { getOne, saveCustomer, saveSupplier } from '../lib/db.js';
import { esc, busy, toast, numVal, today } from '../lib/ui.js';
import { can } from '../lib/perms.js';
import { loadRefs, store } from '../lib/store.js';
import { policyOf, creditSetting } from '../lib/credit.js';
import { fmtMoney } from '../lib/units.js';

const optNum = (el) => (el.value.trim() === '' ? null : numVal(el));

// نفس الشاشة للعميل والمورد
export async function render(root, [id]) {
  const sup = location.hash.startsWith('#/supplier');
  const T = sup ? { coll: 'suppliers', base: '#/supplier', list: '#/suppliers', one: 'المورد', neu: 'مورد جديد', save: saveSupplier, hint: 'موجب = عليك فلوس للمورد، سالب = ليك فلوس عنده', limit: false }
    : { coll: 'customers', base: '#/customer', list: '#/customers', one: 'العميل', neu: 'عميل جديد', save: saveCustomer, hint: 'موجب = العميل عليه فلوس، سالب = ليه فلوس عندك', limit: true };
  const c = id ? await getOne(T.coll, id) : { name: '', phone: '', address: '', openingBalance: 0, openingDate: today(), creditLimit: 0, notes: '' };
  if (!c) { root.innerHTML = `<div class="card error">${T.one} مش موجود</div>`; return; }
  await loadRefs('settings');
  const s = store.settings, pol = policyOf({ ...c, id: id || 'new' }, s).custom;
  const showPol = T.limit && can('customers.edit') && id !== 'cash';
  const defTxt = (k, money) => { const v = Number(creditSetting(s, k)); return v ? `الافتراضي ${money ? fmtMoney(v) : v}` : 'الافتراضي: مفيش'; };
  root.innerHTML = `
    <header class="page-head"><a class="btn" href="${id ? `${T.base}/${id}` : T.list}">رجوع</a><h1>${id ? `تعديل ${esc(c.name)}` : T.neu}</h1></header>
    <form class="card form" id="f">
      <label>الاسم<input name="name" value="${esc(c.name)}" required></label>
      <div class="grid2">
        <label>الموبايل<input name="phone" dir="ltr" inputmode="tel" value="${esc(c.phone || '')}"></label>
      </div>
      <fieldset class="policy" ${showPol ? '' : 'hidden'}><legend>سياسة الآجل</legend>
        <div class="grid2">
          <label>حد الائتمان (ج)<input name="creditLimit" inputmode="decimal" value="${pol.limit ?? ''}" placeholder="${defTxt('defaultCreditLimit', true)}"></label>
          <label>المقدم الأدنى %<input name="downPct" inputmode="decimal" value="${pol.downPct ?? ''}" placeholder="${defTxt('defaultDownPct')}"></label>
          <label>القسط الأسبوعي (ج)<input name="weekly" inputmode="decimal" value="${pol.weekly ?? ''}" placeholder="${defTxt('defaultWeeklyInstallment', true)}"></label>
          <label>الأقساط بتتحسب من<input type="date" name="policyFrom" value="${pol.from || ''}"></label>
        </div>
        <small class="muted">سيب الخانة فاضية = الافتراضي من الإعدادات. اكتب 0 = من غير حد / من غير مقدم / من غير أقساط للعميل ده.</small>
      </fieldset>
      <label>العنوان<input name="address" value="${esc(c.address || '')}"></label>
      <div class="grid2" ${can('customers.edit') ? '' : 'hidden'}>
        <label>الرصيد الافتتاحي<input name="openingBalance" inputmode="decimal" value="${c.openingBalance || ''}" placeholder="0"></label>
        <label>بتاريخ<input type="date" name="openingDate" value="${c.openingDate || (c.createdAt || today()).slice(0, 10)}"></label>
      </div>
      <small class="muted">الرصيد الافتتاحي: ${T.hint}. التاريخ بيتحسب بيه في أعمار الديون.</small>
      <label>ملاحظات<textarea name="notes" rows="2">${esc(c.notes || '')}</textarea></label>
      <button class="btn primary big" id="save">حفظ</button>
    </form>`;
  const f = root.querySelector('#f');
  f.onsubmit = (e) => {
    e.preventDefault();
    busy(root.querySelector('#save'), async () => {
      const data = { name: f.name.value.trim(), phone: f.phone.value.trim(), address: f.address.value.trim(), openingBalance: numVal(f.openingBalance), openingDate: f.openingDate.value, creditLimit: c.creditLimit || 0, notes: f.notes.value.trim() };
      if (showPol) {
        data.creditPolicy = { limit: optNum(f.creditLimit), downPct: optNum(f.downPct), weekly: optNum(f.weekly), from: f.policyFrom.value || null };
        data.creditLimit = data.creditPolicy.limit > 0 ? data.creditPolicy.limit : 0; // للشاشات والإكسل القديمة
      }
      const newId = await T.save(id || null, data);
      toast(`اتحفظ ${T.one}`);
      location.hash = `${T.base}/${newId}`;
    });
  };
}
