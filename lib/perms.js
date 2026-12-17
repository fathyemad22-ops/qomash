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

export const me = { uid: null, email: null, name: null, role: null };
export function can(perm, role = me.role) {
  const r = P[perm];
  if (!r) throw new Error(`صلاحية غير معرّفة: ${perm}`);
  return r.includes(role);
}
export const PERMS = P;
