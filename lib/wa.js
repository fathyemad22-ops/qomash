// واتساب: تظبيط الرقم، النصوص الجاهزة من الإعدادات، وشاشة الإرسال (صورة + نص)
import { auth, setDoc, ref } from '../firebase.js';
import { esc, toast } from './ui.js';
import { store } from './store.js';

// النصوص الافتراضية — بتتعدل من الإعدادات. الكلمات اللي بين {} بتتبدل بالبيانات
export const WA_DEFAULTS = {
  waCountryCode: '20',
  waOwnerPhone: '',
  waInvoiceText: 'أهلاً {الاسم}، دي فاتورة رقم {رقم} بتاريخ {التاريخ} بإجمالي {المبلغ} ج. رصيد حسابك دلوقتي {الرصيد} ج.\n{المكتب}',
  waStatementText: 'أهلاً {الاسم}، ده كشف حسابك من {من} لـ {إلى}. الرصيد {الرصيد} ج.\n{المكتب}',
  waReceiptText: 'أهلاً {الاسم}، استلمنا منك {المبلغ} ج بإيصال رقم {رقم} بتاريخ {التاريخ}. رصيدك بعد الدفعة {الرصيد} ج. شكرًا ليك.\n{المكتب}',
  waReminderText: 'أهلاً {الاسم}، تذكير ودي: رصيد حسابك عندنا {الرصيد} ج، منه {المتأخر} ج عدّى عليه ميعاد السداد. أقدم فاتورة مفتوحة من {الأيام} يوم. ياريت تحدد لنا ميعاد السداد.\n{المكتب} {تليفون_المكتب}',
  waClosingText: 'تقفيل يوم {التاريخ}: مبيعات {المبيعات} ج، تحصيل {التحصيل} ج، مصاريف {المصاريف} ج، حركة الكاش {حركة_الكاش} ج، رصيد الدرج {رصيد_الدرج} ج، فرق التقفيل: {الفرق}.',
  waLateText: 'أهلاً {الاسم}، القسط الأسبوعي {القسط} ج، والمستحق عليك دلوقتي {المستحق} ج من {الأيام} يوم. رصيدك الكلي {الرصيد} ج. ياريت تسدد القسط.\n{المكتب} {تليفون_المكتب}',
  reminderMinBalance: 1,
  reminderEveryDays: 7,
};
// الكلمات المتاحة في كل نص (بتظهر تحت الخانة في الإعدادات)
export const WA_VARS = {
  waInvoiceText: ['الاسم', 'رقم', 'التاريخ', 'المبلغ', 'المدفوع', 'المتبقي', 'الرصيد', 'المكتب', 'تليفون_المكتب'],
  waStatementText: ['الاسم', 'من', 'إلى', 'الرصيد', 'المكتب', 'تليفون_المكتب'],
  waReceiptText: ['الاسم', 'رقم', 'التاريخ', 'المبلغ', 'الطريقة', 'الرصيد', 'المكتب', 'تليفون_المكتب'],
  waReminderText: ['الاسم', 'الرصيد', 'المتأخر', 'الأيام', 'أقدم_فاتورة', 'المكتب', 'تليفون_المكتب'],
  waLateText: ['الاسم', 'القسط', 'المستحق', 'الأيام', 'الرصيد', 'المكتب', 'تليفون_المكتب'],
  waClosingText: ['التاريخ', 'المبيعات', 'التحصيل', 'المصاريف', 'حركة_الكاش', 'رصيد_الدرج', 'الفرق', 'المكتب'],
};
export const waSetting = (k) => {
  const v = store.settings?.[k];
  return v === undefined || v === null || v === '' ? WA_DEFAULTS[k] : v;
};

// التاريخ بعد كلام عربي بيتقلب (17-12-2026) — علامة اتجاه مخفية قبله بتظبطه في الشات وفي الصورة
export const ltrDate = (d) => (d ? `\u200E${d}` : d);
export function fillTemplate(tpl, vars) {
  return String(tpl || '').replace(/\{([^{}]+)\}/g, (m, k) => (vars[k.trim()] !== undefined && vars[k.trim()] !== null ? String(vars[k.trim()]) : m));
}
export const officeVars = () => ({ 'المكتب': store.settings?.logoText || store.settings?.officeName || '', 'تليفون_المكتب': store.settings?.phone || '' });

