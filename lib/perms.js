// الصلاحيات: مدير / محاسب / مبيعات
export const ROLES = { manager: 'مدير', accountant: 'محاسب', sales: 'مبيعات', disabled: 'موقوف' };

const ALL = ['manager', 'accountant', 'sales'];
const ACC = ['manager', 'accountant'];
const MGR = ['manager'];
const P = {
  dashboard: ALL,
  'sales.view': ALL, 'sales.create': ALL, 'sales.post': ALL,
  'sales.cancel': ACC, // تعديل أو إلغاء فاتورة مرحّلة
  'customers.view': ALL, 'customers.add': ALL, 'payments.receive': ALL,
  reminders: ALL, late: ALL, // شاشة التذكير بالواتساب (العملاء اللي عليهم فلوس)
  'customers.edit': ACC, 'payments.cancel': ACC, aging: ACC,
  'items.view': ALL, 'stock.view': ALL,
  'items.edit': ACC, 'stock.move': ACC, 'costs.view': ACC,
  purchases: ACC, suppliers: ACC, returns: ACC, cash: ACC, closing: ACC, // الخزنة والتحويل بين الحسابات وتقفيل اليوم
  adjust: ACC, // قيود يدوية مدين/دائن على حساب عميل أو مورد
  quick: ACC, // الحساب السريع (ناس مش عملاء ولا موردين)
  accounts: MGR, // إضافة حساب وتعديل اسمه ورصيده الافتتاحي وإيقافه
  expenses: ACC, reports: ACC, import: ACC, backup: ACC, demo: ACC,
  'settings.edit': MGR, users: MGR, audit: MGR, restore: MGR, wipe: MGR,
};

export const me = { uid: null, email: null, name: null, role: null, perms: {} };
// الصلاحية = الدور + الاستثناءات بتاعة الموظف (perms[x] === false = اتشالت منه). الاستثناءات بتشيل بس، مبتزوّدش على الدور.
export function can(perm, role, perms) {
  if (role === undefined) { role = me.role; perms = me.perms; }
  const r = P[perm];
  if (!r) throw new Error(`صلاحية غير معرّفة: ${perm}`);
  return r.includes(role) && !(perms && perms[perm] === false);
}

// الصلاحيات التفصيلية في شاشة المستخدمين (الرئيسية دايمًا متاحة)
export const PERM_LABELS = {
  'sales.view': 'يشوف فواتير البيع', 'sales.create': 'يعمل فاتورة بيع (مسودة)', 'sales.post': 'يرحّل فاتورة البيع', 'sales.cancel': 'يعدّل أو يلغي فاتورة مرحّلة',
  'customers.view': 'يشوف العملاء وكشوف حسابهم', 'customers.add': 'يضيف عميل', 'customers.edit': 'يعدّل بيانات العميل', 'payments.receive': 'يحصّل دفعة', 'payments.cancel': 'يلغي دفعة',
  reminders: 'تذكير العملاء بالواتساب', late: 'العملاء المتأخرين', aging: 'أعمار الديون',
  'items.view': 'يشوف الأصناف والمخزون', 'items.edit': 'يضيف ويعدّل الأصناف والأسعار', 'stock.move': 'إضافة وصرف وجرد وتحويل مخزون', 'costs.view': 'يشوف التكاليف',
  purchases: 'المشتريات', suppliers: 'الموردين', returns: 'المرتجعات', cash: 'الخزنة والتحويل بين الحسابات', closing: 'تقفيل اليوم', adjust: 'القيود اليدوية', quick: 'الحساب السريع',
  accounts: 'إضافة وتعديل الحسابات (كاش/محفظة/بنك)', expenses: 'المصاريف', reports: 'التقارير', import: 'الاستيراد من إكسل', backup: 'النسخة الاحتياطية', demo: 'البيانات التجريبية',
  'settings.edit': 'تعديل الإعدادات', users: 'المستخدمين والصلاحيات', audit: 'سجل التغييرات', restore: 'الاسترجاع من نسخة', wipe: 'مسح كل البيانات',
};
export const rolePerms = (role) => Object.keys(PERM_LABELS).filter((k) => P[k].includes(role));
// تنضيف الاستثناءات: بس اللي تبع الدور، وقيمتها false
export const cleanPerms = (role, perms = {}) => Object.fromEntries(rolePerms(role).filter((k) => perms[k] === false).map((k) => [k, false]));
export const PERMS = P;
