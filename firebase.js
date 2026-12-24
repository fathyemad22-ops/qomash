// الاتصال بقاعدة البيانات — Supabase (Postgres) بدل Firebase.
// نفس الأسماء اللي البرنامج بيستعملها (col / ref / getDocs / runTransaction ...) عشان الشاشات ماتتغيرش،
// لكن اللي تحتها REST على دوال app_* في القاعدة. المزامنة الحيّة بالاستقصاء كل شوية (بدل onSnapshot).

const CFG_KEY = 'qomash.config';
const SESSION_KEY = 'qomash.session';
const CACHE_KEY = (office) => `qomash.cache.${office}`;
const PENDING_OFFICE_KEY = 'qomash.pendingOffice';

// إعداد المكتب — الـ publishable key آمن في المتصفح (الحماية في RLS ودوال القاعدة)
export const DEFAULT_CONFIG = {
  url: 'https://kttulcfipfubkvkpblqc.supabase.co',
  key: 'sb_publishable_vseccVpfyLfAz9ghO9XPmA_Qnrqmlud',
  officeId: '', // بيتحدد من السيرفر بعد الدخول (مكتب صاحب الحساب)
};

export function loadConfig() {
  try {
    const saved = JSON.parse(localStorage.getItem(CFG_KEY) || 'null');
    return saved && saved.url && saved.key ? saved : { ...DEFAULT_CONFIG };
  } catch { return { ...DEFAULT_CONFIG }; }
}
export function saveConfig(cfg, officeId) {
  localStorage.setItem(CFG_KEY, JSON.stringify({ url: cfg.url, key: cfg.key, officeId: officeId || cfg.officeId || '' }));
}
export function clearConfig() { localStorage.removeItem(CFG_KEY); }

// قبول نص فيه رابط المشروع والمفتاح (زي ما بيتلصق من إعدادات Supabase)
export function parseConfigText(text) {
  const t = String(text || '');
  const url = (t.match(/https:\/\/[\w-]+\.supabase\.co/) || [])[0];
  const key = (t.match(/sb_(?:publishable|anon)[A-Za-z0-9_\-]+/) || [])[0];
  if (!url || !key) throw new Error('الإعداد ناقص: محتاج رابط المشروع (https://xxx.supabase.co) والمفتاح (sb_publishable_…)');
  return { url, key };
}

export let cfg = loadConfig();
export let officeId = cfg.officeId || '';
export let db = { kind: 'supabase' };

// ---------- الجلسة ----------
let session = null; // { access_token, refresh_token, expires_at, user: {id, email} }
const listeners = new Set(); // onAuthStateChanged

export const auth = {
  get currentUser() {
    return session && session.user ? { uid: session.user.id, email: session.user.email || null } : null;
  },
};

function readSession() {
  try { session = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch { session = null; }
  if (session && !session.access_token) session = null;
}
function writeSession(s) {
  session = s;
  if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
  else localStorage.removeItem(SESSION_KEY);
}
function notifyAuth() {
  const u = auth.currentUser;
  listeners.forEach((cb) => { try { cb(u); } catch (e) { console.error(e); } });
}

// ---------- HTTP ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function token() {
  if (!session) throw new Error('مش مسجّل دخول');
  const exp = Number(session.expires_at || 0) * 1000;
  if (exp && Date.now() < exp - 60000) return session.access_token;
  const res = await fetch(`${cfg.url}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: { apikey: cfg.key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: session.refresh_token }),
  });
  if (!res.ok) { writeSession(null); notifyAuth(); throw new Error('الجلسة انتهت. سجّل دخول تاني'); }
  const data = await res.json();
  writeSession(toSession(data));
  return session.access_token;
}
function toSession(data) {
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: data.expires_at || Math.floor(Date.now() / 1000) + Number(data.expires_in || 3600),
    user: data.user ? { id: data.user.id, email: data.user.email } : (session?.user || null),
  };
}

async function authFetch(path, { method = 'GET', body, withAuth = false } = {}) {
  const headers = { apikey: cfg.key, 'Content-Type': 'application/json' };
  if (withAuth && session?.access_token) headers.Authorization = `Bearer ${session.access_token}`;
  const res = await fetch(`${cfg.url}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const err = new Error(data?.msg || data?.message || data?.error_description || `HTTP ${res.status}`);
    err.code = data?.error_code || data?.error || `http-${res.status}`;
    throw err;
  }
  return data;
}