// رقم الموبايل بصيغة واتساب الدولية (أرقام بس، من غير + ولا 00)
// 01012345678 ← 201012345678 · +20 101 234 5678 ← 201012345678 · رقم فاضي/غلط ← ''
export function normalizePhone(raw, cc = waSetting('waCountryCode')) {
  let d = String(raw || '').replace(/[٠-٩]/g, (x) => '٠١٢٣٤٥٦٧٨٩'.indexOf(x)).replace(/[۰-۹]/g, (x) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(x)).replace(/\D/g, '');
  const code = String(cc || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0')) d = code + d.slice(1);
  else if (code && !d.startsWith(code) && d.length <= 10) d = code + d;
  return d.length >= 10 && d.length <= 15 ? d : '';
}
export const waLink = (phone, text) => `https://wa.me/${phone || ''}?text=${encodeURIComponent(text || '')}`;

// سجل التغييرات: مين بعت إيه لمين
export function logSend(entity, entityId, info) {
  try {
    setDoc(ref('auditLog'), { userId: auth.currentUser?.uid || null, userEmail: auth.currentUser?.email || null, action: 'whatsapp', entity, entityId: entityId || null, before: null, after: info, at: new Date().toISOString() });
  } catch (e) { console.warn('audit whatsapp', e); }
}

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
async function copyImage(blob) {
  try {
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') return false;
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  } catch { return false; }
}
function openUrl(url) {
  const w = window.open(url, '_blank', 'noopener');
  if (!w) location.href = url;
}

// شاشة الإرسال. الصورة بتتعمل الأول، وكل زرار بيشتغل في ضغطته هو (الموبايل بيرفض المشاركة بعد انتظار)
// opts: { title, name, phone (خام), text, makeImage: async () => Blob, fileName, log: [entity, id, info] }
export async function openSendSheet(opts) {
  const phone = normalizePhone(opts.phone);
  const wrapEl = document.createElement('div');
  wrapEl.className = 'sheet-wrap';
  wrapEl.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(opts.title)}">
    <div class="row-top"><h2>${esc(opts.title)}</h2><button type="button" class="btn small" data-x>إغلاق</button></div>
    <div class="muted">${opts.phone !== undefined ? (phone ? `لـ ${esc(opts.name || '')} · <bdi dir="ltr">+${esc(phone)}</bdi>` : `<span class="bad">${esc(opts.name || '')} مالوش رقم موبايل صحيح. ضيفه من "تعديل" عشان الشات يفتح على طول.</span>`) : ''}</div>
    <div class="sheet-img" data-img><div class="muted">جاري تجهيز الصورة…</div></div>
    <label>الرسالة<textarea data-text rows="4">${esc(opts.text || '')}</textarea></label>
    <div class="sheet-actions">
      <button type="button" class="btn primary big" data-share disabled>ابعت الصورة على واتساب</button>
      <small class="muted" data-share-hint>هتختار واتساب، وبعدين ${esc(opts.name || 'الشخص')} من الشاتات.</small>
      <button type="button" class="btn big" data-chat disabled>${phone ? `افتح شات ${esc(opts.name || '')}` : 'افتح واتساب'}</button>
      <small class="muted">بيفتح الشات والرسالة مكتوبة، والصورة بتتحفظ عندك (ولو على الكمبيوتر بتتنسخ — الصقها في الشات).</small>
      <button type="button" class="btn" data-dl disabled>تنزيل الصورة بس</button>
    </div></div>`;
  document.body.appendChild(wrapEl);
  const $ = (s) => wrapEl.querySelector(s);
  const close = () => { wrapEl.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  $('[data-x]').onclick = close;
  wrapEl.onclick = (e) => { if (e.target === wrapEl) close(); };
  let blob = null, file = null;
  try { blob = await opts.makeImage(); } catch (e) { console.error(e); $('[data-img]').innerHTML = '<div class="bad">معرفناش نعمل الصورة على الجهاز ده. تقدر تبعت الرسالة نص بس.</div>'; }
  if (blob) {
    file = new File([blob], opts.fileName || 'qomash.png', { type: 'image/png' });
    const url = URL.createObjectURL(blob);
    $('[data-img]').innerHTML = `<img alt="${esc(opts.title)}" src="${url}">`;
  }
  const canShareFile = !!(file && navigator.canShare && navigator.canShare({ files: [file] }));
  $('[data-share]').hidden = !canShareFile; $('[data-share-hint]').hidden = !canShareFile;
  $('[data-share]').disabled = !canShareFile; $('[data-chat]').disabled = false; $('[data-dl]').disabled = !blob;
  $('[data-dl]').hidden = !blob;
  const text = () => $('[data-text]').value;
  const logged = (how) => { if (opts.log) logSend(opts.log[0], opts.log[1], { ...opts.log[2], phone: phone || null, how }); };
  $('[data-share]').onclick = async () => {
    try { await navigator.share({ files: [file], text: text() }); logged('share'); close(); }
    catch (e) { if (e?.name !== 'AbortError') toast('المشاركة مش شغالة هنا. استخدم "افتح الشات"', 'err'); }
  };
  $('[data-chat]').onclick = async () => {
    openUrl(waLink(phone, text()));
    if (blob) {
      download(blob, opts.fileName || 'qomash.png');
      const copied = await copyImage(blob);
      toast(copied ? 'الصورة اتنسخت — الصقها في الشات' : 'الصورة اتحفظت — ابعتها من زرار المرفقات في الشات');
    }
    logged('chat');
  };
  $('[data-dl]').onclick = () => { download(blob, opts.fileName || 'qomash.png'); toast('الصورة اتحفظت'); };
  return { close, el: wrapEl };
}
