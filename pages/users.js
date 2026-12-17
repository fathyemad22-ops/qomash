import { esc, busy, toast } from '../lib/ui.js';
import { listUsers, saveInvite, deleteInvite, setUserAccess, createEmployee, disableUser, enableUser } from '../lib/db.js';
import { ROLES, me, PERM_LABELS, rolePerms } from '../lib/perms.js';

const DESC = {
  manager: 'كل حاجة + المستخدمين وسجل التغييرات والاسترجاع وإعدادات المكتب',
  accountant: 'كل الشغل اليومي والحسابات والمشتريات والتقارير، من غير المستخدمين والاسترجاع',
  sales: 'فواتير البيع وتحصيل الدفعات وإضافة عملاء، من غير تكاليف ولا مشتريات ولا تعديل فواتير مرحّلة',
};
const roleSelect = (name, val, withDisabled) => `<select name="${name}">${Object.entries(ROLES).filter(([k]) => withDisabled || k !== 'disabled').map(([k, l]) => `<option value="${k}" ${k === val ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
// مربعات الصلاحيات التفصيلية للدور: متعلّمة = مسموح، ومش متعلّمة = اتشالت من الموظف ده
const permBoxes = (role, perms = {}) => (['manager', 'accountant', 'sales'].includes(role)
  ? `<div class="perm-list">${rolePerms(role).map((k) => `<label class="check"><input type="checkbox" data-perm="${k}" ${perms[k] === false ? '' : 'checked'}> ${PERM_LABELS[k]}</label>`).join('')}</div>`
  : '');
const readPerms = (box) => Object.fromEntries([...box.querySelectorAll('[data-perm]')].filter((c) => !c.checked).map((c) => [c.dataset.perm, false]));
const removedText = (u) => { const n = Object.values(u.perms || {}).filter((v) => v === false).length; return n ? ` · <span class="bad">${n} صلاحية متشالة</span>` : ''; };

export async function render(root) {
  const { users, invites } = await listUsers();
  const pending = invites.filter((i) => !users.some((u) => u.email === i.id));
  root.innerHTML = `
    <header class="page-head"><a class="btn" href="#/more">رجوع</a><h1>الموظفين والصلاحيات</h1></header>
    <div class="card"><h2>الأدوار</h2>${Object.entries(DESC).map(([k, d]) => `<div class="kv"><b>${ROLES[k]}</b><span class="muted wrap">${d}</span></div>`).join('')}
      <p class="muted">ولكل موظف تقدر تشيل صلاحيات معينة من دوره (من «الصلاحيات» جنب اسمه).</p></div>
    <div class="card"><h2>الموظفين (${users.length})</h2>
      ${users.map((u) => { const off = u.role === 'disabled'; const self = u.id === me.uid; return `<div class="row-card" data-user="${esc(u.id)}">
        <div><b>${esc(u.name || u.email)}</b>${self ? ' <span class="chip">إنت</span>' : ''} <span class="chip ${off ? 'cancelled' : ''}">${ROLES[u.role] || u.role}</span>${removedText(u)}<div class="muted" dir="ltr">${esc(u.email || '')}</div></div>
        <div class="actions">
          ${self ? '' : `<button type="button" class="btn small" data-open="${esc(u.id)}">الصلاحيات</button>`}
          ${self ? '' : off ? `<button type="button" class="btn small" data-enable="${esc(u.id)}">رجّع الحساب${u.roleBefore ? ` (${ROLES[u.roleBefore]})` : ''}</button>` : `<button type="button" class="btn small danger" data-disable="${esc(u.id)}">إيقاف الحساب</button>`}
        </div>
        <div class="form" data-acc ${self ? '' : 'hidden'}>
          <div class="grid2">${roleSelect('role', u.role, true)}<button type="button" class="btn small" data-save="${esc(u.id)}">حفظ</button></div>
          <div data-boxes>${self ? '<small class="muted">صلاحياتك إنت بيغيّرها مدير تاني.</small>' : permBoxes(u.role, u.perms)}</div>
        </div></div>`; }).join('')}
    </div>
    <form class="card form" id="inv"><h2>إضافة موظف</h2>
      <label>الاسم<input name="name" autocomplete="off"></label>
      <label>الإيميل (بيدخل بيه)<input name="email" type="email" dir="ltr" autocomplete="off" required></label>
      <label>الباسورد<input name="password" type="text" dir="ltr" autocomplete="new-password" placeholder="6 حروف أو أرقام على الأقل"></label>
      <small class="muted">اكتب باسورد والبرنامج هيعمل الحساب على طول، وإنت تدّي الموظف الإيميل والباسورد. لو الموظف عنده حساب بالإيميل ده قبل كده، سيب الباسورد فاضي وهو يدخل بالباسورد بتاعه.</small>
      <label>الدور${roleSelect('role', 'sales', false)}</label>
      <details><summary>الصلاحيات التفصيلية (شيل العلامة من اللي مش عايزه يعمله)</summary><div id="newBoxes">${permBoxes('sales')}</div></details>
      <button class="btn primary">إضافة</button>
    </form>
    <div class="card"><h2>مستنيين أول دخول (${pending.length})</h2>
      ${pending.length ? pending.map((i) => `<div class="kv" data-invite="${esc(i.id)}"><span><b>${esc(i.name)}</b> <span class="chip">${ROLES[i.role]}</span><br><small dir="ltr" class="muted">${esc(i.id)}</small></span><button class="btn small danger" data-del="${esc(i.id)}">إلغاء</button></div>`).join('') : '<p class="muted">مفيش</p>'}
    </div>`;
  const rowOf = (el) => el.closest('[data-user]');
  root.querySelectorAll('[data-open]').forEach((b) => b.onclick = () => { const a = rowOf(b).querySelector('[data-acc]'); a.hidden = !a.hidden; });
  root.querySelectorAll('[data-user] select').forEach((s) => s.onchange = () => {
    const row = rowOf(s), u = users.find((x) => x.id === row.dataset.user);
    if (u.id !== me.uid) row.querySelector('[data-boxes]').innerHTML = permBoxes(s.value, s.value === u.role ? u.perms : {});
  });
  root.querySelectorAll('[data-save]').forEach((b) => b.onclick = () => busy(b, async () => {
    const row = rowOf(b), role = row.querySelector('select').value;
    if (role === 'disabled' && !confirm('المستخدم ده مش هيقدر يدخل البرنامج تاني لحد ما ترجّعله الحساب. متأكد؟')) return;
    await setUserAccess(b.dataset.save, role, readPerms(row));
    toast('اتحفظت الصلاحيات');
    render(root);
  }));
  root.querySelectorAll('[data-disable]').forEach((b) => b.onclick = () => busy(b, async () => {
    if (!confirm('إيقاف الحساب: الموظف مش هيقدر يدخل البرنامج ولا يقرا أو يكتب أي بيانات، لحد ما ترجّعله الحساب. متأكد؟')) return;
    await disableUser(b.dataset.disable);
    toast('اتوقف الحساب');
    render(root);
  }));
  root.querySelectorAll('[data-enable]').forEach((b) => b.onclick = () => busy(b, async () => {
    await enableUser(b.dataset.enable);
    toast('الحساب رجع');
    render(root);
  }));
  const f = root.querySelector('#inv');
  f.role.onchange = () => { root.querySelector('#newBoxes').innerHTML = permBoxes(f.role.value); };
  f.onsubmit = (e) => {
    e.preventDefault();
    busy(f.querySelector('button.primary'), async () => {
      const d = { email: f.email.value, name: f.name.value, role: f.role.value, perms: readPerms(root.querySelector('#newBoxes')) };
      if (f.password.value) {
        const r = await createEmployee({ ...d, password: f.password.value });
        toast(r.existed ? 'الإيميل ده عليه حساب بالفعل: اتضاف، والموظف يدخل بالباسورد بتاعه' : 'اتعمل الحساب — ادّي الموظف الإيميل والباسورد');
      } else {
        await saveInvite(d);
        toast('اتضاف — الموظف يدخل بالإيميل ده والباسورد بتاعه');
      }
      render(root);
    });
  };
  root.querySelectorAll('[data-del]').forEach((b) => b.onclick = () => busy(b, async () => {
    if (!confirm('إلغاء الدعوة؟')) return;
    await deleteInvite(b.dataset.del);
    render(root);
  }));
}