// نداء دالة في القاعدة (RPC)
async function rpc(fn, args) {
  const t = await token();
  const res = await fetch(`${cfg.url}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: cfg.key, Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args || {}),
  });
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(friendly(text));
    err.code = res.status === 401 ? 'unauthenticated' : (res.status === 403 ? 'permission-denied' : 'server');
    throw err;
  }
  return text ? JSON.parse(text) : null;
}
function friendly(text) {
  const t = String(text || '');
  if (t.includes('not_member')) return 'الحساب ده مش متضاف للمكتب. اطلب من مدير المكتب يضيفك من شاشة "المستخدمين"';
  if (t.includes('account_disabled')) return 'الحساب ده موقوف. كلّم مدير المكتب';
  if (t.includes('not_authenticated') || t.includes('JWT')) return 'الجلسة انتهت. سجّل دخول تاني';
  if (/failed to fetch|network/i.test(t)) return 'مفيش اتصال بالإنترنت. العملية دي محتاجة نت؛ جرّب لما يرجع';
  return `حصل خطأ في قاعدة البيانات: ${t.slice(0, 200)}`;
}

// ---------- التهيئة ----------
let booted = false;
export function initFirebase() {
  cfg = loadConfig();
  officeId = cfg.officeId || 'main';
  readSession();
  if (!booted) { booted = true; loadCache(); }
  return true;
}

export function onAuthStateChanged(_auth, cb) {
  listeners.add(cb);
  (async () => {
    readSession();
    if (!session) { cb(null); return; }
    try {
      const me = await authFetch('/auth/v1/user', { method: 'GET', withAuth: true }).catch(async () => {
        // التوكن ممكن يكون منتهي: نجدد مرة
        await token();
        return authFetch('/auth/v1/user', { method: 'GET', withAuth: true });
      });
      session.user = { id: me.id, email: me.email };
      writeSession(session);
      await ensureMembership();
      startPolling();
      cb(auth.currentUser);
    } catch (e) {
      console.warn('auth restore', e);
      writeSession(null);
      cb(null);
    }
  })();
  return () => listeners.delete(cb);
}

// المكتب اللي الحساب عضو فيه — بيتحدد من السيرفر، مش من إعداد محفوظ على الجهاز
function switchOffice(id) {
  if (!id || id === officeId) return;
  officeId = id;
  cache.clear(); warm.clear();
  const c = loadConfig();
  saveConfig({ url: c.url, key: c.key }, id);
  loadCache();
}

export async function resolveOffice() {
  const who = await rpc('app_whoami', {});
  if (!who || !who.member || !who.office) {
    // الحساب مش تابع لأي مكتب: نمسح كود المكتب المحفوظ عشان البرنامج يعرض شاشة إنشاء مكتب
    if (officeId) {
      officeId = '';
      cache.clear(); warm.clear();
      const c = loadConfig();
      saveConfig({ url: c.url, key: c.key }, '');
    }
    return null;
  }
  switchOffice(who.office);
  return who;
}

// تسجيل تاجر جديد: حساب على Supabase + مكتب جديد على السيرفر
export async function createOffice(name) {
  const r = await rpc('app_signup_office', { p_name: name || null });
  if (!r?.office_id) throw Object.assign(new Error('مقدرناش نعمل المكتب'), { code: 'signup/failed' });
  switchOffice(r.office_id);
  return r;
}

async function ensureMembership() {
  try {
    const who = await resolveOffice();
    if (!who) console.warn('membership: الحساب مش عضو في أي مكتب');
    return who;
  } catch (e) {
    console.warn('membership', e);
    return null;
  }
}

export async function signInWithEmailAndPassword(_auth, email, password) {
  const data = await authFetch('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } });
  writeSession(toSession(data));
  await ensureMembership();
  startPolling();
  notifyAuth();
  return { user: auth.currentUser };
}

export async function signOut(_auth) {
  try { await authFetch('/auth/v1/logout', { method: 'POST' }); } catch { /* مش مشكلة */ }
  writeSession(null);
  stopPolling();
  clearCache();
  officeId = '';
  { const c = loadConfig(); saveConfig({ url: c.url, key: c.key }, ''); }
  notifyAuth();
}

// تسجيل حساب جديد بنفسه (تاجر جديد) + إنشاء مكتبه
export async function signUpWithEmailAndPassword(_auth, email, password, officeName) {
  const data = await authFetch('/auth/v1/signup', { method: 'POST', body: { email, password } });
  if (!data?.access_token) {
    // تأكيد الإيميل مطلوب: الحساب اتعمل، والمكتب هيتعمل أول ما يدخل بعد التأكيد
    if (officeName) { try { localStorage.setItem(PENDING_OFFICE_KEY, officeName); } catch { /* متصفح بيمنع التخزين */ } }
    const err = new Error('اتعمل حسابك. افتح إيميلك وأكّده، وبعدين ادخل');
    err.code = 'signup/confirm_email';
    throw err;
  }
  writeSession(toSession(data));
  const r = await createOffice(officeName);
  startPolling();
  notifyAuth();
  return { user: auth.currentUser, officeId: r.office_id };
}

// استعادة كلمة السر: نبعت رابط على الإيميل (خدمة سوبابيز المدمجة)
export async function sendPasswordReset(email) {
  await authFetch('/auth/v1/recover', { method: 'POST', body: { email } });
}

// روابط سوبابيز بترجع على البرنامج بـ access_token في الـhash (تأكيد إيميل أو استعادة كلمة سر)
// بترجع 'recovery' لو استعادة، 'session' لو تأكيد إيميل/دخول، أو null
export async function acceptAuthHash() {
  const raw = String(location.hash || '');
  if (!/access_token=/.test(raw)) return null;
  const p = new URLSearchParams(raw.replace(/^#/, ''));
  const at = p.get('access_token');
  if (!at) return null;
  const type = p.get('type') || '';
  writeSession({
    access_token: at,
    refresh_token: p.get('refresh_token'),
    expires_at: Number(p.get('expires_at')) || Math.floor(Date.now() / 1000) + Number(p.get('expires_in') || 3600),
    user: null,
  });
  try {
    const u = await authFetch('/auth/v1/user', { method: 'GET', withAuth: true });
    session.user = { id: u.id, email: u.email };
    writeSession(session);
  } catch { /* التوكن لسه صالح لكلمة السر */ }
  return type === 'recovery' ? 'recovery' : 'session';
}

export async function setNewPassword(password) {
  if (!session?.access_token) throw Object.assign(new Error('الرابط انتهى. اطلب رابط جديد'), { code: 'auth/session' });
  const res = await fetch(`${cfg.url}/auth/v1/user`, {
    method: 'PUT',
    headers: { apikey: cfg.key, Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  if (!res.ok) {
    const d = await res.json().catch(() => ({}));
    const err = new Error(d.msg || d.message || 'مقدرناش نغيّر كلمة السر');
    err.code = d.error_code || d.error || `http-${res.status}`;
    throw err;
  }
  writeSession(null);
  return true;
}

export const pendingOfficeName = () => { try { return localStorage.getItem(PENDING_OFFICE_KEY) || ''; } catch { return ''; } };
export const clearPendingOfficeName = () => { try { localStorage.removeItem(PENDING_OFFICE_KEY); } catch { /* ignore */ } };

// إنشاء حساب موظف من غير ما المدير يخرج من حسابه
export async function createAuthAccount(email, password) {
  const data = await authFetch('/auth/v1/signup', { method: 'POST', body: { email, password } });
  if (!data?.user?.id && !data?.id) throw Object.assign(new Error('معرفناش نعمل الحساب'), { code: 'auth/failed' });
  return data.user?.id || data.id;
}

// ---------- الكاش المحلي ----------
const cache = new Map();      // coll → Map(id → {data, rev})
const warm = new Set();       // مجموعات اتقرت كاملة
let saveTimer = null;
function loadCache() {
  try {
    const raw = JSON.parse(localStorage.getItem(CACHE_KEY(officeId)) || 'null');
    if (!raw) return;
    for (const [coll, rows] of Object.entries(raw)) {
      cache.set(coll, new Map(rows));
      warm.add(coll);
    }
  } catch { /* كاش قديم تالف: نبدأ من الأول */ }
}
function persistCache() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      const out = {};
      for (const [coll, m] of cache) out[coll] = [...m.entries()];
      localStorage.setItem(CACHE_KEY(officeId), JSON.stringify(out));
    } catch { /* المساحة مليانة: الكاش في الذاكرة شغال */ }
  }, 800);
}
function clearCache() { cache.clear(); warm.clear(); try { localStorage.removeItem(CACHE_KEY(officeId)); } catch {} }
function collMap(coll) {
  if (!cache.has(coll)) cache.set(coll, new Map());
  return cache.get(coll);
}

// ---------- أدوات الاستعلام ----------
const newId = () => {
  const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  const r = crypto.getRandomValues(new Uint8Array(20));
  for (let i = 0; i < 20; i++) s += a[r[i] % a.length];
  return s;
};

export const col = (name) => ({ kind: 'query', coll: name, filters: [], order: null, limitN: null, after: null });
export const ref = (name, id) => { const docId = id || newId(); return { kind: 'ref', coll: name, id: docId, parent: { id: name, kind: 'col' }, path: `${name}/${docId}` }; };

const OPS = { '==': 'eq', '!=': 'ne', '>': 'gt', '>=': 'gte', '<': 'lt', '<=': 'lte', 'array-contains': 'contains', in: 'in' };
export const where = (field, op, value) => ({ kind: 'where', field, op: OPS[op] || 'eq', value });
export const orderBy = (field, dir = 'asc') => ({ kind: 'order', field, dir });
export const limit = (n) => ({ kind: 'limit', n });
export const startAfter = (docSnap) => ({ kind: 'after', doc: docSnap });

export function query(first, ...parts) {
  const q = { kind: 'query', coll: first.coll, filters: [...(first.filters || [])], order: first.order || null, limitN: first.limitN || null, after: first.after || null };
  for (const p of parts) {
    if (!p) continue;
    if (p.kind === 'where') q.filters.push({ field: p.field, op: p.op, value: p.value });
    else if (p.kind === 'order') q.order = { field: p.field, dir: p.dir };
    else if (p.kind === 'limit') q.limitN = p.n;
    else if (p.kind === 'after') q.after = p.doc;
  }
  return q;
}

// ---------- اللقطات ----------
class DocSnap {
  constructor(coll, id, data, exists) { this.coll = coll; this.id = id; this._data = data; this._exists = exists; this.ref = ref(coll, id); this.parent = this.ref.parent; }
  exists() { return !!this._exists; }
  data() { return this._data || undefined; }
  get(key) { return this._data ? this._data[key] : undefined; }
}
class QuerySnap {
  constructor(docs, fromCache = false, changes = []) { this.docs = docs; this._fromCache = fromCache; this._changes = changes; }
  get size() { return this.docs.length; }
  get empty() { return this.docs.length === 0; }
  get metadata() { return { fromCache: this._fromCache }; }
  docChanges() { return this._changes; }
  forEach(fn) { this.docs.forEach(fn); }
}

function cmp(a, b) {
  if (a === b) return 0;
  const na = typeof a === 'number' ? a : (a === undefined || a === null || a === '' ? null : (isNaN(Number(a)) ? a : Number(a)));
  const nb = typeof b === 'number' ? b : (b === undefined || b === null || b === '' ? null : (isNaN(Number(b)) ? b : Number(b)));
  if (na === null && nb === null) return 0;
  if (na === null) return -1;
  if (nb === null) return 1;
  if (typeof na === 'number' && typeof nb === 'number') return na - nb;
  return String(na) < String(nb) ? -1 : String(na) > String(nb) ? 1 : 0;
}
function match(doc, f) {
  const v = doc[f.field];
  switch (f.op) {
    case 'eq': return v === f.value || String(v ?? '') === String(f.value ?? '');
    case 'ne': return !(v === f.value || String(v ?? '') === String(f.value ?? ''));
    case 'gt': return cmp(v, f.value) > 0;
    case 'gte': return cmp(v, f.value) >= 0;
    case 'lt': return cmp(v, f.value) < 0;
    case 'lte': return cmp(v, f.value) <= 0;
    case 'contains': return Array.isArray(v) && v.some((x) => String(x) === String(f.value));
    case 'in': return Array.isArray(f.value) && f.value.some((x) => String(x) === String(v));
    default: return true;
  }
}
function evalQuery(q) {
  const m = cache.get(q.coll);
  if (!m) return [];
  let rows = [...m.entries()].map(([id, r]) => ({ id, data: r.data, rev: r.rev }));
  for (const f of q.filters) rows = rows.filter((r) => match(r.data, f));
  if (q.order) {
    const { field, dir } = q.order;
    rows.sort((a, b) => (dir === 'desc' ? -1 : 1) * cmp(a.data[field], b.data[field]) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  } else {
    rows.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }
  if (q.after) {
    const i = rows.findIndex((r) => r.id === (q.after.id || q.after));
    if (i >= 0) rows = rows.slice(i + 1);
  }
  if (q.limitN) rows = rows.slice(0, q.limitN);
  return rows;
}

// ---------- القراءة ----------
function toSnap(rows, fromCache, changes = []) {
  return new QuerySnap(rows.map((r) => new DocSnap(r.coll || '', r.id, r.data, true)), fromCache, changes);
}

async function serverQuery(q) {
  const rows = await rpc('app_query', {
    p_office: officeId,
    p_coll: q.coll,
    p_filters: q.filters.map((f) => ({ field: f.field, op: f.op, value: f.value, values: f.value })),
    p_order: q.order?.field || null,
    p_dir: q.order?.dir || 'asc',
    p_limit: q.limitN || null,
    p_after_value: q.after ? ((typeof q.after.data === 'function' ? q.after.data()?.[q.order?.field] : q.after) ?? null) : null,
  });
  return (rows || []).map((r) => ({ id: r.id, data: r.data, rev: r.rev }));
}

export async function getDocs(q) {
  try {
    const rows = await serverQuery(q);
    return toSnap(rows, false);
  } catch (e) {
    // أوفلاين: نقرا من الكاش المحلي لو موجود
    if (warm.has(q.coll) && /اتصال|fetch|network/i.test(e.message || '')) return toSnap(evalQuery(q), true);
    throw e;
  }
}
export const getDocsFromServer = getDocs;

export async function getDocsFromCache(q) {
  if (!warm.has(q.coll)) throw new Error('مفيش نسخة محلية للبيانات دي');
  return toSnap(evalQuery(q), true);
}

export async function getDoc(r) {
  const row = await rpc('app_doc_get', { p_office: officeId, p_coll: r.coll, p_id: r.id });
  return new DocSnap(r.coll, r.id, row?.data ?? null, !!row);
}
export const getDocFromServer = getDoc;

export async function getDocFromCache(r) {
  const m = cache.get(r.coll);
  if (!m) throw new Error('مفيش نسخة محلية للبيانات دي');
  const row = m.get(r.id);
  return new DocSnap(r.coll, r.id, row?.data ?? null, !!row);
}

// ---------- الكتابة ----------
function applyResult(res) {
  if (!res) return;
  for (const d of res.docs || []) collMap(d.coll).set(d.id, { data: d.data, rev: d.rev });
  for (const d of res.deleted || []) collMap(d.coll).delete(d.id);
  persistCache();
  const touched = new Set([...(res.docs || []).map((d) => d.coll), ...(res.deleted || []).map((d) => d.coll)]);
  for (const l of subs) if (touched.has(l.q.coll)) emit(l, new Set([...(res.docs || []).map((d) => d.id), ...(res.deleted || []).map((d) => d.id)]));
  pollSoon();
}

async function commit(writes, reads = []) {
  const res = await rpc('app_commit', { p_office: officeId, p_ops: { reads, writes } });
  if (res?.conflict) { const e = new Error('conflict'); e.code = 'conflict'; throw e; }
  applyResult(res);
  return res;
}

export async function setDoc(r, data, opts = {}) {
  await commit([{ coll: r.coll, id: r.id, data: clean(data), merge: !!opts.merge }]);
}
export async function updateDoc(r, data) {
  await commit([{ coll: r.coll, id: r.id, data: clean(data), merge: true }]);
}
export async function deleteDoc(r) {
  await commit([{ coll: r.coll, id: r.id, delete: true }]);
}
const clean = (o) => JSON.parse(JSON.stringify(o ?? null));

export function writeBatch() {
  const ops = [];
  return {
    set(r, data, opts = {}) { ops.push({ coll: r.coll, id: r.id, data: clean(data), merge: !!opts.merge }); return this; },
    update(r, data) { ops.push({ coll: r.coll, id: r.id, data: clean(data), merge: true }); return this; },
    delete(r) { ops.push({ coll: r.coll, id: r.id, delete: true }); return this; },
    async commit() { await commit(ops); },
  };
}

export async function runTransaction(_db, fn) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const reads = [];
    const writes = [];
    const tx = {
      async get(r) {
        const row = await rpc('app_doc_get', { p_office: officeId, p_coll: r.coll, p_id: r.id });
        reads.push({ coll: r.coll, id: r.id, rev: row ? row.rev : null });
        return new DocSnap(r.coll, r.id, row?.data ?? null, !!row);
      },
      set(r, data, opts = {}) { writes.push({ coll: r.coll, id: r.id, data: clean(data), merge: !!opts.merge }); },
      update(r, data) { writes.push({ coll: r.coll, id: r.id, data: clean(data), merge: true }); },
      delete(r) { writes.push({ coll: r.coll, id: r.id, delete: true }); },
    };
    const out = await fn(tx);
    try {
      await commit(writes, reads);
      return out;
    } catch (e) {
      if (e.code !== 'conflict') throw e;
      await sleep(40 + Math.random() * 160);
    }
  }
  const e = new Error('البيانات اتغيرت في نفس اللحظة كذا مرة. جرّب تاني');
  e.code = 'aborted';
  throw e;
}

// ---------- المزامنة الحيّة ----------
const subs = new Set();
let pollTimer = null;
let lastSeq = 0;
let polling = false;

async function ensureWarm(coll) {
  if (warm.has(coll)) return;
  const rows = await serverQuery({ coll, filters: [], order: null, limitN: null, after: null });
  const m = collMap(coll);
  m.clear();
  for (const r of rows) m.set(r.id, { data: r.data, rev: r.rev });
  warm.add(coll);
  persistCache();
}

async function poll() {
  if (polling || !session) return;
  polling = true;
  try {
    if (!lastSeq) lastSeq = Number(await rpc('app_seq', { p_office: officeId })) || 0;
    const seq = Number(await rpc('app_seq', { p_office: officeId })) || 0;
    if (seq > lastSeq) {
      const rows = await rpc('app_changes', { p_office: officeId, p_since: lastSeq });
      const touched = new Map();
      for (const row of rows || []) {
        const m = collMap(row.coll);
        if (row.kind === 'del') m.delete(row.id);
        else m.set(row.id, { data: row.data, rev: row.rev });
        if (!touched.has(row.coll)) touched.set(row.coll, new Set());
        touched.get(row.coll).add(row.id);
      }
      lastSeq = seq;
      persistCache();
      for (const l of subs) if (touched.has(l.q.coll)) emit(l, touched.get(l.q.coll));
    }
  } catch (e) {
    console.warn('sync', e);
  } finally {
    polling = false;
  }
}
function pollSoon() { setTimeout(poll, 60); }
function startPolling() {
  if (pollTimer) return;
  pollTimer = setInterval(poll, 3000);
  setTimeout(poll, 200);
}
function stopPolling() { clearInterval(pollTimer); pollTimer = null; lastSeq = 0; }

function emit(l, changedIds) {
  let rows;
  try { rows = evalQuery(l.q); } catch { rows = []; }
  const prev = l.prev || new Map();
  const next = new Map(rows.map((r) => [r.id, r.data]));
  const changes = [];
  if (l.prev) {
    for (const r of rows) {
      const before = prev.get(r.id);
      if (before === undefined) changes.push({ type: 'added', doc: new DocSnap(l.q.coll, r.id, r.data, true) });
      else if (changedIds && changedIds.has(r.id) && JSON.stringify(before) !== JSON.stringify(r.data)) changes.push({ type: 'modified', doc: new DocSnap(l.q.coll, r.id, r.data, true) });
    }
    for (const id of prev.keys()) if (!next.has(id)) changes.push({ type: 'removed', doc: new DocSnap(l.q.coll, id, null, false) });
  } else {
    for (const r of rows) changes.push({ type: 'added', doc: new DocSnap(l.q.coll, r.id, r.data, true) });
  }
  l.prev = next;
  try { l.cb(new QuerySnap(rows.map((r) => new DocSnap(l.q.coll, r.id, r.data, true)), false, changes)); } catch (e) { console.error(e); }
}

export function onSnapshot(q, cb, errCb) {
  const l = { q, cb, prev: null };
  subs.add(l);
  (async () => {
    try {
      await ensureWarm(q.coll);
      if (!lastSeq) lastSeq = Number(await rpc('app_seq', { p_office: officeId })) || 0;
      startPolling();
      emit(l);
    } catch (e) { if (errCb) errCb(e); else console.warn('snapshot', e); }
  })();
  return () => { subs.delete(l); };
}
