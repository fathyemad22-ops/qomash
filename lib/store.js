// بيانات مرجعية بتتحمّل مع كل فتح شاشة (من الكاش لو أوفلاين)
import { listAll, getOne, setSalesDiscountCap } from './db.js';
import { accountsList, typeName } from './accounts.js';
import { esc } from './ui.js';

export const store = { items: [], warehouses: [], customers: [], settings: {}, accounts: accountsList() };

export async function loadRefs(...names) {
  const want = names.length ? names : ['items', 'warehouses', 'customers', 'settings'];
  await Promise.all(want.map(async (n) => {
    if (n === 'settings') { store.settings = (await getOne('meta', 'settings')) || {}; setSalesDiscountCap(store.settings.maxSalesDiscountPct); }
    else if (n === 'accounts') store.accounts = accountsList(await listAll('accounts'));
    else store[n] = (await listAll(n)).sort((a, b) => (a.code || a.name || '').localeCompare(b.code || b.name || '', 'ar'));
  }));
  if (want.includes('warehouses')) store.warehouses.sort((a, b) => (a.id === 'main' ? -1 : b.id === 'main' ? 1 : a.name.localeCompare(b.name, 'ar')));
  if (want.includes('customers')) store.customers.sort((a, b) => (a.id === 'cash' ? -1 : b.id === 'cash' ? 1 : a.name.localeCompare(b.name, 'ar')));
  return store;
}

export const itemsById = () => new Map(store.items.map((i) => [i.id, i]));
export const whName = (id) => store.warehouses.find((w) => w.id === id)?.name || '—';

// خانة "الطريقة / الحساب" في الفواتير والدفعات: القيمة = id الحساب (الحساب الأساسي لكل نوع id بتاعه = النوع)
export function accountOptions(selected = 'cash') {
  return store.accounts.filter((a) => a.active !== false || a.id === selected)
    .map((a) => `<option value="${a.id}" ${a.id === selected ? 'selected' : ''}>${esc(a.name)}</option>`).join('');
}
export function pickAccount(id) {
  const a = store.accounts.find((x) => x.id === id);
  return a ? { accountId: a.id, method: a.type } : { accountId: id, method: id };
}
// اسم الحساب لحركة/دفعة (الحركات القديمة: اسم النوع)
export function accountLabel(x) {
  const id = x.accountId || x.method || x.payAccount || x.payMethod;
  return store.accounts.find((a) => a.id === id)?.name || typeName(id);
}
