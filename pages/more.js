import { can, me, ROLES } from '../lib/perms.js';
import { esc } from '../lib/ui.js';

const groups = [
  ['المخزون والمشتريات', [['#/design/new', '+ رسمة بألوانها (خامة ← رسمة ← لون)', 'items.edit'], ['#/tops', 'التوبات والفضلات (بحث برقم التوب)', 'items.view'], ['#/stock', 'حركات المخزون', 'stock.move'], ['#/purchases', 'فواتير الشراء', 'purchases'], ['#/purchase/new', '+ فاتورة شراء', 'purchases'], ['#/suppliers', 'الموردين', 'suppliers'], ['#/returns', 'المرتجعات', 'returns']]],
  ['الفلوس', [['#/cash', 'الخزنة', 'cash'], ['#/accounts', 'الحسابات والتحويل بينها', 'cash'], ['#/closing', 'تقفيل اليوم', 'closing'], ['#/quick', 'الحساب السريع (ناس مش عملاء ولا موردين)', 'quick'], ['#/expenses', 'المصاريف', 'expenses'], ['#/aging', 'أعمار الديون', 'aging'], ['#/late', 'المتأخرين في الأقساط', 'late'], ['#/reminders', 'تذكير العملاء بالواتساب', 'reminders']]],
  ['التقارير والبيانات', [['#/reports', 'التقارير', 'reports'], ['#/import', 'استيراد من إكسل', 'import'], ['#/settings', 'نسخة احتياطية', 'backup'], ['#/restore', 'استرجاع نسخة احتياطية', 'restore']]],
  ['النظام', [['#/users', 'المستخدمين والصلاحيات', 'users'], ['#/audit', 'سجل التغييرات', 'audit'], ['#/settings', 'الإعدادات', 'dashboard']]],
];
export function render(root) {
  root.innerHTML = `<header class="page-head"><h1>المزيد</h1></header>
    <div class="card"><div class="kv"><span>${esc(me.name)}</span><span class="chip">${ROLES[me.role]}</span></div></div>
    ${groups.map(([t, links]) => [t, links.filter((l) => can(l[2]))]).filter(([, l]) => l.length).map(([t, links]) => `<h2>${t}</h2><div class="menu">${links.map(([h, l]) => `<a class="row-card menu-item" href="${h}">${l}</a>`).join('')}</div>`).join('')}`;
}
