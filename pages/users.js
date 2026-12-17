import { esc, busy, toast } from '../lib/ui.js';
import { listUsers, saveInvite, deleteInvite, setUserRole } from '../lib/db.js';
import { ROLES, me } from '../lib/perms.js';

const DESC = {
  manager: 'كل حاجة + المستخدمين وسجل التغييرات والاسترجاع وإعدادات المكتب',
  accountant: 'كل الشغل اليومي والحسابات والمشتريات والتقارير، من غير المستخدمين والاسترجاع',
  sales: 'فواتير البيع وتحصيل الدفعات وإضافة عملاء، من غير تكاليف ولا مشتريات ولا تعديل فواتير مرحّلة',
};
const roleSelect = (name, val, withDisabled) => `<select name="${name}">${Object.entries(ROLES).filter(([k]) => withDisabled || k !== 'disabled').map(([k, l]) => `<option value="${k}" ${k === val ? 'selected' : ''}>${l}</option>`).join('')}</select>`;

export async function render(root) {
  const { users, invites } = await listUsers();
  const pending = invites.filter((i) => !users.some((u) => u.email === i.id));
  root.innerHTML = `
    <header class="page-head"><a class="btn" href="#/more">رجوع</a><h1>المستخدمين والصلاحيات</h1></header>
    <div class="card"><h2>الصلاحيات</h2>${Object.entries(DESC).map(([k, d]) => `<div class="kv"><b>${ROLES[k]}</b><span class="muted wrap">${d}</span></div>`).join('')}</div>
    <div class="card"><h2>المستخدمين (${users.length})</h2>
      ${users.map((u) => `<div class="row-card" data-user="${esc(u.id)}"><div><b>${esc(u.name || u.email)}</b>${u.id === me.uid ? ' <span class="chip">إنت</span>' : ''}<div class="muted" dir="ltr">${esc(u.email || '')}</div></div>
        <div class="grid2">${roleSelect('role', u.role, true)}<button class="btn small" data-save="${esc(u.id)}">حفظ</button></div></div>`).join('')}
    </div>
    <form class="card form" id="inv"><h2>إضافة مستخدم</h2>
      <label>الإيميل<input name="email" type="email" dir="ltr" autocomplete="off" required></label>
      <label>الاسم<input name="name" autocomplete="off"></label>
      <label>الصلاحية${roleSelect('role', 'sales', false)}</label>
      <button class="btn primary">إضافة</button>
      <small class="muted">بعد الإضافة: اعمل للشخص ده حساب بنفس الإيميل من Firebase Console ← Authentication ← Add user، وابعتله الإيميل والباسورد. أول ما يدخل هياخد الصلاحية اللي اخترتها.</small>
    </form>
    <div class="card"><h2>مستنيين أول دخول (${pending.length})</h2>
      ${pending.length ? pending.map((i) => `<div class="kv" data-invite="${esc(i.id)}"><span><b>${esc(i.name)}</b> <span class="chip">${ROLES[i.role]}</span><br><small dir="ltr" class="muted">${esc(i.id)}</small></span><button class="btn small danger" data-del="${esc(i.id)}">إلغاء</button></div>`).join('') : '<p class="muted">مفيش</p>'}
    </div>`;
  root.querySelectorAll('[data-save]').forEach((b) => b.onclick = () => busy(b, async () => {
    const role = b.closest('[data-user]').querySelector('select').value;
    if (role === 'disabled' && !confirm('المستخدم ده مش هيقدر يدخل البرنامج تاني لحد ما ترجّعله صلاحية. متأكد؟')) return;
    await setUserRole(b.dataset.save, role);
    toast('اتحفظت الصلاحية');
    render(root);
  }));
  const f = root.querySelector('#inv');
  f.onsubmit = (e) => {
    e.preventDefault();
    busy(f.querySelector('button'), async () => {
      await saveInvite({ email: f.email.value, name: f.name.value, role: f.role.value });
      toast('اتضاف — اعمله حساب من Firebase Console');
      render(root);
    });
  };
  root.querySelectorAll('[data-del]').forEach((b) => b.onclick = () => busy(b, async () => {
    if (!confirm('إلغاء الدعوة؟')) return;
    await deleteInvite(b.dataset.del);
    render(root);
  }));
}
