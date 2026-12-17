// النسخة الاحتياطية: تنزيل، فحص، حفظ محلي (IndexedDB)، واسترجاع
import { db, col, ref, auth, getDocs, writeBatch } from '../firebase.js';
import { requireOnline, BACKUP_COLLECTIONS, backupAll } from './db.js';
import { AppError } from './ui.js';

// علامة داخلية في ملف النسخة الاحتياطية (من أيام اسم «دفتر القماش») — متتغيرش عشان النسخ القديمة تفضل تترجع
export const APP_NAME = 'دفتر القماش';
// مش بنسترجعها: المستخدمين والصلاحيات (عشان محدش يقفل على نفسه)، ومالك المكتب
const SKIP_COLLECTIONS = ['users'];
const SKIP_DOCS = { meta: ['owner'] };
// سجل التغييرات بنضيف عليه بس، مش بنمسح منه (عشان التاريخ يفضل كامل)
const KEEP_EXTRAS = ['auditLog'];
const CHUNK = 400;

export const countOf = (data) => Object.values(data.collections).reduce((a, x) => a + x.length, 0);

export function downloadBackup(data, label) {
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `${label} ${data.exportedAt.slice(0, 16).replace(':', '-')}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return countOf(data);
}

// فحص الملف قبل أي حاجة
export function checkBackup(obj, currentOfficeId) {
  const errors = [], warnings = [];
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { errors: ['الملف مش نسخة احتياطية (مش JSON بالشكل المطلوب)'], warnings };
  if (obj.app !== APP_NAME) errors.push('الملف ده مش نسخة احتياطية من Tex control');
  if (obj.format !== 1) errors.push(`إصدار النسخة (${esc0(obj.format)}) مش مدعوم`);
  if (!obj.collections || typeof obj.collections !== 'object') errors.push('الملف ناقص بيانات (collections)');
  if (errors.length) return { errors, warnings };
  // نسخ من قبل نظام التوبات مفيهاش "tops": بتتسترجع عادي، والتوبات بتترقّم من الرصيد تلقائي
  if (obj.collections.tops === undefined && Array.isArray(obj.collections.stock)) { obj.collections.tops = []; warnings.push('النسخة دي من قبل نظام أرقام التوبات: بعد الاسترجاع الرصيد هيتقسم توبات بأرقام تلقائية'); }
  // نسخ من قبل الواتساب مفيهاش سجل التذكيرات
  if (obj.collections.reminders === undefined) obj.collections.reminders = [];
  for (const n of ['accounts', 'transfers', 'closings', 'quickPeople', 'quickEntries', 'adjustments']) if (obj.collections[n] === undefined) obj.collections[n] = [];
  for (const name of BACKUP_COLLECTIONS) {
    const arr = obj.collections[name];
    if (!Array.isArray(arr)) { errors.push(`الملف ناقص مجموعة "${name}"`); continue; }
    const seen = new Set();
    arr.forEach((d, i) => {
      if (!d || typeof d !== 'object' || typeof d.id !== 'string' || !d.id || d.id.includes('/')) errors.push(`${name}: السجل رقم ${i + 1} من غير رقم تعريف (id) سليم`);
      else if (seen.has(d.id)) errors.push(`${name}: الرقم ${d.id} متكرر`);
      else seen.add(d.id);
    });
  }
  for (const name of Object.keys(obj.collections)) if (!BACKUP_COLLECTIONS.includes(name)) warnings.push(`مجموعة "${name}" مش معروفة وهتتجاهل`);
  if (obj.officeId && currentOfficeId && obj.officeId !== currentOfficeId) warnings.push(`النسخة دي من مكتب تاني (${obj.officeId}) — المكتب الحالي ${currentOfficeId}`);
  if (errors.length > 20) errors.splice(20, errors.length - 20, `و${errors.length - 20} أخطاء كمان`);
  return { errors, warnings };
}
const esc0 = (v) => String(v ?? 'مش موجود');

export async function currentCounts() {
  requireOnline();
  const out = {};
  for (const name of BACKUP_COLLECTIONS) out[name] = (await getDocs(col(name))).size;
  return out;
}

// ---------- نسخة "قبل الاسترجاع" محفوظة على الجهاز ----------
const IDB = 'qomash-backups';
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(IDB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('copies');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idbDo(mode, fn) {
  const d = await idb();
  return new Promise((res, rej) => {
    const tx = d.transaction('copies', mode);
    const req = fn(tx.objectStore('copies'));
    tx.oncomplete = () => { d.close(); res(req?.result); };
    tx.onerror = tx.onabort = () => { d.close(); rej(tx.error || new Error('IndexedDB')); };
  });
}
const keyFor = (officeId) => `preRestore:${officeId}`;
export const savePreRestore = (data) => idbDo('readwrite', (s) => s.put(data, keyFor(data.officeId)));
export const loadPreRestore = (officeId) => idbDo('readonly', (s) => s.get(keyFor(officeId)));

// نسخة من الوضع الحالي قبل أي عملية كبيرة: بتتحفظ على الجهاز (لو فشل الحفظ منكملش) وبتتنزل
async function takePreCopy(officeId, note) {
  const pre = await backupAll(officeId);
  pre.note = note;
  try { await savePreRestore(pre); } catch { throw new AppError('معرفناش نحفظ نسخة من الوضع الحالي على الجهاز، فوقفنا العملية ومتغيرش أي حاجة'); }
  downloadBackup(pre, note);
  return pre;
}
// الكتابة على دفعات (Firestore بيقبل لحد 500 عملية في المرة)
async function commitOps(ops, onProgress, what) {
  let done = 0;
  for (let i = 0; i < ops.length; i += CHUNK) {
    const b = writeBatch(db);
    for (const [kind, name, id, fields] of ops.slice(i, i + CHUNK)) {
      const r = ref(name, id);
      if (kind === 'set') b.set(r, fields); else b.delete(r);
    }
    try { await b.commit(); } catch (e) {
      throw new AppError(`العملية وقفت في النص (اتعمل ${done} من ${ops.length}). البيانات دلوقتي ناقصة: من "استرجاع نسخة احتياطية" اضغط "رجّع النسخة دي"، أو استرجع الملف اللي اتنزل. (${e.code || e.message})`);
    }
    done += Math.min(CHUNK, ops.length - i);
    onProgress(`${what}… ${done} من ${ops.length}`, done / ops.length);
  }
}
function auditEntry(action, entityId, before, after) {
  const b = writeBatch(db);
  b.set(ref('auditLog'), { userId: auth.currentUser?.uid || null, userEmail: auth.currentUser?.email || null, action, entity: 'office', entityId, before, after, at: new Date().toISOString() });
  return b.commit();
}

// ---------- مسح كل بيانات المكتب ----------
// بيتمسح: الأصناف والعملاء والموردين والفواتير والمخزون والدفعات والخزنة والمصاريف والمرتجعات،
// ومعاهم عدّادات أرقام الفواتير وعلامة البيانات التجريبية (عشان البداية تبقى من الأول)
// مش بيتمسح: المستخدمين، الإعدادات، سجل التغييرات، المخازن، و"عميل نقدي"
export const WIPE_COLLECTIONS = ['items', 'itemCodes', 'stock', 'stockMoves', 'tops', 'customers', 'suppliers', 'salesInvoices', 'purchaseInvoices', 'payments', 'cashMoves', 'expenses', 'returns', 'reminders', 'accounts', 'transfers', 'closings', 'quickPeople', 'quickEntries', 'adjustments'];
const WIPE_KEEP = { customers: ['cash'] };
const WIPE_META = ['counters', 'demo'];
export async function wipeOffice(officeId, onProgress = () => {}) {
  requireOnline();
  onProgress('بناخد نسخة احتياطية من الوضع الحالي…', 0);
  const pre = await takePreCopy(officeId, 'قبل المسح');
  const ops = [];
  for (const name of WIPE_COLLECTIONS) {
    const keep = WIPE_KEEP[name] || [];
    for (const d of pre.collections[name]) if (!keep.includes(d.id)) ops.push(['del', name, d.id]);
  }
  for (const d of pre.collections.meta) if (WIPE_META.includes(d.id)) ops.push(['del', 'meta', d.id]);
  await commitOps(ops, onProgress, 'بنمسح');
  await auditEntry('wipe', 'all', Object.fromEntries(WIPE_COLLECTIONS.map((n) => [n, pre.collections[n].length])), { deleted: ops.length });
  return { deleted: ops.length };
}

// ---------- الاسترجاع ----------
// 1) نسخة من الوضع الحالي (تنزيل + حفظ على الجهاز) — لو فشلت منكملش
// 2) كتابة النسخة على دفعات، ومسح اللي مش موجود فيها
// 3) تسجيل العملية في سجل التغييرات
export async function restoreBackup(data, officeId, onProgress = () => {}) {
  requireOnline();
  const { errors } = checkBackup(data, officeId);
  if (errors.length) throw new AppError(errors[0]);
  onProgress('بناخد نسخة من الوضع الحالي…', 0);
  const pre = await takePreCopy(officeId, 'قبل الاسترجاع');
  const ops = [];
  for (const name of BACKUP_COLLECTIONS) {
    if (SKIP_COLLECTIONS.includes(name)) continue;
    const skip = SKIP_DOCS[name] || [];
    const wanted = new Map(data.collections[name].filter((d) => !skip.includes(d.id)).map((d) => [d.id, d]));
    for (const [id, d] of wanted) {
      const { id: _id, ...fields } = d;
      ops.push(['set', name, id, fields]);
    }
    if (KEEP_EXTRAS.includes(name)) continue;
    for (const d of pre.collections[name]) if (!wanted.has(d.id) && !skip.includes(d.id)) ops.push(['del', name, d.id]);
  }
  await commitOps(ops, onProgress, 'بنسترجع');
  const sets = ops.filter((o) => o[0] === 'set').length, deletes = ops.length - sets;
  await auditEntry('restore', data.exportedAt || '', { records: countOf(pre) }, { records: countOf(data), exportedAt: data.exportedAt || null, exportedBy: data.exportedBy || null, sets, deletes });
  return { sets, deletes };
}
