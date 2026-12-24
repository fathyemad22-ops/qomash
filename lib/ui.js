// أدوات واجهة بسيطة مشتركة بين الصفحات
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function toast(msg, type = 'ok') {
  let box = document.getElementById('toast');
  if (!box) { box = document.createElement('div'); box.id = 'toast'; document.body.appendChild(box); }
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => el.remove(), type === 'err' ? 6000 : 3000);
}

// تشغيل عملية مع تعطيل الزرار وعرض الخطأ بالعربي
export async function busy(btn, fn) {
  if (btn) { btn.disabled = true; btn.dataset.label = btn.textContent; btn.textContent = 'جاري التنفيذ…'; }
  try { return await fn(); }
  catch (e) { console.error(e); toast(arabicError(e), 'err'); return undefined; }
  finally { if (btn) { btn.disabled = false; btn.textContent = btn.dataset.label; } }
}

export class AppError extends Error {}

export function arabicError(e) {
  if (e instanceof AppError) return e.message;
  const code = e?.code || '';
  const map = {
    'auth/invalid-credential': 'الإيميل أو كلمة السر غلط',
    'auth/wrong-password': 'كلمة السر غلط',
    'auth/user-not-found': 'مفيش مستخدم بالإيميل ده. المدير يعمله من شاشة المستخدمين',
    'auth/invalid-email': 'الإيميل مكتوب غلط',
    'user_already_exists': 'الإيميل ده معمول بيه حساب قبل كده. جرّب تسجيل الدخول',
    'weak_password': 'كلمة السر ضعيفة. 6 حروف أو أرقام على الأقل',
    'signup/failed': 'مقدرناش نعمل المكتب. جرّب تاني',
    'signup/confirm_email': 'اتعمل حسابك. افتح إيميلك وأكّد الحساب، وبعدين ادخل',
    'email_not_confirmed': 'لازم تأكّد إيميلك الأول. بص في صندوق الوارد (أو الـSpam)',
    'invalid_grant': 'الإيميل أو كلمة السر غلط، أو الحساب لسه مااتأكدش',
    'account_disabled': 'الحساب ده موقوف. كلّم مدير المكتب',
    'auth/too-many-requests': 'محاولات كتير. استنى شوية وجرّب تاني',
    'auth/network-request-failed': 'مفيش اتصال بالإنترنت. تسجيل الدخول أول مرة محتاج نت',
    'auth/api-key-not-valid.-please-pass-a-valid-api-key.': 'مفتاح القاعدة غلط. راجع الإعداد',
    'permission-denied': 'مفيش صلاحية. اتأكد إنك مسجّل دخول وإن قواعد Firestore متركّبة صح',
    'unavailable': 'مفيش اتصال بالإنترنت. العملية دي محتاجة نت؛ جرّب لما يرجع',
    'failed-precondition': 'العملية اتلغت لأن البيانات اتغيرت في نفس اللحظة. جرّب تاني',
    'aborted': 'العملية اتلغت لأن البيانات اتغيرت في نفس اللحظة. جرّب تاني',
  };
  return map[code] || (e?.message && /[\u0600-\u06FF]/.test(e.message) ? e.message : `حصل خطأ غير متوقع${code ? ` (${code})` : ''}. جرّب تاني`);
}

export function numVal(input) {
  const v = String(input.value).trim().replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(',', '.');
  return v === '' ? 0 : Number(v);
}

export const statusLabel = { draft: 'مسودة', posted: 'مرحّلة', cancelled: 'ملغية' };
