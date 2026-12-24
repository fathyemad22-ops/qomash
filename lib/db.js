// كل العمليات اللي بتلمس المخزون أو الحسابات — كلها في transaction واحدة وأونلاين بس.
import { db, col, ref, auth, getDoc, getDocs, setDoc, query, where, orderBy, limit, runTransaction, writeBatch, onSnapshot, getDocsFromCache, getDocFromCache, getDocsFromServer, getDocFromServer, startAfter, createAuthAccount } from '../firebase.js';
import { me, can as canPerm, cleanPerms } from './perms.js';
import { r2, calcLine, calcInvoice, validateQtyInput, formatQty, fmtNum, toMeters, isMax2Decimals } from './units.js';
import { AppError, today } from './ui.js';
import { buildEntries, balanceOf } from './ledger.js';
import { topId, planTake, incomingEntries, duplicateNo, checkTopNo } from './tops.js';
import { policyOf, installmentStatus, policyViolations, creditSetting } from './credit.js';
import { effectOf, cashOf, hasDeal, quickTypeName } from './quick.js';
import { parseColors, nextCodes, designItems, designKey, itemDesignKey } from './designs.js';
import { accountsList, accountOf, accountBalances, closingRows, closingTotals, activeClosing, isType } from './accounts.js';

const nowIso = () => new Date().toISOString();
const uid = () => auth.currentUser?.uid || null;
// الصلاحيات التفصيلية (اللي المدير شالها من موظف) بتتمنع هنا كمان، مش بس بإخفاء الزرار
const need = (perm) => { if (!canPerm(perm)) throw new AppError('مفيش صلاحية للعملية دي. كلّم مدير المكتب'); };
const clean = (o) => JSON.parse(JSON.stringify(o ?? null));

// سقف خصم الموظف (نسبة %) — المدير بيظبطه من الإعدادات، والافتراضي 10%. السيرفر بيفرضه كمان.
let salesDiscountCap = 10;
export function setSalesDiscountCap(v) {
  const n = Number(v);
  salesDiscountCap = Number.isFinite(n) && n >= 0 ? Math.min(n, 100) : 10;
}
export const getSalesDiscountCap = () => salesDiscountCap;

export function requireOnline() {
  if (!navigator.onLine) {
    throw new AppError('مفيش اتصال بالإنترنت. العملية دي لازم تتسجل كاملة مرة واحدة، فمحتاجة نت. احفظ مسودة وجرّب لما النت يرجع');
  }
}

function audit(tx, action, entity, entityId, before, after) {
  tx.set(ref('auditLog'), { userId: uid(), userEmail: auth.currentUser?.email || null, action, entity, entityId, before: clean(before), after: clean(after), at: nowIso() });
}

// ---------- قراءات (من النسخة المحلية المتزامنة لما تكون جاهزة = فتح فوري) ----------
// مزامنة حيّة للمجموعات الأساسية: بتحدّث النسخة المحلية في الخلفية، فالشاشات بتقرا منها على طول
const SYNC = { items: 'items.view', warehouses: 'items.view', customers: 'customers.view', salesInvoices: 'sales.view', payments: 'sales.view', returns: 'sales.view', cashMoves: 'sales.view', adjustments: 'customers.view', accounts: 'sales.view', transfers: 'cash', closings: 'cash', quickPeople: 'quick', quickEntries: 'quick', stock: 'items.view', tops: 'items.view', stockMoves: 'items.view', meta: 'dashboard', suppliers: 'suppliers', purchaseInvoices: 'purchases', expenses: 'expenses', reminders: 'reminders' };
const synced = new Set();
let unsubs = [];
// الكتابة جوّه الترانزاكشن مش بتوصل لنسخة الجهاز غير لما المزامنة (الـ listener) تجيبها من السيرفر،
// وطول ما فيه listener شغال على المجموعة، getDocs نفسها ممكن ترجّع عرض الـ listener القديم بدل ما تسأل السيرفر.
// عشان كده: بعد كل ترانزاكشن بنسجل المستندات اللي اتكتبت (pending)، وأي قراية للمجموعة دي بتستنى لحد ما الـ listener يوصّلها.
// (كان قبل كده 4 ثواني ثابتة، ولو المزامنة اتأخرت الشاشة كانت بتعرض الرقم اللي قبل العملية)
const pending = new Map();   // name → Map(id → وقت الكتابة)
const recent = new Map();    // name → Map(id → آخر وقت الـ listener شاف فيه تغيير) — لو وصل قبل ما نسجل الكتابة
const waiters = new Map();   // name → [resolve]
const listening = new Set();
const PENDING_MAX_MS = 60000; // حد أمان: مستند مش هيظهر في الاستعلام المتزامن (زي توب اتباع) ميعطلش القراية للأبد
const SETTLE_MAX_MS = 8000;
function markPending(name, id, t0) {
  if (!listening.has(name)) return;
  if ((recent.get(name)?.get(id) || 0) >= t0) return; // الـ listener وصّلها بالفعل
  if (!pending.has(name)) pending.set(name, new Map());
  pending.get(name).set(id, Date.now());
}
function isPending(name) {
  const m = pending.get(name); if (!m) return false;
  const now = Date.now();
  for (const [id, t] of m) if (now - t > PENDING_MAX_MS) m.delete(id);
  return m.size > 0;
}
function wake(name) {
  if (isPending(name)) return;
  const w = waiters.get(name); waiters.delete(name);
  (w || []).forEach((f) => f());
}
// بتستنى لحد ما الـ listener يوصّل كل اللي اتكتب في المجموعة (بحد أقصى SETTLE_MAX_MS)
function settle(name) {
  if (!isPending(name)) return null;
  return new Promise((res) => {
    const t = setTimeout(res, SETTLE_MAX_MS);
    if (!waiters.has(name)) waiters.set(name, []);
    waiters.get(name).push(() => { clearTimeout(t); res(); });
  });
}
export function startSync() {
  unsubs.forEach((u) => u()); unsubs = []; synced.clear(); listening.clear(); pending.clear();
  for (const [name, perm] of Object.entries(SYNC)) {
    if (!canPerm(perm)) continue;
    // التوبات: المتاحة بس (المباعة بتكبر مع الوقت ومش محتاجينها على الجهاز)
    const q = name === 'tops' ? query(col('tops'), where('status', '==', 'available')) : col(name);
    listening.add(name);
    unsubs.push(onSnapshot(q, (s0) => {
      if (s0.metadata.fromCache) return;
      synced.add(name);
      const now = Date.now();
      if (!recent.has(name)) recent.set(name, new Map());
      const rc = recent.get(name), m = pending.get(name);
      for (const ch of s0.docChanges()) { rc.set(ch.doc.id, now); m?.delete(ch.doc.id); }
      for (const [id, t] of rc) if (now - t > PENDING_MAX_MS) rc.delete(id);
      wake(name);
    }, (e) => { console.warn('sync', name, e.code); synced.delete(name); listening.delete(name); pending.delete(name); wake(name); }));
  }
}
const fresh = (name) => synced.has(name) && !isPending(name);
// server: true = من السيرفر مباشرة (getDocsFromServer) من غير استنى المزامنة — بيتستخدم جوّه الترانزاكشن
async function readQuery(name, q, server = false) {
  if (server) return getDocsFromServer(q);
  await settle(name);
  if (fresh(name)) { try { return await getDocsFromCache(q); } catch { /* نكمل من السيرفر */ } }
  return getDocs(q);
}
async function runTx(fn) {
  let written = [];
  const t0 = Date.now();
  const res = await runTransaction(db, (tx) => {
    written = []; // الترانزاكشن ممكن تتعاد: نسجل كتابات آخر محاولة بس
    const rec = (r) => written.push([r.parent.id, r.id]);
    const wrapped = Object.create(tx);
    wrapped.set = (r, ...a) => { rec(r); tx.set(r, ...a); return wrapped; };
    wrapped.update = (r, ...a) => { rec(r); tx.update(r, ...a); return wrapped; };
    wrapped.delete = (r) => { rec(r); tx.delete(r); return wrapped; };
    wrapped.get = (r) => tx.get(r);
    return fn(wrapped);
  });
  for (const [name, id] of written) markPending(name, id, t0);
  return res;
}
export async function listAll(name) {
  const s = await readQuery(name, col(name));
  return s.docs.map((d) => ({ id: d.id, ...d.data() }));
}
export async function getOne(name, id, server = false) {
  if (server) { const s0 = await getDocFromServer(ref(name, id)); return s0.exists() ? { id: s0.id, ...s0.data() } : null; }
  await settle(name);
  let s = null;
  if (fresh(name)) { try { s = await getDocFromCache(ref(name, id)); } catch { s = null; } }
  if (!s || !s.exists()) s = await getDoc(ref(name, id));
  return s.exists() ? { id: s.id, ...s.data() } : null;
}
export async function recentMoves(n = 50) {
  const s = await readQuery('stockMoves', query(col('stockMoves'), orderBy('at', 'desc'), limit(n)));
  return s.docs.map((d) => ({ id: d.id, ...d.data() }));
}
export async function movesForItem(itemId) {
  const s = await readQuery('stockMoves', query(col('stockMoves'), where('itemId', '==', itemId)));
  return s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => b.at.localeCompare(a.at));
}
export async function stockForItem(itemId) {
  const s = await readQuery('stock', query(col('stock'), where('itemId', '==', itemId)));
  return s.docs.map((d) => d.data());
}

// ---------- حساب العميل/المورد (بيتحسب من الحركات، مفيش رصيد بيتكتب بإيد) ----------
const PARTY = {
  customer: { coll: 'customers', inv: 'salesInvoices', key: 'customerId', invDesc: 'فاتورة بيع' },
  supplier: { coll: 'suppliers', inv: 'purchaseInvoices', key: 'supplierId', invDesc: 'فاتورة شراء' },
};
// server: true = يقرا من السيرفر مباشرة (مش من نسخة الجهاز) — بيتستخدم جوّه الترانزاكشن
export async function partyData(type, id, server = false) {
  const P = PARTY[type];
  const [party, inv, pay, ret, adj] = await Promise.all([
    getOne(P.coll, id, server),
    readQuery(P.inv, query(col(P.inv), where(P.key, '==', id)), server),
    readQuery('payments', query(col('payments'), where('partyId', '==', id)), server),
    readQuery('returns', query(col('returns'), where('partyId', '==', id)), server),
    readQuery('adjustments', query(col('adjustments'), where('partyId', '==', id)), server),
  ]);
  const invoices = inv.docs.map((d) => ({ id: d.id, ...d.data() }));
  const payments = pay.docs.map((d) => ({ id: d.id, ...d.data() })).filter((p) => p.partyType === type);
  const returns = ret.docs.map((d) => ({ id: d.id, ...d.data() })).filter((r) => r.partyType === type);
  const adjustments = adj.docs.map((d) => ({ id: d.id, ...d.data() })).filter((a) => a.partyType === type);
  return { party, customer: party, invoices, payments, returns, adjustments, entries: buildEntries(party || {}, invoices, payments, returns, { invDesc: P.invDesc, adjustments }) };
}
export const customerData = (id) => partyData('customer', id);
export async function customerBalance(customerId) {
  return balanceOf((await customerData(customerId)).entries);
}
// كل العملاء/الموردين مرة واحدة (للقايمة وتقرير أعمار الديون)
export async function allPartiesData(type) {
  const P = PARTY[type];
  const [parties, inv, pay, ret, adj] = await Promise.all([listAll(P.coll), listAll(P.inv), listAll('payments'), listAll('returns'), listAll('adjustments')]);
  const by = new Map(parties.map((x) => [x.id, { party: x, customer: x, invoices: [], payments: [], returns: [], adjustments: [] }]));
  adj.forEach((x) => { if (x.partyType === type) by.get(x.partyId)?.adjustments.push(x); });
  inv.forEach((x) => by.get(x[P.key])?.invoices.push(x));
  pay.forEach((x) => { if (x.partyType === type) by.get(x.partyId)?.payments.push(x); });
  ret.forEach((x) => { if (x.partyType === type) by.get(x.partyId)?.returns.push(x); });
  for (const v of by.values()) v.entries = buildEntries(v.party, v.invoices, v.payments, v.returns, { invDesc: P.invDesc, adjustments: v.adjustments });
  return [...by.values()];
}
export const allCustomersData = () => allPartiesData('customer');

// ---------- محرّك المخزون داخل transaction ----------
class StockCtx {
  constructor(tx) { this.tx = tx; this.items = new Map(); this.stocks = new Map(); this.tops = new Map(); this.moves = []; this.at = nowIso(); this.topCounter = null; this.counterDirty = false; }
  async item(id) {
    if (!this.items.has(id)) {
      const s = await this.tx.get(ref('items', id));
      if (!s.exists()) throw new AppError('صنف مش موجود — يمكن اتمسح أو الكود اتغير');
      this.items.set(id, { id, ...s.data(), _before: s.data() });
    }
    return this.items.get(id);
  }
  async stock(itemId, wh, { legacy = false } = {}) {
    const key = `${itemId}__${wh}`;
    if (!this.stocks.has(key)) {
      const s = await this.tx.get(ref('stock', key));
      const d = s.exists() ? s.data() : null;
      const qty = d ? Number(d.qtyMeters) : 0;
      // رصيد من قبل نظام التوبات لازم يتجهز الأول (ensureTops) عشان مجموع التوبات = الرصيد
      if (!legacy && d && qty > 0.004 && !d.topsReady) throw new AppError('التوبات في المخزن ده لسه متجهزتش. افتح الشاشة تاني وجرّب');
      this.stocks.set(key, { key, itemId, warehouseId: wh, qtyMeters: qty, ready: !!d?.topsReady, dirty: false });
    }
    return this.stocks.get(key);
  }
  async top(itemId, no) {
    const key = topId(itemId, no);
    if (!this.tops.has(key)) {
      const s = await this.tx.get(ref('tops', key));
      const d = s.exists() ? s.data() : {};
      this.tops.set(key, { id: key, itemId, no: String(no), exists: s.exists(), warehouseId: d.warehouseId || null, length: Number(d.length || 0), initialLength: Number(d.initialLength || 0), status: d.status || 'none', pricePerMeter: d.pricePerMeter ?? null, createdAt: d.createdAt || null, src: d.src || null, dirty: false });
      if (s.exists() && d.status === 'available' && d.warehouseId) await this.stock(itemId, d.warehouseId);
    }
    return this.tops.get(key);
  }
  // عدّاد الترقيم التلقائي: أي رقم يدوي (أرقام بس) أكبر منه بيرفعه، فالتلقائي ميتكررش أبدًا
  async counters() {
    if (this.topCounter == null) { const s = await this.tx.get(ref('meta', 'counters')); this.topCounter = Number(s.exists() ? s.data().topNo || 0 : 0); }
  }
  noteNo(no) { if (/^\d+$/.test(no) && Number(no) > this.topCounter) { this.topCounter = Number(no); this.counterDirty = true; } }
  autoNo() { this.topCounter += 1; this.counterDirty = true; return String(this.topCounter); }
  // لازم item و stock يكونوا اتقروا قبلها
  apply(itemId, wh, delta, costPerMeter = null) {
    const it = this.items.get(itemId), st = this.stocks.get(`${itemId}__${wh}`);
    const oldTotal = Math.max(0, Number(it.stockMeters || 0));
    if (delta > 0 && costPerMeter != null && costPerMeter > 0) {
      const oldAvg = Number(it.avgCostPerMeter || 0);
      it.avgCostPerMeter = r2((oldTotal * oldAvg + delta * costPerMeter) / (oldTotal + delta));
    }
    st.qtyMeters = r2(st.qtyMeters + delta); st.dirty = true;
    it.stockMeters = r2(Number(it.stockMeters || 0) + delta);
    it.lastMoveAt = this.at; it.dirty = true;
  }
  _top(itemId, no) { const t = this.tops.get(topId(itemId, no)); if (!t) throw new Error(`top not read: ${itemId} ${no}`); return t; }
  _name(itemId) { return this.items.get(itemId)?.name || ''; }
  // أخد أمتار من توب (بيع / صرف / مرتجع لمورد). whole: لازم ياخد التوب كله بالظبط
  take(itemId, no, m, { wh = null, whole = false } = {}) {
    const t = this._top(itemId, no);
    const avail = t.exists && t.status === 'available' ? t.length : 0;
    if (avail < m - 1e-9 || (whole && avail > m + 0.004)) throw new AppError(`التوب رقم ${no} من "${this._name(itemId)}" اتغير (فيه ${fmtNum(avail)} متر دلوقتي). افتح الشاشة تاني واختاره من جديد`);
    if (wh && t.warehouseId !== wh) throw new AppError(`التوب رقم ${no} من "${this._name(itemId)}" مش في المخزن ده`);
    const from = t.warehouseId;
    t.length = r2(t.length - m);
    if (t.length < 0.005) { t.length = 0; t.status = 'sold'; }
    t.dirty = true;
    this.apply(itemId, from, -m);
    return from;
  }
  // رجوع أمتار لتوب بنفس رقمه (إلغاء بيع / مرتجع من عميل). لو التوب لسه فيه حاجة بيرجع لمخزنه، غير كده للمخزن المطلوب
  give(itemId, no, m, wh, src = null) {
    const t = this._top(itemId, no);
    let useWh = wh;
    if (t.exists && t.status === 'available' && t.length > 0.004) useWh = t.warehouseId;
    else {
      t.warehouseId = wh; t.status = 'available';
      if (!t.exists) { t.exists = true; t.initialLength = r2(m); t.createdAt = this.at; t.src = src; }
    }
    t.length = r2(t.length + m); t.dirty = true;
    this.apply(itemId, useWh, m);
    return useWh;
  }
  // توب جديد (شراء / إضافة). الرقم لو كان لتوب خلص قبل كده بيتعاد استخدامه
  create(itemId, no, length, wh, src, cost = null, applyStock = true) {
    const key = topId(itemId, no);
    let t = this.tops.get(key);
    if (!t) { t = { id: key, itemId, no: String(no), exists: false, length: 0, status: 'none' }; this.tops.set(key, t); }
    if (t.exists && t.status === 'available' && t.length > 0.004) throw new AppError(`رقم التوب ${no} موجود بالفعل في "${this._name(itemId)}" (${fmtNum(t.length)} م). اكتب رقم تاني أو سيبه فاضي يترقّم لوحده`);
    Object.assign(t, { exists: true, warehouseId: wh, length: r2(length), initialLength: r2(length), status: 'available', pricePerMeter: null, createdAt: this.at, src, dirty: true });
    if (applyStock) this.apply(itemId, wh, length, cost);
  }
  // إلغاء توب اتعمل من فاتورة شراء: لازم يكون زي ما دخل بالظبط
  cancelTop(itemId, no, length, wh, label) {
    const t = this._top(itemId, no);
    const ok = t.exists && t.status === 'available' && t.warehouseId === wh && Math.abs(t.length - length) < 0.005;
    if (!ok) throw new AppError(`${label}: التوب رقم ${no} من "${this._name(itemId)}" اتباع منه أو اتنقل (فيه ${fmtNum(t.status === 'available' ? t.length : 0)} م من ${fmtNum(length)}). ألغي البيع أو رجّع التوب الأول`);
    t.length = 0; t.status = 'cancelled'; t.dirty = true;
    this.apply(itemId, wh, -length);
  }
  moveTop(itemId, no, fromWh, toWh, length) {
    const t = this._top(itemId, no);
    if (!(t.exists && t.status === 'available' && t.warehouseId === fromWh && Math.abs(t.length - length) < 0.005)) throw new AppError(`التوب رقم ${no} اتغير. افتح الشاشة تاني`);
    this.apply(itemId, fromWh, -length); this.apply(itemId, toWh, length);
    t.warehouseId = toWh; t.dirty = true;
  }
  setLength(itemId, no, newLen) {
    const t = this._top(itemId, no);
    const diff = r2(newLen - t.length);
    this.apply(itemId, t.warehouseId, diff);
    t.length = r2(newLen);
    if (t.length < 0.005) { t.length = 0; t.status = 'lost'; }
    t.dirty = true;
    return diff;
  }
  move(m) { this.moves.push({ ...m, ...(m.tops ? { topKeys: m.tops.map((t) => topId(m.itemId, t.no)) } : {}), at: this.at, userId: uid() }); }
  flush() {
    for (const st of this.stocks.values()) if (st.dirty) this.tx.set(ref('stock', st.key), { itemId: st.itemId, warehouseId: st.warehouseId, qtyMeters: st.qtyMeters, topsReady: true });
    for (const it of this.items.values()) if (it.dirty) this.tx.update(ref('items', it.id), { stockMeters: it.stockMeters, lastMoveAt: it.lastMoveAt, avgCostPerMeter: it.avgCostPerMeter ?? 0 });
    for (const t of this.tops.values()) if (t.dirty) this.tx.set(ref('tops', t.id), { itemId: t.itemId, no: t.no, warehouseId: t.warehouseId, length: t.length, initialLength: t.initialLength, status: t.status, pricePerMeter: t.pricePerMeter ?? null, createdAt: t.createdAt, updatedAt: this.at, src: t.src || null });
    if (this.counterDirty) this.tx.set(ref('meta', 'counters'), { topNo: this.topCounter }, { merge: true });
    for (const m of this.moves) this.tx.set(ref('stockMoves'), m);
  }
}
const legacyLens = (l) => [...Array(Number(l.tops) || 0).fill(Number(l.topSize)), ...(Number(l.meters) > 0 ? [r2(l.meters)] : [])];
const groupByWh = (rows) => { const m = new Map(); for (const r of rows) { if (!m.has(r.wh)) m.set(r.wh, []); m.get(r.wh).push({ no: r.no, m: r.m }); } return m; };
const sumM = (tops) => r2(tops.reduce((a, t) => a + t.m, 0));

// ---------- التوبات ----------
export async function availTops(itemId) {
  const s = await readQuery('tops', query(col('tops'), where('itemId', '==', itemId), where('status', '==', 'available')));
  return s.docs.map((d) => ({ id: d.id, ...d.data() })).filter((t) => Number(t.length) > 0.004);
}
export async function listTopsAvailable() {
  const s = await readQuery('tops', query(col('tops'), where('status', '==', 'available')));
  return s.docs.map((d) => ({ id: d.id, ...d.data() })).filter((t) => Number(t.length) > 0.004);
}
export async function findTopsByNo(no) {
  const s = await getDocs(query(col('tops'), where('no', '==', String(no).trim())));
  return s.docs.map((d) => ({ id: d.id, ...d.data() }));
}
export async function topHistory(itemId, no) {
  const s = await getDocs(query(col('stockMoves'), where('topKeys', 'array-contains', topId(itemId, no))));
  return s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => b.at.localeCompare(a.at));
}
// رصيد من قبل نظام التوبات: بيتقسم توبات بالطول الافتراضي للصنف + توب للباقي، بأرقام تلقائية
export async function ensureTops(pairs) {
  const seen = new Set();
  for (const [itemId, wh] of pairs) {
    const key = `${itemId}__${wh}`;
    if (!itemId || !wh || seen.has(key)) continue;
    seen.add(key);
    const s0 = await getDoc(ref('stock', key));
    if (!s0.exists() || s0.data().topsReady || !(Number(s0.data().qtyMeters) > 0.004)) continue;
    await runTx(async (tx) => {
      const c = new StockCtx(tx);
      const it = await c.item(itemId);
      const st = await c.stock(itemId, wh, { legacy: true });
      await c.counters();
      if (st.ready || !(st.qtyMeters > 0.004)) return;
      const size = Number(it.topSize) || 50;
      let left = st.qtyMeters;
      const made = [];
      while (left >= size - 1e-9) { const no = c.autoNo(); c.create(itemId, no, size, wh, { refType: 'migration' }, null, false); made.push(no); left = r2(left - size); }
      if (left > 0.004) { const no = c.autoNo(); c.create(itemId, no, left, wh, { refType: 'migration' }, null, false); made.push(no); }
      st.dirty = true;
      c.flush();
      audit(tx, 'create', 'tops', itemId, null, { warehouseId: wh, count: made.length, from: made[0], to: made[made.length - 1], qtyMeters: st.qtyMeters, reason: 'ترقيم الرصيد القديم' });
    });
  }
}
export async function migrateAllTops() {
  const s = await getDocs(query(col('stock'), where('qtyMeters', '>', 0)));
  const pairs = s.docs.map((d) => d.data()).filter((d) => !d.topsReady).map((d) => [d.itemId, d.warehouseId]);
  if (pairs.length) await ensureTops(pairs);
}
// اختيار التوبات اللي هتطلع لكل بند (بره الـ transaction، وجوّاها بيتأكد إنها لسه زي ما هي)
// restore: توبات هترجع في نفس العملية (تعديل فاتورة) — بتتحسب متاحة
async function planOut(lines, wh, { restore = [], wholeOnly = false } = {}) {
  const avail = new Map(), used = new Map(), out = [];
  for (const l of lines) {
    if (!avail.has(l.itemId)) {
      const all = await availTops(l.itemId);
      const list = all.filter((t) => t.warehouseId === wh).map((t) => ({ no: String(t.no), length: Number(t.length), createdAt: t.createdAt || '' }));
      for (const r of restore.filter((x) => x.itemId === l.itemId)) {
        const cur = all.find((t) => String(t.no) === r.no);
        if (cur && cur.warehouseId !== wh) continue;
        const t = list.find((x) => x.no === r.no);
        if (t) t.length = r2(t.length + r.take); else list.push({ no: r.no, length: r2(r.take), createdAt: '' });
      }
      avail.set(l.itemId, list); used.set(l.itemId, new Map());
    }
    const nos = Array.isArray(l.topNos) ? l.topNos.map(String) : [];
    const r = planTake({ topSize: l.topSize, avail: avail.get(l.itemId), used: used.get(l.itemId), wholeNos: nos, wholeCount: nos.length ? 0 : Number(l.tops) || 0, meters: Number(l.meters) || 0, cutFrom: l.cutFrom || '', wholeOnly });
    if (r.error) throw new AppError(`"${l.itemName || ''}": ${r.error}`);
    // الأطوال اللي اتحسب عليها السعر لازم تكون هي هي
    if (nos.length && Array.isArray(l.topLens) && l.topLens.length === nos.length) {
      r.picks.filter((p) => p.whole).forEach((p, i) => {
        if (Math.abs(p.take - Number(l.topLens[i])) > 0.004) throw new AppError(`"${l.itemName}": طول التوب رقم ${p.no} بقى ${fmtNum(p.take)} متر مش ${fmtNum(l.topLens[i])}. افتح البند واختاره تاني`);
      });
    }
    out.push(r.picks);
  }
  return out;
}
// سعر خاص لتوب (للفضلة)
export async function setTopPrice(itemId, no, price) {
  requireOnline();
  const v = price === '' || price == null ? null : Number(price);
  if (v != null && (!Number.isFinite(v) || v < 0 || !isMax2Decimals(v))) throw new AppError('السعر لازم يكون رقم موجب بحد أقصى منزلتين');
  return runTx(async (tx) => {
    const r = ref('tops', topId(itemId, no));
    const s0 = await tx.get(r);
    if (!s0.exists() || s0.data().status !== 'available') throw new AppError('التوب ده مش متاح في المخزن');
    tx.update(r, { pricePerMeter: v, updatedAt: nowIso() });
    audit(tx, 'update', 'tops', topId(itemId, no), { pricePerMeter: s0.data().pricePerMeter ?? null }, { pricePerMeter: v });
  });
}

function shortageMsg(item, whName, available, needed) {
  return `الكمية أكبر من المتاح في ${whName} للصنف "${item.name}": المتاح ${formatQty(available, item.topSize)}، والمطلوب ${fmtNum(needed)} متر`;
}

// ---------- الأصناف ----------
export function validateItem(d) {
  if (!d.code) return 'اكتب كود الصنف';
  if (!d.name) return 'اكتب اسم الصنف';
  if (!Number.isInteger(d.topSize) || d.topSize <= 0) return 'طول التوب الافتراضي لازم يكون رقم صحيح أكبر من صفر (مثال 50)';
  if (!(d.pricePerMeter >= 0) || !Number.isFinite(d.pricePerMeter)) return 'سعر المتر لازم يكون رقم';
  if (!(d.pricePerTop >= 0) || !Number.isFinite(d.pricePerTop)) return 'سعر التوب لازم يكون رقم (أو سيبه صفر)';
  if (!(d.minStockMeters >= 0) || !Number.isFinite(d.minStockMeters)) return 'الحد الأدنى لازم يكون رقم';
  return null;
}

export async function saveItem(id, data) {
  requireOnline();
  const err = validateItem(data);
  if (err) throw new AppError(err);
  return runTx(async (tx) => {
    const itemRef = id ? ref('items', id) : ref('items');
    const codeKey = data.code.trim().toUpperCase().replace(/\//g, '-');
    const codeSnap = await tx.get(ref('itemCodes', codeKey));
    if (codeSnap.exists() && codeSnap.data().itemId !== itemRef.id) throw new AppError(`الكود "${data.code}" مستخدم لصنف تاني`);
    let before = null;
    if (id) {
      const s = await tx.get(itemRef);
      if (!s.exists()) throw new AppError('الصنف مش موجود');
      before = s.data();
      if (before.code.trim().toUpperCase().replace(/\//g, '-') !== codeKey) tx.delete(ref('itemCodes', before.code.trim().toUpperCase().replace(/\//g, '-')));
      tx.update(itemRef, data);
    } else {
      tx.set(itemRef, { ...data, stockMeters: 0, avgCostPerMeter: 0, lastMoveAt: null, defaultSupplierId: null, createdAt: nowIso() });
    }
    tx.set(ref('itemCodes', codeKey), { itemId: itemRef.id });
    audit(tx, id ? 'update' : 'create', 'items', itemRef.id, before, data);
    return itemRef.id;
  });
}

// ---------- الرسمة بألوانها (خامة ← رسمة ← لون) ----------
// بتعمل صنف لكل لون في عملية واحدة. لو الرسمة موجودة، الألوان بتتضاف عليها (واللون المتكرر بيترفض).
// d: { material, design, codePrefix, topSize, pricePerMeter, pricePerTop, minStockMeters, colors: [..] }
export async function addDesign(d) {
  requireOnline();
  const material = String(d.material || '').trim(), design = String(d.design || '').trim(), prefix = String(d.codePrefix || '').trim();
  if (!material) throw new AppError('اكتب الخامة');
  if (!design) throw new AppError('اكتب اسم الرسمة');
  if (!prefix) throw new AppError('اكتب كود الرسمة (الأكواد بتطلع منه: كود-01، كود-02 …)');
  const colors = parseColors(Array.isArray(d.colors) ? d.colors.join('\n') : d.colors);
  if (!colors.length) throw new AppError('اكتب لون واحد على الأقل');
  const all = await listAll('items');
  const existing = designItems(all, material, design);
  const have = new Set(existing.map((i) => String(i.color || '').trim()));
  const dup = colors.find((c) => have.has(c));
  if (dup) throw new AppError(`اللون "${dup}" موجود بالفعل في الرسمة دي`);
  // أول رقم مقترح من الأصناف اللي عندنا؛ التفرد الحقيقي بيتأكد جوّه الترانزاكشن من itemCodes
  const start = Number(nextCodes(prefix, 1, all.map((i) => i.code))[0].split('-').pop());
  const P0 = prefix.toUpperCase();
  const codeOf = (n) => `${P0}-${String(n).padStart(2, '0')}`;
  const base = { category: material, design, topSize: d.topSize, pricePerMeter: d.pricePerMeter, pricePerTop: d.pricePerTop || 0, minStockMeters: d.minStockMeters || 0, notes: '' };
  for (const color of colors) { const e = validateItem({ ...base, code: codeOf(start), name: `${design} ${color}`, color }); if (e) throw new AppError(`${color}: ${e}`); }
  return runTx(async (tx) => {
    // الأكواد بتتحدد هنا: كل كود بنقرا itemCodes بتاعه، ولو مستخدم (حتى لو اتضاف من جهاز تاني في نفس اللحظة) بننط للرقم اللي بعده.
    // ولو صنف تاني اتعمل بنفس الكود بعد ما قريناه، الترانزاكشن بتتعاد (قرينا نفس المستند) وبتختار من جديد.
    const docs = [], keys = [];
    let n = start;
    for (const color of colors) {
      for (;;) {
        const code = codeOf(n++), key = code.replace(/\//g, '-');
        const s0 = await tx.get(ref('itemCodes', key));
        if (!s0.exists()) { docs.push({ ...base, code, name: `${design} ${color}`, color }); keys.push(key); break; }
      }
    }
    const codes = docs.map((x) => x.code);
    const ids = [];
    for (const [k, x] of docs.entries()) {
      const r = ref('items');
      tx.set(r, { ...x, stockMeters: 0, avgCostPerMeter: 0, lastMoveAt: null, defaultSupplierId: null, createdAt: nowIso() });
      tx.set(ref('itemCodes', keys[k]), { itemId: r.id });
      audit(tx, 'create', 'items', r.id, null, x);
      ids.push(r.id);
    }
    return { ids, codes };
  });
}
// تطبيق سعر واحد على كل ألوان الرسمة (pricePerTop = 0 يعني سعر التوب محسوب من سعر المتر)
export async function applyDesignPrice({ material, design, pricePerMeter, pricePerTop = 0 }) {
  requireOnline();
  if (!(pricePerMeter >= 0) || !Number.isFinite(pricePerMeter)) throw new AppError('سعر المتر لازم يكون رقم');
  if (!(pricePerTop >= 0) || !Number.isFinite(pricePerTop)) throw new AppError('سعر التوب لازم يكون رقم (أو سيبه فاضي)');
  if (!isMax2Decimals(pricePerMeter) || !isMax2Decimals(pricePerTop)) throw new AppError('السعر بحد أقصى منزلتين عشريتين (قروش)');
  const items = designItems(await listAll('items'), material, design);
  if (!items.length) throw new AppError('الرسمة مش موجودة');
  return runTx(async (tx) => {
    const snaps = [];
    for (const i of items) snaps.push(await tx.get(ref('items', i.id)));
    for (const s0 of snaps) {
      if (!s0.exists()) continue;
      const before = s0.data();
      if (itemDesignKey(before) !== designKey(material, design)) continue; // اتنقل لرسمة تانية في النص
      tx.update(s0.ref, { pricePerMeter, pricePerTop });
      audit(tx, 'update', 'items', s0.id, { pricePerMeter: before.pricePerMeter, pricePerTop: before.pricePerTop || 0 }, { pricePerMeter, pricePerTop, via: `سعر الرسمة ${design}` });
    }
    return snaps.length;
  });
}

// ---------- حركات المخزون ----------
// type: in | out | adjust | transfer | return
// p: { type, itemId, warehouseId, toWarehouseId, tops, meters, topLens, topNos, looseNo, cutFrom, topNo, actualLength, costPerMeter, note, docNo, date, warehouses }
export async function addStockMove(p) {
  requireOnline();
  const { type, itemId, warehouseId, toWarehouseId, costPerMeter, note, docNo, date, warehouses = [] } = p;
  if (!itemId) throw new AppError('اختار الصنف');
  if (!warehouseId) throw new AppError('اختار المخزن');
  if ((type === 'out' || type === 'adjust') && !note) throw new AppError(type === 'out' ? 'اكتب سبب الصرف' : 'اكتب سبب الجرد');
  if (type === 'transfer') {
    if (!toWarehouseId) throw new AppError('اختار المخزن اللي هتحوّل له');
    if (toWarehouseId === warehouseId) throw new AppError('مينفعش التحويل لنفس المخزن');
  }
  if (!['in', 'return', 'out', 'transfer', 'adjust'].includes(type)) throw new AppError('نوع حركة غير معروف');
  const whName = (id) => warehouses.find((w) => w.id === id)?.name || id;
  const item0 = await getOne('items', itemId);
  if (!item0) throw new AppError('صنف مش موجود');
  await ensureTops([[itemId, warehouseId], ...(type === 'transfer' ? [[itemId, toWarehouseId]] : [])]);
  const base = { date: date || today(), itemId, refType: 'manual', refId: docNo || null, docNo: docNo || null, note: note || '' };
  const unitOf = (t, m) => (t ? (m ? 'mixed' : 'top') : 'meter');

  if (type === 'in' || type === 'return') {
    const e0 = validateQtyInput(p.tops, p.meters);
    if (e0) throw new AppError(e0);
    const inc = incomingEntries(p, item0.topSize);
    if (inc.error) throw new AppError(inc.error);
    const dup = duplicateNo([{ itemId, entries: inc.entries }]);
    if (dup) throw new AppError(`رقم التوب ${dup} متكرر`);
    return runTx(async (tx) => {
      const c = new StockCtx(tx);
      const item = await c.item(itemId);
      await c.stock(itemId, warehouseId);
      await c.counters();
      for (const e of inc.entries) if (e.no) { await c.top(itemId, e.no); c.noteNo(e.no); }
      const cost = type === 'in' && Number(costPerMeter) > 0 ? r2(costPerMeter) : null;
      const rows = [];
      for (const e of inc.entries) {
        const no = e.no || c.autoNo();
        const t = e.no ? c.tops.get(topId(itemId, no)) : null;
        // مرتجع لتوب لسه موجود: طوله بيزيد بنفس رقمه
        if (type === 'return' && t && t.exists && t.status === 'available' && t.length > 0.004) rows.push({ wh: c.give(itemId, no, e.length, warehouseId), no, m: e.length });
        else { c.create(itemId, no, e.length, warehouseId, { refType: 'manual', type }, cost); rows.push({ wh: warehouseId, no, m: e.length }); }
      }
      for (const [wh, tops] of groupByWh(rows)) {
        c.move({ ...base, type, qtyInput: sumM(tops), unitInput: unitOf(Number(p.tops), Number(p.meters)), qtyMeters: sumM(tops), costPerMeter: cost ?? Number(item.avgCostPerMeter || 0), warehouseId: wh, tops });
      }
      c.flush();
      const qtyMeters = sumM(rows);
      audit(tx, 'create', 'stockMoves', itemId, null, { type, warehouseId, qtyMeters, tops: rows.map((r) => r.no), note, docNo });
      return { tops: rows.map((r) => r.no) };
    });
  }

  if (type === 'out' || type === 'transfer') {
    const nos = Array.isArray(p.topNos) ? p.topNos.filter(Boolean).map(String) : [];
    if (!nos.length) { const e0 = validateQtyInput(p.tops, p.meters); if (e0) throw new AppError(e0); }
    const [picks] = await planOut([{ itemId, itemName: item0.name, topSize: item0.topSize, tops: Number(p.tops) || 0, meters: Number(p.meters) || 0, topNos: nos, cutFrom: p.cutFrom || '' }], warehouseId, { wholeOnly: type === 'transfer' });
    return runTx(async (tx) => {
      const c = new StockCtx(tx);
      const item = await c.item(itemId);
      await c.stock(itemId, warehouseId);
      if (type === 'transfer') await c.stock(itemId, toWarehouseId);
      for (const pk of picks) await c.top(itemId, pk.no);
      const tops = picks.map((pk) => ({ no: pk.no, m: pk.take }));
      const qtyMeters = sumM(tops), cpm = Number(item.avgCostPerMeter || 0);
      if (type === 'out') {
        for (const pk of picks) c.take(itemId, pk.no, pk.take, { wh: warehouseId, whole: pk.whole });
        c.move({ ...base, type, qtyInput: qtyMeters, unitInput: 'meter', qtyMeters: -qtyMeters, costPerMeter: cpm, warehouseId, tops });
      } else {
        for (const pk of picks) c.moveTop(itemId, pk.no, warehouseId, toWarehouseId, pk.take);
        c.move({ ...base, type, qtyInput: picks.length, unitInput: 'top', qtyMeters: -qtyMeters, costPerMeter: cpm, warehouseId, toWarehouseId, tops });
        c.move({ ...base, type, qtyInput: picks.length, unitInput: 'top', qtyMeters, costPerMeter: cpm, warehouseId: toWarehouseId, fromWarehouseId: warehouseId, tops });
      }
      c.flush();
      audit(tx, 'create', 'stockMoves', itemId, null, { type, warehouseId, toWarehouseId: toWarehouseId || null, qtyMeters, tops: tops.map((t) => t.no), note, docNo });
      return { tops: tops.map((t) => t.no) };
    });
  }

  // جرد توب: الطول الفعلي (صفر = التوب مش موجود)
  const cn = checkTopNo(p.topNo);
  if (cn.error) throw new AppError(cn.error);
  if (!cn.no) throw new AppError('اكتب رقم التوب اللي بتجرده');
  const L = p.actualLength === '' || p.actualLength == null ? NaN : Number(p.actualLength);
  if (!Number.isFinite(L) || L < 0 || !isMax2Decimals(L)) throw new AppError('اكتب الطول الفعلي للتوب بالمتر (بحد أقصى منزلتين، و0 لو التوب مش موجود)');
  return runTx(async (tx) => {
    const c = new StockCtx(tx);
    const item = await c.item(itemId);
    await c.stock(itemId, warehouseId);
    const t = await c.top(itemId, cn.no);
    if (!t.exists || t.status !== 'available' || t.warehouseId !== warehouseId) throw new AppError(`التوب رقم ${cn.no} مش متسجّل في ${whName(warehouseId)}. لو لقيت توب زيادة سجّله من "إضافة"`);
    const before = t.length;
    if (Math.abs(L - before) < 0.005) throw new AppError(`طول التوب رقم ${cn.no} مطابق للمسجّل (${fmtNum(before)} متر)، مفيش فرق يتسجل`);
    const diff = c.setLength(itemId, cn.no, L);
    c.move({ ...base, type: 'adjust', qtyInput: L, unitInput: 'meter', qtyMeters: diff, countedMeters: L, bookMeters: before, costPerMeter: Number(item.avgCostPerMeter || 0), warehouseId, tops: [{ no: cn.no, m: diff }] });
    c.flush();
    audit(tx, 'create', 'stockMoves', itemId, null, { type, warehouseId, top: cn.no, before, after: L, note });
    return { diff };
  });
}

// ---------- فواتير البيع ----------
export function buildInvoice(form, itemsById) {
  const lines = form.lines.filter((l) => l.itemId).map((l) => {
    const it = itemsById.get(l.itemId);
    // توبات مختارة بالأرقام: العدد = عدد الأرقام، والسعر على أطوالها الفعلية
    const nos = Array.isArray(l.topNos) ? l.topNos.filter((x) => x !== '' && x != null).map(String) : [];
    const lens = nos.length && Array.isArray(l.topLens) && l.topLens.length === nos.length ? l.topLens.map(Number) : [];
    const tops = nos.length ? nos.length : l.tops;
    const c = calcLine({ tops, meters: l.meters, topSize: it.topSize, pricePerMeter: l.pricePerMeter, pricePerTop: l.pricePerTop, lineDiscount: l.lineDiscount, topLens: lens });
    return { itemId: l.itemId, itemCode: it.code, itemName: it.name, topSize: it.topSize, tops: c.tops, meters: c.meters, qtyInput: c.qtyInput, unitInput: c.unitInput, qtyMeters: c.qtyMeters, pricePerMeter: r2(l.pricePerMeter), pricePerTop: c.topPrice, lineDiscount: r2(l.lineDiscount || 0), lineTotal: c.lineTotal, topNos: nos, topLens: lens, cutFrom: c.meters > 0 ? String(l.cutFrom || '') : '', grade: String(l.grade || '').trim() };
  });
  // سطور كتابة حرة (مش أصناف): بتدخل في إجمالي البنود ومش بتلمس المخزون. القيمة من غير تقريب عشان التحقق يرفض أكتر من منزلتين
  const extras = (form.extras || []).map((e) => ({ text: String(e.text || '').trim(), amount: Number(e.amount) || 0 })).filter((e) => e.text || e.amount);
  // شحن / مشال: بيتضاف للإجمالي بعد الخصم والضريبة
  const shipping = Number(form.shipping) || 0;
  const t = calcInvoice([...lines, ...extras.map((e) => ({ lineTotal: e.amount }))], form.invoiceDiscount, form.taxRate, form.paid);
  if (shipping) { t.total = r2(t.total + shipping); t.remaining = r2(t.total - (Number(form.paid) || 0)); }
  return { extras, shipping, date: form.date, customerId: form.customerId, customerName: form.customerName, warehouseId: form.warehouseId, lines, invoiceDiscount: r2(form.invoiceDiscount || 0), taxRate: Number(form.taxRate || 0), tax: t.tax, subtotal: t.subtotal, total: t.total, paid: r2(form.paid || 0), remaining: t.remaining, payMethod: form.payMethod || 'cash', payAccount: form.payAccount || form.payMethod || 'cash', note: form.note || '' };
}

export function validateInvoice(inv, { forPost }) {
  if (!inv.customerId) return 'اختار العميل';
  if (!inv.date) return 'اختار تاريخ الفاتورة';
  if (!inv.lines.length) return 'ضيف بند واحد على الأقل';
  for (const [i, e] of (inv.extras || []).entries()) {
    if (!e.text) return `السطر الحر ${i + 1}: اكتب البيان`;
    if (!Number.isFinite(e.amount) || e.amount < 0) return `السطر الحر ${i + 1} (${e.text}): المبلغ لازم يكون صفر أو أكبر`;
    if (!isMax2Decimals(e.amount)) return `السطر الحر ${i + 1} (${e.text}): المبلغ بحد أقصى منزلتين عشريتين`;
  }
  const sh = Number(inv.shipping || 0);
  if (!Number.isFinite(sh) || sh < 0) return 'الشحن / المشال لازم يكون صفر أو أكبر';
  if (!isMax2Decimals(sh)) return 'الشحن / المشال بحد أقصى منزلتين عشريتين';
  for (const [i, l] of inv.lines.entries()) {
    const e = validateQtyInput(l.tops, l.meters);
    if (e) return `بند ${i + 1} (${l.itemName}): ${e}`;
    if (!(l.pricePerMeter >= 0)) return `بند ${i + 1}: سعر المتر لازم يكون رقم`;
    if (l.lineDiscount < 0 || l.lineDiscount > l.lineTotal + l.lineDiscount) return `بند ${i + 1}: الخصم أكبر من قيمة البند`;
  }
  if (inv.invoiceDiscount < 0 || inv.invoiceDiscount > inv.subtotal) return 'الخصم الإجمالي أكبر من إجمالي البنود';
  // سقف الخصم للموظف (المبيعات) — المدير والمحاسب مش متأثرين. السيرفر بيفرض نفس السقف
  if (me.role === 'sales') {
    const cap = salesDiscountCap;
    for (const [i, l] of inv.lines.entries()) {
      const base = (l.lineTotal || 0) + (l.lineDiscount || 0);
      if (base > 0 && (l.lineDiscount / base) * 100 > cap + 0.001) return `بند ${i + 1} (${l.itemName}): أقصى خصم مسموح ليك ${fmtNum(cap)}% من البند. كلّم المدير لو محتاج أكتر`;
    }
    if (inv.subtotal > 0 && (inv.invoiceDiscount / inv.subtotal) * 100 > cap + 0.001) return `أقصى خصم مسموح ليك ${fmtNum(cap)}% من إجمالي الفاتورة. كلّم المدير لو محتاج أكتر`;
  }
  if (inv.paid < 0) return 'المدفوع مينفعش يكون بالسالب';
  if (inv.paid > inv.total + 1e-9) return `المدفوع (${fmtNum(inv.paid)}) أكبر من إجمالي الفاتورة (${fmtNum(inv.total)})`;
  if (forPost && inv.customerId === 'cash' && inv.remaining > 0.004) return `العميل النقدي لازم يدفع الفاتورة كاملة: المتبقي ${fmtNum(inv.remaining)} ج. اختار عميل آجل أو كمّل المدفوع`;
  return null;
}

// حفظ مسودة — بيشتغل أوفلاين (من غير transaction) لأنه مش بيلمس مخزون ولا حساب
export async function saveDraft(id, inv) {
  const e = validateInvoice(inv, { forPost: false });
  if (e) throw new AppError(e);
  const r = id ? ref('salesInvoices', id) : ref('salesInvoices');
  if (id) {
    const old = await getOne('salesInvoices', id);
    if (old && old.status !== 'draft') throw new AppError('الفاتورة دي مرحّلة ومينفعش تتعدل كمسودة');
  }
  const data = { ...inv, number: null, status: 'draft', userId: uid(), updatedAt: nowIso(), createdAt: inv.createdAt || nowIso() };
  setDoc(r, data); // متعمّد من غير await: الكتابة بتتسجل في الكاش فورًا وتتزامن لما النت يرجع
  setDoc(ref('auditLog'), { userId: uid(), userEmail: auth.currentUser?.email || null, action: id ? 'update' : 'create', entity: 'salesInvoices', entityId: r.id, before: null, after: clean(data), at: nowIso() });
  return r.id;
}

// عكس أثر فاتورة مرحّلة (جوّه transaction) — المخزون والدفعة والخزنة
const hasReturns = (inv) => (inv.returnedLines || []).some((r) => r && r.qtyMeters > 0);
async function readReverse(tx, c, old) {
  if (hasReturns(old)) throw new AppError(`فاتورة ${old.number} عليها مرتجع. ألغي المرتجع الأول من شاشة المرتجعات، وبعدين عدّل أو ألغي الفاتورة`);
  for (const l of old.lines) {
    await c.item(l.itemId); await c.stock(l.itemId, old.warehouseId);
    for (const pk of l.picks || []) await c.top(l.itemId, pk.no);
  }
  // فواتير من قبل نظام التوبات: البضاعة بترجع في توبات جديدة بأرقام تلقائية
  if (old.lines.some((l) => !l.picks)) await c.counters();
  const pays = [];
  if (old.paymentId) { const p = await tx.get(ref('payments', old.paymentId)); if (p.exists() && p.data().status !== 'cancelled') pays.push(p); }
  return pays;
}
function writeReverse(tx, c, old, oldId, pays, reason) {
  for (const l of old.lines) {
    const rows = [];
    if (l.picks) for (const pk of l.picks) rows.push({ wh: c.give(l.itemId, pk.no, pk.take, old.warehouseId), no: pk.no, m: pk.take });
    else for (const len of legacyLens(l)) { const no = c.autoNo(); c.create(l.itemId, no, len, old.warehouseId, { refType: 'salesInvoiceCancel', refId: oldId }); rows.push({ wh: old.warehouseId, no, m: len }); }
    for (const [wh, tops] of groupByWh(rows)) {
      c.move({ date: today(), itemId: l.itemId, type: 'in', qtyInput: l.qtyInput, unitInput: l.unitInput, qtyMeters: sumM(tops), costPerMeter: Number(c.items.get(l.itemId).avgCostPerMeter || 0), refType: 'salesInvoiceCancel', refId: oldId, warehouseId: wh, note: `إلغاء فاتورة ${old.number}: ${reason}`, tops });
    }
  }
  for (const p of pays) {
    const pd = p.data();
    tx.update(p.ref, { status: 'cancelled', cancelledAt: c.at, cancelReason: reason });
    tx.set(ref('cashMoves'), { date: today(), direction: 'out', amount: pd.amount, method: pd.method, accountId: accountOf(pd), category: 'reversal', refType: 'paymentCancel', refId: p.id, note: `عكس دفعة فاتورة ${old.number}`, at: c.at, userId: uid() });
  }
}
const picksOf = (inv) => inv.lines.flatMap((l) => (l.picks || []).map((pk) => ({ itemId: l.itemId, no: pk.no, take: pk.take })));

// سياسة الآجل (حد الائتمان + المقدم الأدنى + الأقساط): بترجّع المخالفات. التعديل بيتحسب من غير الفاتورة القديمة
export class PolicyError extends AppError {
  constructor(violations, canOverride) {
    super(`الفاتورة مخالفة لسياسة الآجل:\n• ${violations.join('\n• ')}${canOverride ? '' : '\nزوّد المدفوع، أو احفظها مسودة والمدير يرحّلها بتجاوز'}`);
    this.violations = violations; this.canOverride = canOverride;
  }
}
async function checkPolicy(inv, replacesId) {
  if (!(inv.remaining > 0) || inv.customerId === 'cash') return [];
  const [d, settings] = await Promise.all([customerData(inv.customerId), getOne('meta', 'settings')]);
  const pol = policyOf(d.customer, settings || {});
  const invoices = replacesId ? d.invoices.filter((x) => x.id !== replacesId) : d.invoices;
  const payments = replacesId ? d.payments.filter((x) => x.invoiceId !== replacesId) : d.payments;
  const entries = replacesId ? buildEntries(d.customer || {}, invoices, payments, d.returns, { adjustments: d.adjustments }) : d.entries;
  const st = installmentStatus(entries, pol, today(), { day: creditSetting(settings, 'installmentDay'), grace: creditSetting(settings, 'lateGraceDays') });
  return policyViolations(inv, pol, balanceOf(entries), st);
}

// ترحيل: مسودة → مرحّلة، أو تعديل مرحّلة (replacesId): إلغاء القديمة + ترحيل جديدة في نفس الـ transaction
// override = { reason }: المدير بس يقدر يرحّل فاتورة مخالفة للسياسة، والسبب بيتسجل على الفاتورة وفي سجل التغييرات
export async function postInvoice(draftId, inv, { replacesId = null, warehouses = [], override = null } = {}) {
  requireOnline(); need('sales.post');
  const e = validateInvoice(inv, { forPost: true });
  if (e) throw new AppError(e);
  const whName = warehouses.find((w) => w.id === inv.warehouseId)?.name || 'المخزن';
  const violations = await checkPolicy(inv, replacesId);
  let policyOverride = null;
  if (violations.length) {
    if (!override) throw new PolicyError(violations, me.role === 'manager');
    if (me.role !== 'manager') throw new AppError('تجاوز سياسة الآجل للمدير بس');
    if (!String(override.reason || '').trim()) throw new AppError('اكتب سبب تجاوز السياسة');
    policyOverride = { violations, reason: String(override.reason).trim(), by: uid(), byEmail: auth.currentUser?.email || null, at: nowIso() };
  }
  const old0 = replacesId ? await getOne('salesInvoices', replacesId) : null;
  await ensureTops([...inv.lines.map((l) => [l.itemId, inv.warehouseId]), ...(old0 ? old0.lines.map((l) => [l.itemId, old0.warehouseId]) : [])]);
  const plans = await planOut(inv.lines, inv.warehouseId, { restore: old0 && old0.warehouseId === inv.warehouseId ? picksOf(old0) : [] });

  return runTx(async (tx) => {
    const c = new StockCtx(tx);
    const counterRef = ref('meta', 'counters');
    const counter = await tx.get(counterRef);
    const invRef = draftId ? ref('salesInvoices', draftId) : ref('salesInvoices');
    if (draftId) {
      const d = await tx.get(invRef);
      if (d.exists() && d.data().status !== 'draft') throw new AppError('الفاتورة دي اترحّلت أو اتلغت قبل كده');
    }
    let old = null, oldPays = [];
    if (replacesId) {
      const o = await tx.get(ref('salesInvoices', replacesId));
      if (!o.exists() || o.data().status !== 'posted') throw new AppError('الفاتورة الأصلية مش مرحّلة، مينفعش تتعدل بالطريقة دي');
      old = o.data();
      oldPays = await readReverse(tx, c, old);
    }
    const need = new Map();
    for (const [i, l] of inv.lines.entries()) {
      await c.item(l.itemId); await c.stock(l.itemId, inv.warehouseId);
      for (const pk of plans[i]) await c.top(l.itemId, pk.no);
      need.set(l.itemId, r2((need.get(l.itemId) || 0) + plans[i].reduce((a, pk) => a + pk.take, 0)));
    }

    // كل القراءات خلصت — من هنا كتابة بس
    const reason = replacesId ? 'تعديل الفاتورة' : '';
    if (old) writeReverse(tx, c, old, replacesId, oldPays, reason);
    for (const [itemId, q] of need) {
      const st = c.stocks.get(`${itemId}__${inv.warehouseId}`);
      if (q > st.qtyMeters + 1e-9) throw new AppError(shortageMsg(c.items.get(itemId), whName, st.qtyMeters, q));
    }
    const number = Number(counter.exists() ? counter.data().salesInvoice || 0 : 0) + 1;
    for (const [i, l] of inv.lines.entries()) {
      for (const pk of plans[i]) c.take(l.itemId, pk.no, pk.take, { wh: inv.warehouseId, whole: pk.whole });
      const tops = plans[i].map((pk) => ({ no: pk.no, m: pk.take }));
      c.move({ date: inv.date, itemId: l.itemId, type: 'out', qtyInput: l.qtyInput, unitInput: l.unitInput, qtyMeters: -sumM(tops), costPerMeter: Number(c.items.get(l.itemId).avgCostPerMeter || 0), refType: 'salesInvoice', refId: invRef.id, warehouseId: inv.warehouseId, note: `فاتورة بيع ${number}`, tops });
    }
    let paymentId = null;
    if (inv.paid > 0) {
      const pRef = ref('payments');
      paymentId = pRef.id;
      tx.set(pRef, { date: inv.date, partyType: 'customer', partyId: inv.customerId, amount: inv.paid, method: inv.payMethod, accountId: inv.payAccount || inv.payMethod, invoiceId: invRef.id, note: `دفعة مع فاتورة ${number}`, status: 'active', at: c.at, userId: uid() });
      tx.set(ref('cashMoves'), { date: inv.date, direction: 'in', amount: inv.paid, method: inv.payMethod, accountId: inv.payAccount || inv.payMethod, category: 'sales', refType: 'payment', refId: paymentId, note: `فاتورة بيع ${number}`, at: c.at, userId: uid() });
    }
    const data = { ...inv, lines: inv.lines.map((l, i) => ({ ...l, picks: plans[i] })), number, status: 'posted', paymentId, policyOverride, postedAt: c.at, userId: uid(), updatedAt: c.at, replacesId: replacesId || null, createdAt: inv.createdAt || c.at };
    tx.set(invRef, data);
    tx.set(counterRef, { salesInvoice: number }, { merge: true });
    if (old) {
      tx.update(ref('salesInvoices', replacesId), { status: 'cancelled', cancelledAt: c.at, cancelReason: `اتعدلت بالفاتورة ${number}`, replacedById: invRef.id });
      audit(tx, 'cancel', 'salesInvoices', replacesId, old, { status: 'cancelled', replacedById: invRef.id });
    }
    c.flush();
    audit(tx, 'post', 'salesInvoices', invRef.id, null, data);
    if (policyOverride) audit(tx, 'override', 'salesInvoices', invRef.id, null, { number, customerName: inv.customerName, ...policyOverride });
    return { id: invRef.id, number };
  });
}

export async function cancelInvoice(id, reason) {
  if (!reason) throw new AppError('اكتب سبب الإلغاء');
  const cur = await getOne('salesInvoices', id);
  if (!cur) throw new AppError('الفاتورة مش موجودة');
  if (cur.status === 'cancelled') throw new AppError('الفاتورة ملغية بالفعل');
  if (cur.status === 'draft') {
    // إلغاء مسودة مش بيلمس مخزون ولا حساب، فيشتغل أوفلاين
    setDoc(ref('salesInvoices', id), { status: 'cancelled', cancelledAt: nowIso(), cancelReason: reason }, { merge: true });
    setDoc(ref('auditLog'), { userId: uid(), userEmail: auth.currentUser?.email || null, action: 'cancel', entity: 'salesInvoices', entityId: id, before: { status: 'draft' }, after: { status: 'cancelled', reason }, at: nowIso() });
    return;
  }
  requireOnline();
  await ensureTops(cur.lines.map((l) => [l.itemId, cur.warehouseId]));
  return runTx(async (tx) => {
    const c = new StockCtx(tx);
    const s = await tx.get(ref('salesInvoices', id));
    const old = s.data();
    if (old.status !== 'posted') throw new AppError('الفاتورة اتغيرت حالتها، افتحها تاني');
    const pays = await readReverse(tx, c, old);
    writeReverse(tx, c, old, id, pays, reason);
    tx.update(ref('salesInvoices', id), { status: 'cancelled', cancelledAt: c.at, cancelReason: reason });
    c.flush();
    audit(tx, 'cancel', 'salesInvoices', id, old, { status: 'cancelled', reason });
  });
}

// ---------- عملاء (إضافة سريعة من الفاتورة — شاشة العملاء الكاملة في المرحلة 2) ----------
export async function quickAddCustomer(name, phone) {
  need('customers.add');
  if (!name?.trim()) throw new AppError('اكتب اسم العميل');
  const r = ref('customers');
  const data = { name: name.trim(), phone: (phone || '').trim(), address: '', openingBalance: 0, creditLimit: 0, notes: '', createdAt: nowIso() };
  setDoc(r, data);
  setDoc(ref('auditLog'), { userId: uid(), userEmail: auth.currentUser?.email || null, action: 'create', entity: 'customers', entityId: r.id, before: null, after: data, at: nowIso() });
  return { id: r.id, ...data };
}

// ---------- إعدادات ومخازن ----------
export async function saveSettings(data) {
  if (data && data.maxSalesDiscountPct !== undefined) setSalesDiscountCap(data.maxSalesDiscountPct);
  const before = await getOne('meta', 'settings');
  setDoc(ref('meta', 'settings'), data, { merge: true });
  setDoc(ref('auditLog'), { userId: uid(), userEmail: auth.currentUser?.email || null, action: 'update', entity: 'settings', entityId: 'settings', before: clean(before), after: data, at: nowIso() });
}
export async function saveWarehouse(id, name) {
  if (!name?.trim()) throw new AppError('اكتب اسم المخزن');
  const r = id ? ref('warehouses', id) : ref('warehouses');
  setDoc(r, { name: name.trim() }, { merge: true });
  setDoc(ref('auditLog'), { userId: uid(), userEmail: auth.currentUser?.email || null, action: id ? 'update' : 'create', entity: 'warehouses', entityId: r.id, before: null, after: { name }, at: nowIso() });
}

// أول تشغيل: ملف المستخدم والصلاحية، وبعدين البيانات الأساسية
export class NotMemberError extends AppError {}
export async function bootstrap() {
  const u = auth.currentUser;
  const em = (u.email || '').toLowerCase();
  const uRef = ref('users', u.uid);
  let snap = await getDoc(uRef);
  if (!snap.exists()) {
    requireOnline();
    const inv = await getDoc(ref('invites', em)).catch(() => null);
    if (inv && inv.exists()) {
      await setDoc(uRef, { name: inv.data().name || u.email, email: em, role: inv.data().role, perms: inv.data().perms || {}, joinedAt: nowIso() });
    } else {
      const owner = await getDoc(ref('meta', 'owner'));
      if (owner.exists()) throw new NotMemberError(`الحساب ${u.email} مش متضاف للمكتب. اطلب من المدير يضيف إيميلك من شاشة "المستخدمين"، وبعدين ادخل تاني`);
      // أول مستخدم في المكتب: بيبقى المدير
      const b = writeBatch(db);
      b.set(uRef, { name: u.email, email: em, role: 'manager', joinedAt: nowIso() });
      b.set(ref('meta', 'owner'), { uid: u.uid, at: nowIso() });
      await b.commit();
    }
    snap = await getDoc(uRef);
  }
  const data = snap.data();
  Object.assign(me, { uid: u.uid, email: u.email, name: data.name || u.email, role: data.role, perms: data.perms || {} });
  if (!['manager', 'accountant', 'sales'].includes(data.role)) throw new NotMemberError('الحساب ده موقوف. كلّم مدير المكتب');
  if (data.role !== 'manager') return;
  // المدير بيجهز البيانات الأساسية لو مش موجودة (ومعاها meta/owner للمكاتب اللي اتعملت قبل المرحلة 5)
  const checks = [
    ['meta', 'owner', { uid: u.uid, at: nowIso() }],
    ['warehouses', 'main', { name: 'المخزن الرئيسي' }],
    ['customers', 'cash', { name: 'عميل نقدي', phone: '', address: '', openingBalance: 0, creditLimit: 0, notes: 'للبيع الكاش', createdAt: nowIso() }],
    ['meta', 'settings', { officeName: 'souq elqomash', phone: '', address: '', logoText: '', invoiceFooter: 'شكرًا لتعاملكم معنا', currency: 'EGP', paymentTermsDays: 30, remnantMeters: 10, defaultTopSize: 50, maxSalesDiscountPct: 10 }],
  ];
  for (const [c, id, d] of checks) {
    try { const s0 = await getDoc(ref(c, id)); if (!s0.exists()) setDoc(ref(c, id), d); } catch { /* أوفلاين ومفيش نسخة محلية: هيتعمل لما النت يرجع */ }
  }
  // ترقيم توبات الرصيد اللي كان موجود قبل نظام التوبات (مرة واحدة، في الخلفية)
  if (navigator.onLine) migrateAllTops().catch((e) => console.warn('tops migration', e));
}

// ---------- العملاء ----------
export function validateCustomer(d) {
  if (!d.name) return 'اكتب اسم العميل';
  if (!Number.isFinite(d.openingBalance)) return 'الرصيد الافتتاحي لازم يكون رقم (بالسالب لو العميل ليه فلوس عندك)';
  if (Math.abs(r2(d.openingBalance) - d.openingBalance) > 1e-9) return 'الرصيد الافتتاحي بحد أقصى منزلتين عشريتين';
  if (!Number.isFinite(d.creditLimit) || d.creditLimit < 0) return 'حد الائتمان لازم يكون رقم موجب (صفر = من غير حد)';
  if (d.openingBalance && !d.openingDate) return 'اختار تاريخ الرصيد الافتتاحي';
  const cp = d.creditPolicy;
  if (cp) {
    const bad = (v) => v !== null && (!Number.isFinite(v) || v < 0 || Math.abs(r2(v) - v) > 1e-9);
    if (bad(cp.limit)) return 'حد الائتمان لازم رقم موجب بحد أقصى منزلتين (فاضي = الافتراضي، 0 = من غير حد)';
    if (bad(cp.downPct) || cp.downPct > 100) return 'المقدم الأدنى نسبة من 0 لـ 100';
    if (bad(cp.weekly)) return 'القسط الأسبوعي لازم رقم موجب بحد أقصى منزلتين (فاضي = الافتراضي، 0 = من غير أقساط)';
    if (cp.from && !/^\d{4}-\d{2}-\d{2}$/.test(cp.from)) return 'تاريخ بداية الأقساط مش صحيح';
  }
  return null;
}
export async function saveCustomer(id, data) {
  requireOnline(); need(id ? 'customers.edit' : 'customers.add');
  const err = validateCustomer(data);
  if (err) throw new AppError(err);
  if (id === 'cash' && (data.openingBalance || data.creditLimit)) throw new AppError('العميل النقدي مينفعش يبقى له رصيد افتتاحي أو حد ائتمان');
  return runTx(async (tx) => {
    const r = id ? ref('customers', id) : ref('customers');
    let before = null;
    if (id) { const s0 = await tx.get(r); if (!s0.exists()) throw new AppError('العميل مش موجود'); before = s0.data(); tx.update(r, data); }
    else tx.set(r, { ...data, createdAt: nowIso() });
    audit(tx, id ? 'update' : 'create', 'customers', r.id, before, data);
    return r.id;
  });
}

// تحصيل دفعة من عميل: دفعة + حركة خزنة في transaction واحدة
export async function receivePayment({ customerId, amount, method, accountId, date, note }) {
  requireOnline(); need('payments.receive');
  if (!methodOk(method)) throw new AppError('اختار طريقة الدفع');
  accountId = accountId || method;
  const a = Number(amount);
  if (!customerId) throw new AppError('اختار العميل');
  if (!Number.isFinite(a) || a <= 0) throw new AppError('اكتب مبلغ الدفعة (رقم أكبر من صفر)');
  if (Math.abs(r2(a) - a) > 1e-9) throw new AppError('المبلغ بحد أقصى منزلتين عشريتين (قروش)');
  if (!date) throw new AppError('اختار تاريخ الدفعة');
  if (customerId === 'cash') throw new AppError('العميل النقدي مفيش عليه حساب يتحصّل');
  return runTx(async (tx) => {
    const counterRef = ref('meta', 'counters');
    const counter = await tx.get(counterRef);
    const cust = await tx.get(ref('customers', customerId));
    if (!cust.exists()) throw new AppError('العميل مش موجود');
    const receiptNo = Number(counter.exists() ? counter.data().receipt || 0 : 0) + 1;
    const at = nowIso();
    const pRef = ref('payments');
    const data = { date, partyType: 'customer', partyId: customerId, amount: r2(a), method, accountId, invoiceId: null, receiptNo, note: note || `تحصيل من ${cust.data().name}`, status: 'active', at, userId: uid() };
    tx.set(pRef, data);
    tx.set(ref('cashMoves'), { date, direction: 'in', amount: r2(a), method, accountId, category: 'collection', refType: 'payment', refId: pRef.id, note: `إيصال ${receiptNo} — ${cust.data().name}`, at, userId: uid() });
    tx.set(counterRef, { receipt: receiptNo }, { merge: true });
    audit(tx, 'create', 'payments', pRef.id, null, data);
    return { id: pRef.id, receiptNo };
  });
}

export async function cancelPayment(id, reason) {
  requireOnline();
  if (!reason) throw new AppError('اكتب سبب إلغاء الدفعة');
  return runTx(async (tx) => {
    const r = ref('payments', id);
    const s0 = await tx.get(r);
    if (!s0.exists()) throw new AppError('الدفعة مش موجودة');
    const p = s0.data();
    if (p.status === 'cancelled') throw new AppError('الدفعة ملغية بالفعل');
    if (p.invoiceId) throw new AppError('الدفعة دي اتسجلت مع فاتورة. عشان تلغيها، عدّل الفاتورة نفسها أو ألغيها');
    if (p.bouncedBy) throw new AppError('الدفعة دي متسجل عليها شيك راجع. ألغي قيد الشيك الراجع الأول');
    const at = nowIso();
    tx.update(r, { status: 'cancelled', cancelledAt: at, cancelReason: reason });
    const sup = p.partyType === 'supplier';
    tx.set(ref('cashMoves'), { date: today(), direction: sup ? 'in' : 'out', amount: p.amount, method: p.method, accountId: accountOf(p), category: 'reversal', refType: 'paymentCancel', refId: id, note: `إلغاء ${sup ? 'سند صرف' : 'إيصال'} ${p.receiptNo || ''}: ${reason}`, at, userId: uid() });
    audit(tx, 'cancel', 'payments', id, p, { status: 'cancelled', reason });
  });
}

// =====================================================================
// المرحلة 3: الموردين + فواتير الشراء + المرتجعات + الخزنة + المصاريف
// =====================================================================
export const METHODS = ['cash', 'instapay', 'vodafone', 'cheque', 'bank'];
function methodOk(m) { return METHODS.includes(m); }
function checkAmount(a, label = 'المبلغ') {
  const n = Number(a);
  if (!Number.isFinite(n) || n <= 0) throw new AppError(`اكتب ${label} (رقم أكبر من صفر)`);
  if (Math.abs(r2(n) - n) > 1e-9) throw new AppError(`${label} بحد أقصى منزلتين عشريتين (قروش)`);
  return r2(n);
}
async function nextNumber(tx, key) {
  const r = ref('meta', 'counters');
  const s0 = await tx.get(r);
  const n = Number(s0.exists() ? s0.data()[key] || 0 : 0) + 1;
  return { n, write: () => tx.set(r, { [key]: n }, { merge: true }) };
}

// ---------- الموردين ----------
export async function saveSupplier(id, data) {
  requireOnline();
  const err = validateCustomer(data);
  if (err) throw new AppError(err.replace('العميل', 'المورد'));
  return runTx(async (tx) => {
    const r = id ? ref('suppliers', id) : ref('suppliers');
    let before = null;
    if (id) { const s0 = await tx.get(r); if (!s0.exists()) throw new AppError('المورد مش موجود'); before = s0.data(); tx.update(r, data); }
    else tx.set(r, { ...data, createdAt: nowIso() });
    audit(tx, id ? 'update' : 'create', 'suppliers', r.id, before, data);
    return r.id;
  });
}

// سداد لمورد: دفعة + حركة خزنة خارجة
export async function paySupplier({ supplierId, amount, method, accountId, date, note }) {
  accountId = accountId || method;
  requireOnline();
  const a = checkAmount(amount);
  if (!supplierId) throw new AppError('اختار المورد');
  if (!methodOk(method)) throw new AppError('اختار طريقة الدفع');
  if (!date) throw new AppError('اختار التاريخ');
  return runTx(async (tx) => {
    const num = await nextNumber(tx, 'supplierPayment');
    const sup = await tx.get(ref('suppliers', supplierId));
    if (!sup.exists()) throw new AppError('المورد مش موجود');
    const at = nowIso(), pRef = ref('payments');
    const data = { date, partyType: 'supplier', partyId: supplierId, amount: a, method, accountId, invoiceId: null, receiptNo: num.n, note: note || `سداد لـ ${sup.data().name}`, status: 'active', at, userId: uid() };
    tx.set(pRef, data);
    tx.set(ref('cashMoves'), { date, direction: 'out', amount: a, method, accountId, category: 'supplierPayment', refType: 'payment', refId: pRef.id, note: `سند صرف ${num.n} — ${sup.data().name}`, at, userId: uid() });
    num.write();
    audit(tx, 'create', 'payments', pRef.id, null, data);
    return { id: pRef.id, receiptNo: num.n };
  });
}

// ---------- فواتير الشراء ----------
export function buildPurchase(form, itemsById) {
  const lines = form.lines.filter((l) => l.itemId).map((l) => {
    const it = itemsById.get(l.itemId);
    const t = Number(l.tops) || 0;
    // أطوال وأرقام التوبات (لو كلها بالطول الافتراضي، الأطوال مش بتتخزن)
    let lens = Array.isArray(l.topLens) && l.topLens.length === t ? l.topLens.map(Number) : [];
    if (lens.every((x) => Math.abs(x - Number(it.topSize)) < 0.005)) lens = [];
    const nos = Array.isArray(l.topNos) && l.topNos.length === t && l.topNos.some((x) => String(x ?? '').trim()) ? l.topNos.map((x) => String(x ?? '').trim()) : [];
    const c = calcLine({ tops: t, meters: l.meters, topSize: it.topSize, pricePerMeter: l.costPerMeter, pricePerTop: l.costPerTop, lineDiscount: l.lineDiscount, topLens: lens });
    return { itemId: l.itemId, itemCode: it.code, itemName: it.name, topSize: it.topSize, tops: c.tops, meters: c.meters, qtyInput: c.qtyInput, unitInput: c.unitInput, qtyMeters: c.qtyMeters, costPerMeter: r2(l.costPerMeter), costPerTop: c.topPrice, lineDiscount: r2(l.lineDiscount || 0), lineTotal: c.lineTotal, topLens: lens, topNos: nos, looseNo: c.meters > 0 ? String(l.looseNo || '').trim() : '' };
  });
  const t = calcInvoice(lines, form.invoiceDiscount, form.taxRate, form.paid);
  // مصاريف النقل: بتتوزع على الأمتار في تكلفة المتر. "على المورد" = بتتضاف لإجمالي فاتورته، "من حساب" = اتدفعت لحد تاني (السواق) من حساب عندنا
  const transport = Number(form.transport) || 0; // من غير تقريب: validatePurchase بيرفض أكتر من منزلتين
  const transportBy = form.transportBy === 'supplier' ? 'supplier' : 'account';
  if (transport && transportBy === 'supplier') { t.total = r2(t.total + transport); t.remaining = r2(t.total - (Number(form.paid) || 0)); }
  return { transport, transportBy, transportMethod: transport && transportBy === 'account' ? form.transportMethod || 'cash' : null, transportAccount: transport && transportBy === 'account' ? form.transportAccount || form.transportMethod || 'cash' : null,
    date: form.date, supplierId: form.supplierId, supplierName: form.supplierName, supplierRef: form.supplierRef || '', warehouseId: form.warehouseId, lines, invoiceDiscount: r2(form.invoiceDiscount || 0), taxRate: Number(form.taxRate || 0), tax: t.tax, subtotal: t.subtotal, total: t.total, paid: r2(form.paid || 0), remaining: t.remaining, payMethod: form.payMethod || 'cash', payAccount: form.payAccount || form.payMethod || 'cash', note: form.note || '' };
}
export function validatePurchase(inv) {
  if (!inv.supplierId) return 'اختار المورد';
  const tr = Number(inv.transport || 0);
  if (!Number.isFinite(tr) || tr < 0) return 'مصاريف النقل لازم تكون رقم صفر أو أكبر';
  if (Math.abs(r2(tr) - tr) > 1e-9) return 'مصاريف النقل بحد أقصى منزلتين عشريتين (قروش)';
  if (tr > 0 && inv.transportBy === 'account' && !methodOk(inv.transportMethod)) return 'اختار الحساب اللي اتدفع منه النقل';
  const e = validateInvoice({ ...inv, customerId: inv.supplierId, lines: inv.lines.map((l) => ({ ...l, pricePerMeter: l.costPerMeter })) }, { forPost: false });
  if (e) return e;
  const withEntries = [];
  for (const [i, l] of inv.lines.entries()) {
    const r = incomingEntries(l, l.topSize);
    if (r.error) return `بند ${i + 1} (${l.itemName}): ${r.error}`;
    withEntries.push({ itemId: l.itemId, entries: r.entries });
  }
  const dup = duplicateNo(withEntries);
  if (dup) return `رقم التوب ${dup} متكرر لنفس الصنف في الفاتورة`;
  return null;
}
// تكلفة المتر الفعلية للبند بعد الخصم الإجمالي (بتدخل في متوسط التكلفة)
// + نصيب المتر من مصاريف النقل (النقل ÷ أمتار الفاتورة كلها) = تكلفة المتر الحقيقية
export const transportPerMeter = (inv) => { const m = (inv.lines || []).reduce((s, l) => s + Number(l.qtyMeters || 0), 0); return m > 0 ? Number(inv.transport || 0) / m : 0; };
export const netCostPerMeter = (inv, l) => (l.qtyMeters ? r2((l.lineTotal * (inv.subtotal ? (inv.subtotal - inv.invoiceDiscount) / inv.subtotal : 1)) / l.qtyMeters + transportPerMeter(inv)) : 0);

export async function savePurchaseDraft(id, inv) {
  const e = validatePurchase(inv);
  if (e) throw new AppError(e);
  const r = id ? ref('purchaseInvoices', id) : ref('purchaseInvoices');
  if (id) { const old = await getOne('purchaseInvoices', id); if (old && old.status !== 'draft') throw new AppError('الفاتورة دي مرحّلة ومينفعش تتعدل كمسودة'); }
  const data = { ...inv, number: null, status: 'draft', userId: uid(), updatedAt: nowIso(), createdAt: inv.createdAt || nowIso() };
  setDoc(r, data);
  setDoc(ref('auditLog'), { userId: uid(), userEmail: auth.currentUser?.email || null, action: id ? 'update' : 'create', entity: 'purchaseInvoices', entityId: r.id, before: null, after: clean(data), at: nowIso() });
  return r.id;
}

// legacy: اختيار توبات لفواتير شراء من قبل نظام التوبات (مفيهاش أرقام التوبات اللي دخلت)
async function planLegacyPurchase(inv) {
  if (!inv.lines.some((l) => !l.created)) return [];
  return planOut(inv.lines.map((l) => (l.created ? { ...l, tops: 0, meters: 0, topNos: [] } : { ...l, topNos: [], cutFrom: '' })), inv.warehouseId);
}
async function readPurchaseReverse(tx, c, old, legacy = []) {
  if (hasReturns(old)) throw new AppError(`فاتورة الشراء ${old.number} عليها مرتجع. ألغي المرتجع الأول`);
  for (const [i, l] of old.lines.entries()) {
    await c.item(l.itemId); await c.stock(l.itemId, old.warehouseId);
    for (const e of l.created || []) await c.top(l.itemId, e.no);
    for (const pk of legacy[i] || []) await c.top(l.itemId, pk.no);
  }
  const pays = [];
  if (old.paymentId) { const p = await tx.get(ref('payments', old.paymentId)); if (p.exists() && p.data().status !== 'cancelled') pays.push(p); }
  return pays;
}
// عكس فاتورة شراء: التوبات اللي دخلت بيها لازم تكون لسه زي ما هي (keep: توبات بنفس الرقم والطول في التعديل — بتفضل زي ما هي)
function writePurchaseReverse(tx, c, old, oldId, pays, reason, legacy = [], keep = new Set()) {
  const label = `مينفعش تلغي/تعدّل فاتورة الشراء ${old.number}`;
  for (const [i, l] of old.lines.entries()) {
    const tops = [];
    if (l.created) {
      for (const e of l.created) {
        if (keep.has(`${l.itemId}__${e.no}__${r2(e.length)}`)) c.apply(l.itemId, old.warehouseId, -e.length);
        else c.cancelTop(l.itemId, e.no, e.length, old.warehouseId, label);
        tops.push({ no: e.no, m: e.length });
      }
    } else for (const pk of legacy[i] || []) { c.take(l.itemId, pk.no, pk.take, { wh: old.warehouseId, whole: pk.whole }); tops.push({ no: pk.no, m: pk.take }); }
    c.move({ date: today(), itemId: l.itemId, type: 'out', qtyInput: l.qtyInput, unitInput: l.unitInput, qtyMeters: -sumM(tops), costPerMeter: netCostPerMeter(old, l), refType: 'purchaseInvoiceCancel', refId: oldId, warehouseId: old.warehouseId, note: `إلغاء فاتورة شراء ${old.number}: ${reason}`, tops });
  }
  for (const p of pays) {
    const pd = p.data();
    tx.update(p.ref, { status: 'cancelled', cancelledAt: c.at, cancelReason: reason });
    tx.set(ref('cashMoves'), { date: today(), direction: 'in', amount: pd.amount, method: pd.method, accountId: accountOf(pd), category: 'reversal', refType: 'paymentCancel', refId: p.id, note: `عكس دفعة فاتورة شراء ${old.number}`, at: c.at, userId: uid() });
  }
  if (old.transport > 0 && old.transportBy === 'account') {
    tx.set(ref('cashMoves'), { date: today(), direction: 'in', amount: old.transport, method: old.transportMethod, accountId: old.transportAccount || old.transportMethod, category: 'reversal', refType: 'purchaseTransportCancel', refId: oldId, note: `عكس نقل فاتورة شراء ${old.number}`, at: c.at, userId: uid() });
  }
}
export async function postPurchase(draftId, inv, { replacesId = null, warehouses = [] } = {}) {
  requireOnline();
  const e = validatePurchase(inv);
  if (e) throw new AppError(e);
  const old0 = replacesId ? await getOne('purchaseInvoices', replacesId) : null;
  await ensureTops([...inv.lines.map((l) => [l.itemId, inv.warehouseId]), ...(old0 ? old0.lines.map((l) => [l.itemId, old0.warehouseId]) : [])]);
  const legacy = old0 ? await planLegacyPurchase(old0) : [];
  const entries = inv.lines.map((l) => incomingEntries(l, l.topSize).entries);
  return runTx(async (tx) => {
    const c = new StockCtx(tx);
    const num = await nextNumber(tx, 'purchaseInvoice');
    const invRef = draftId ? ref('purchaseInvoices', draftId) : ref('purchaseInvoices');
    if (draftId) { const d = await tx.get(invRef); if (d.exists() && d.data().status !== 'draft') throw new AppError('الفاتورة دي اترحّلت أو اتلغت قبل كده'); }
    let old = null, oldPays = [];
    if (replacesId) {
      const o = await tx.get(ref('purchaseInvoices', replacesId));
      if (!o.exists() || o.data().status !== 'posted') throw new AppError('الفاتورة الأصلية مش مرحّلة');
      old = o.data();
      if (old.warehouseId !== inv.warehouseId) throw new AppError('مينفعش تغيّر المخزن في تعديل فاتورة شراء. ألغيها واعمل فاتورة جديدة');
      oldPays = await readPurchaseReverse(tx, c, old, legacy);
    }
    for (const l of inv.lines) { await c.item(l.itemId); await c.stock(l.itemId, inv.warehouseId); }
    await c.counters();
    for (const [i, l] of inv.lines.entries()) for (const e of entries[i]) if (e.no) { await c.top(l.itemId, e.no); c.noteNo(e.no); }
    // في التعديل: توب بنفس الرقم والطول بيفضل زي ما هو (حتى لو اتباع منه) — كده تقدر تصلّح السعر بعد البيع
    const oldKeys = new Set(old ? old.lines.flatMap((l) => (l.created || []).map((e) => `${l.itemId}__${e.no}__${r2(e.length)}`)) : []);
    const keep = new Set();
    inv.lines.forEach((l, i) => entries[i].forEach((e) => { const k = `${l.itemId}__${e.no}__${r2(e.length)}`; if (e.no && oldKeys.has(k)) keep.add(k); }));
    if (old) writePurchaseReverse(tx, c, old, replacesId, oldPays, 'تعديل الفاتورة', legacy, keep);
    const created = [];
    for (const [i, l] of inv.lines.entries()) {
      const cpm = netCostPerMeter(inv, l);
      const tops = [];
      for (const e of entries[i]) {
        if (e.no && keep.has(`${l.itemId}__${e.no}__${r2(e.length)}`)) c.apply(l.itemId, inv.warehouseId, e.length, cpm);
        else c.create(l.itemId, e.no || (e.no = c.autoNo()), e.length, inv.warehouseId, { refType: 'purchaseInvoice', refId: invRef.id }, cpm);
        tops.push({ no: e.no, m: e.length });
      }
      created.push(tops.map((t) => ({ no: t.no, length: t.m })));
      c.move({ date: inv.date, itemId: l.itemId, type: 'in', qtyInput: l.qtyInput, unitInput: l.unitInput, qtyMeters: sumM(tops), costPerMeter: cpm, refType: 'purchaseInvoice', refId: invRef.id, warehouseId: inv.warehouseId, note: `فاتورة شراء ${num.n}`, tops });
    }
    let paymentId = null;
    if (inv.paid > 0) {
      const pRef = ref('payments'); paymentId = pRef.id;
      tx.set(pRef, { date: inv.date, partyType: 'supplier', partyId: inv.supplierId, amount: inv.paid, method: inv.payMethod, accountId: inv.payAccount || inv.payMethod, invoiceId: invRef.id, note: `دفعة مع فاتورة شراء ${num.n}`, status: 'active', at: c.at, userId: uid() });
      tx.set(ref('cashMoves'), { date: inv.date, direction: 'out', amount: inv.paid, method: inv.payMethod, accountId: inv.payAccount || inv.payMethod, category: 'purchases', refType: 'payment', refId: paymentId, note: `فاتورة شراء ${num.n}`, at: c.at, userId: uid() });
    }
    if (inv.transport > 0 && inv.transportBy === 'account') {
      tx.set(ref('cashMoves'), { date: inv.date, direction: 'out', amount: inv.transport, method: inv.transportMethod, accountId: inv.transportAccount || inv.transportMethod, category: 'transport', refType: 'purchaseTransport', refId: invRef.id, note: `نقل فاتورة شراء ${num.n} — ${inv.supplierName || ''}`, at: c.at, userId: uid() });
    }
    const data = { ...inv, lines: inv.lines.map((l, i) => ({ ...l, created: created[i], realCostPerMeter: netCostPerMeter(inv, l) })), number: num.n, status: 'posted', paymentId, postedAt: c.at, userId: uid(), updatedAt: c.at, replacesId: replacesId || null, createdAt: inv.createdAt || c.at };
    tx.set(invRef, data);
    num.write();
    if (old) {
      tx.update(ref('purchaseInvoices', replacesId), { status: 'cancelled', cancelledAt: c.at, cancelReason: `اتعدلت بالفاتورة ${num.n}`, replacedById: invRef.id });
      audit(tx, 'cancel', 'purchaseInvoices', replacesId, old, { status: 'cancelled', replacedById: invRef.id });
    }
    c.flush();
    audit(tx, 'post', 'purchaseInvoices', invRef.id, null, data);
    return { id: invRef.id, number: num.n };
  });
}

export async function cancelPurchase(id, reason, warehouses = []) {
  if (!reason) throw new AppError('اكتب سبب الإلغاء');
  const cur = await getOne('purchaseInvoices', id);
  if (!cur) throw new AppError('الفاتورة مش موجودة');
  if (cur.status === 'cancelled') throw new AppError('الفاتورة ملغية بالفعل');
  if (cur.status === 'draft') {
    setDoc(ref('purchaseInvoices', id), { status: 'cancelled', cancelledAt: nowIso(), cancelReason: reason }, { merge: true });
    setDoc(ref('auditLog'), { userId: uid(), userEmail: auth.currentUser?.email || null, action: 'cancel', entity: 'purchaseInvoices', entityId: id, before: { status: 'draft' }, after: { status: 'cancelled', reason }, at: nowIso() });
    return;
  }
  requireOnline();
  await ensureTops(cur.lines.map((l) => [l.itemId, cur.warehouseId]));
  const legacy = await planLegacyPurchase(cur);
  return runTx(async (tx) => {
    const c = new StockCtx(tx);
    const s0 = await tx.get(ref('purchaseInvoices', id));
    const old = s0.data();
    if (old.status !== 'posted') throw new AppError('الفاتورة اتغيرت حالتها، افتحها تاني');
    const pays = await readPurchaseReverse(tx, c, old, legacy);
    writePurchaseReverse(tx, c, old, id, pays, reason, legacy);
    tx.update(ref('purchaseInvoices', id), { status: 'cancelled', cancelledAt: c.at, cancelReason: reason });
    c.flush();
    audit(tx, 'cancel', 'purchaseInvoices', id, old, { status: 'cancelled', reason });
  });
}

// ---------- المرتجعات ----------
// kind: 'sale' (مرتجع من عميل: البضاعة ترجع المخزن والمبلغ يتخصم من حسابه)
//       'purchase' (مرتجع لمورد: البضاعة تطلع والمبلغ يتخصم من اللي عليّا له)
// المبلغ بنفس سعر الفاتورة: قيمة البند الصافية (بعد خصم البند والخصم الإجمالي والضريبة) ÷ أمتاره
const RET = {
  sale: { inv: 'salesInvoices', party: 'customer', key: 'customerId', name: 'customerName', counter: 'salesReturn', dir: 1 },
  purchase: { inv: 'purchaseInvoices', party: 'supplier', key: 'supplierId', name: 'supplierName', counter: 'purchaseReturn', dir: -1 },
};
export function lineNetValue(inv, l) {
  return inv.subtotal ? r2(l.lineTotal * inv.total / inv.subtotal) : 0;
}
// التوبات اللي خرجت في البند (بيع) أو دخلت بيه (شراء) — null لفواتير من قبل نظام التوبات
export const lineTops = (l) => (l.picks ? l.picks.map((p) => ({ no: String(p.no), take: Number(p.take), whole: !!p.whole })) : l.created ? l.created.map((e) => ({ no: String(e.no), take: Number(e.length), whole: true })) : null);
// المرتجع برقم التوب: q = { lineIndex, picks: [{no, meters}] } — أو للفواتير القديمة { lineIndex, tops, meters }
export function returnPreview(inv, reqLines) {
  const done = inv.returnedLines || [];
  return reqLines.map((q) => {
    const l = inv.lines[q.lineIndex];
    if (!l) return { ...q, error: 'بند مش موجود في الفاتورة' };
    const prev = done[q.lineIndex] || { qtyMeters: 0, amount: 0 };
    const src = lineTops(l);
    let qtyMeters, picks = null;
    if (src) {
      const merged = new Map();
      for (const p of q.picks || []) { const m = Number(p.meters) || 0; if (m) merged.set(String(p.no), r2((merged.get(String(p.no)) || 0) + m)); }
      if (!merged.size) return { ...q, error: `"${l.itemName}": اختار التوب واكتب الأمتار` };
      picks = [];
      for (const [no, m] of merged) {
        const sp = src.find((x) => x.no === no);
        if (!sp) return { ...q, error: `"${l.itemName}": التوب رقم ${no} مش في البند ده` };
        if (m < 0 || !isMax2Decimals(m)) return { ...q, error: `"${l.itemName}": أمتار التوب ${no} لازم رقم موجب بحد أقصى منزلتين` };
        const left = r2(sp.take - Number(prev.picks?.[no] || 0));
        if (m > left + 1e-9) return { ...q, error: `"${l.itemName}": التوب رقم ${no} المتاح للإرجاع منه ${fmtNum(left)} متر بس` };
        picks.push({ no, m });
      }
      qtyMeters = r2(picks.reduce((a, p) => a + p.m, 0));
    } else {
      const e = validateQtyInput(q.tops, q.meters);
      if (e) return { ...q, error: e };
      qtyMeters = toMeters(q.tops, q.meters, l.topSize);
    }
    const remainingMeters = r2(l.qtyMeters - prev.qtyMeters);
    if (qtyMeters > remainingMeters + 1e-9) return { ...q, qtyMeters, error: `المرتجع من "${l.itemName}" أكبر من المتبقي في الفاتورة: المتبقي ${formatQty(remainingMeters, l.topSize)}` };
    const value = lineNetValue(inv, l);
    const amount = Math.abs(qtyMeters - remainingMeters) < 0.005 ? r2(value - prev.amount) : r2(qtyMeters * value / l.qtyMeters);
    return { ...q, itemId: l.itemId, itemName: l.itemName, topSize: l.topSize, qtyMeters, amount, picks };
  });
}
const addPicksMap = (map = {}, picks = [], sign = 1) => { const o = { ...map }; for (const p of picks) { o[p.no] = r2((o[p.no] || 0) + sign * p.m); if (Math.abs(o[p.no]) < 0.005) delete o[p.no]; } return o; };
export async function createReturn({ kind, invoiceId, date, reason, lines, warehouses = [] }) {
  requireOnline();
  const K = RET[kind];
  if (!K) throw new AppError('نوع مرتجع غير معروف');
  if (!reason) throw new AppError('اكتب سبب المرتجع');
  if (!date) throw new AppError('اختار تاريخ المرتجع');
  const req = lines.filter((l) => (l.picks || []).some((p) => Number(p.meters)) || Number(l.tops) || Number(l.meters));
  if (!req.length) throw new AppError('اكتب كمية المرتجع لبند واحد على الأقل');
  const cur = await getOne(K.inv, invoiceId);
  if (!cur) throw new AppError('الفاتورة مش موجودة');
  await ensureTops(cur.lines.map((l) => [l.itemId, cur.warehouseId]));
  // مرتجع لمورد من فاتورة قديمة (من غير أرقام): بنختار التوبات تلقائي
  const pv0 = returnPreview(cur, req);
  const bad0 = pv0.find((x) => x.error);
  if (bad0) throw new AppError(bad0.error);
  const legacy = new Map();
  if (kind === 'purchase') {
    const lg = pv0.filter((x) => !x.picks);
    if (lg.length) {
      const plans = await planOut(lg.map((x) => ({ itemId: x.itemId, itemName: x.itemName, topSize: x.topSize, tops: Number(x.tops) || 0, meters: Number(x.meters) || 0, topNos: [] })), cur.warehouseId);
      lg.forEach((x, k) => legacy.set(x.lineIndex, plans[k]));
    }
  }
  return runTx(async (tx) => {
    const c = new StockCtx(tx);
    const num = await nextNumber(tx, K.counter);
    const invRef = ref(K.inv, invoiceId);
    const s0 = await tx.get(invRef);
    if (!s0.exists()) throw new AppError('الفاتورة مش موجودة');
    const inv = s0.data();
    if (inv.status !== 'posted') throw new AppError('المرتجع بيتعمل من فاتورة مرحّلة بس');
    if (date < inv.date) throw new AppError(`تاريخ المرتجع قبل تاريخ الفاتورة (${inv.date})`);
    const prev = returnPreview(inv, req);
    const bad = prev.find((x) => x.error);
    if (bad) throw new AppError(bad.error);
    for (const x of prev) {
      await c.item(x.itemId); await c.stock(x.itemId, inv.warehouseId);
      for (const p of x.picks || []) await c.top(x.itemId, p.no);
      for (const pk of legacy.get(x.lineIndex) || []) await c.top(x.itemId, pk.no);
    }
    if (kind === 'sale' && prev.some((x) => !x.picks)) await c.counters();
    const rRef = ref('returns');
    const returned = [...(inv.returnedLines || [])];
    while (returned.length < inv.lines.length) returned.push({ qtyMeters: 0, amount: 0 });
    const outLines = [];
    for (const x of prev) {
      const l = inv.lines[x.lineIndex];
      const cost = kind === 'sale' ? Number(c.items.get(x.itemId).avgCostPerMeter || 0) : netCostPerMeter(inv, l);
      const rows = [];
      if (kind === 'sale') {
        // البضاعة بترجع لنفس التوب برقمه
        if (x.picks) for (const p of x.picks) rows.push({ wh: c.give(x.itemId, p.no, p.m, inv.warehouseId), no: p.no, m: p.m });
        else for (const len of legacyLens({ tops: x.tops, meters: x.meters, topSize: l.topSize })) { const no = c.autoNo(); c.create(x.itemId, no, len, inv.warehouseId, { refType: 'salesReturn', refId: rRef.id }); rows.push({ wh: inv.warehouseId, no, m: len }); }
      } else {
        const src = x.picks || (legacy.get(x.lineIndex) || []).map((pk) => ({ no: pk.no, m: pk.take }));
        for (const p of src) rows.push({ wh: c.take(x.itemId, p.no, p.m), no: p.no, m: p.m });
      }
      for (const [wh, tops] of groupByWh(rows)) {
        c.move({ date, itemId: x.itemId, type: 'return', qtyInput: sumM(tops), unitInput: 'meter', qtyMeters: K.dir * sumM(tops), costPerMeter: cost, refType: kind === 'sale' ? 'salesReturn' : 'purchaseReturn', refId: rRef.id, warehouseId: wh, note: `مرتجع ${num.n} من فاتورة ${inv.number}: ${reason}`, tops });
      }
      const picks = rows.map((r) => ({ no: r.no, m: r.m }));
      const r0 = returned[x.lineIndex] || { qtyMeters: 0, amount: 0 };
      returned[x.lineIndex] = { qtyMeters: r2(r0.qtyMeters + x.qtyMeters), amount: r2(r0.amount + x.amount), ...(x.picks ? { picks: addPicksMap(r0.picks, picks) } : {}) };
      outLines.push({ lineIndex: x.lineIndex, itemId: x.itemId, itemName: x.itemName, topSize: x.topSize, tops: Number(x.tops) || 0, meters: Number(x.meters) || 0, qtyMeters: x.qtyMeters, amount: x.amount, picks, byNumber: !!x.picks });
    }
    const amount = r2(prev.reduce((s1, x) => s1 + x.amount, 0));
    const data = { number: num.n, kind, date, partyType: K.party, partyId: inv[K.key], partyName: inv[K.name], invoiceId, invoiceNumber: inv.number, warehouseId: inv.warehouseId,
      lines: outLines, amount, reason, status: 'active', at: c.at, userId: uid() };
    tx.set(rRef, data);
    tx.update(invRef, { returnedLines: returned });
    num.write();
    c.flush();
    audit(tx, 'create', 'returns', rRef.id, null, data);
    return { id: rRef.id, number: num.n, amount };
  });
}
export async function cancelReturn(id, reason, warehouses = []) {
  requireOnline();
  if (!reason) throw new AppError('اكتب سبب إلغاء المرتجع');
  const cur = await getOne('returns', id);
  if (!cur) throw new AppError('المرتجع مش موجود');
  await ensureTops(cur.lines.map((x) => [x.itemId, cur.warehouseId]));
  // مرتجعات من قبل نظام التوبات (مفيهاش أرقام)
  const legacy = new Map();
  const lg = cur.lines.filter((x) => !x.picks);
  if (lg.length && cur.kind === 'sale') {
    const plans = await planOut(lg.map((x) => ({ itemId: x.itemId, itemName: x.itemName, topSize: x.topSize, tops: 0, meters: x.qtyMeters, topNos: [] })), cur.warehouseId);
    lg.forEach((x, k) => legacy.set(x.lineIndex, plans[k].map((pk) => ({ no: pk.no, m: pk.take }))));
  }
  return runTx(async (tx) => {
    const c = new StockCtx(tx);
    const rRef = ref('returns', id);
    const s0 = await tx.get(rRef);
    if (!s0.exists()) throw new AppError('المرتجع مش موجود');
    const r = s0.data();
    if (r.status === 'cancelled') throw new AppError('المرتجع ملغي بالفعل');
    const K = RET[r.kind];
    const invRef = ref(K.inv, r.invoiceId);
    const inv = (await tx.get(invRef)).data();
    for (const x of r.lines) {
      await c.item(x.itemId); await c.stock(x.itemId, r.warehouseId);
      for (const p of x.picks || legacy.get(x.lineIndex) || []) await c.top(x.itemId, p.no);
    }
    if (r.kind === 'purchase' && r.lines.some((x) => !x.picks)) await c.counters();
    const returned = [...(inv.returnedLines || [])];
    for (const x of r.lines) {
      const rows = [];
      if (K.dir > 0) { // إلغاء مرتجع بيع = البضاعة تطلع تاني من نفس التوبات
        for (const p of x.picks || legacy.get(x.lineIndex) || []) {
          try { rows.push({ wh: c.take(x.itemId, p.no, p.m), no: p.no, m: p.m }); } catch (e) {
            throw new AppError(`مينفعش تلغي المرتجع ${r.number}: التوب رقم ${p.no} من "${x.itemName}" اتباع منه تاني بعد المرتجع. المتاح فيه أقل من ${fmtNum(p.m)} متر`);
          }
        }
      } else if (x.picks) for (const p of x.picks) rows.push({ wh: c.give(x.itemId, p.no, p.m, r.warehouseId), no: p.no, m: p.m });
      else for (const len of legacyLens({ tops: 0, meters: x.qtyMeters })) { const no = c.autoNo(); c.create(x.itemId, no, len, r.warehouseId, { refType: 'returnCancel', refId: id }); rows.push({ wh: r.warehouseId, no, m: len }); }
      for (const [wh, tops] of groupByWh(rows)) {
        c.move({ date: today(), itemId: x.itemId, type: 'return', qtyInput: sumM(tops), unitInput: 'meter', qtyMeters: -K.dir * sumM(tops), costPerMeter: Number(c.items.get(x.itemId).avgCostPerMeter || 0), refType: 'returnCancel', refId: id, warehouseId: wh, note: `إلغاء مرتجع ${r.number}: ${reason}`, tops });
      }
      const r0 = returned[x.lineIndex];
      returned[x.lineIndex] = { qtyMeters: r2(r0.qtyMeters - x.qtyMeters), amount: r2(r0.amount - x.amount), ...(r0.picks ? { picks: addPicksMap(r0.picks, x.byNumber ? x.picks : [], -1) } : {}) };
    }
    tx.update(rRef, { status: 'cancelled', cancelledAt: c.at, cancelReason: reason });
    tx.update(invRef, { returnedLines: returned });
    c.flush();
    audit(tx, 'cancel', 'returns', id, r, { status: 'cancelled', reason });
  });
}

// ---------- الخزنة ----------
export async function addCashMove({ direction, amount, method, accountId, category, date, note }) {
  accountId = accountId || method;
  requireOnline();
  const a = checkAmount(amount);
  if (!['in', 'out'].includes(direction)) throw new AppError('اختار داخل ولا خارج');
  if (!methodOk(method)) throw new AppError('اختار طريقة الدفع');
  if (!date) throw new AppError('اختار التاريخ');
  if (!note) throw new AppError('اكتب بيان الحركة (مثلاً: إيداع من صاحب المحل)');
  return runTx(async (tx) => {
    const r = ref('cashMoves');
    const data = { date, direction, amount: a, method, accountId, category: category || 'manual', refType: 'manual', refId: null, note, status: 'active', at: nowIso(), userId: uid() };
    tx.set(r, data);
    audit(tx, 'create', 'cashMoves', r.id, null, data);
    return r.id;
  });
}
export async function cancelCashMove(id, reason) {
  requireOnline();
  if (!reason) throw new AppError('اكتب سبب الإلغاء');
  return runTx(async (tx) => {
    const r = ref('cashMoves', id);
    const s0 = await tx.get(r);
    if (!s0.exists()) throw new AppError('الحركة مش موجودة');
    const m = s0.data();
    if (m.refType !== 'manual') throw new AppError('الحركة دي جاية من مستند (فاتورة/دفعة/مصروف). ألغي المستند نفسه');
    if (m.status === 'cancelled') throw new AppError('الحركة ملغية بالفعل');
    const at = nowIso();
    tx.update(r, { status: 'cancelled', cancelledAt: at, cancelReason: reason });
    tx.set(ref('cashMoves'), { date: today(), direction: m.direction === 'in' ? 'out' : 'in', amount: m.amount, method: m.method, accountId: accountOf(m), category: 'reversal', refType: 'cashMoveCancel', refId: id, note: `إلغاء حركة: ${m.note} (${reason})`, at, userId: uid() });
    audit(tx, 'cancel', 'cashMoves', id, m, { status: 'cancelled', reason });
  });
}

// ---------- المصاريف ----------
// بنود المصاريف حرة: القايمة المقترحة من الإعدادات (lib/lists.js)، وتقدر تكتب بند جديد
export async function addExpense({ category, amount, method, accountId, date, note }) {
  accountId = accountId || method;
  requireOnline();
  const a = checkAmount(amount);
  category = String(category || '').trim();
  if (!category) throw new AppError('اختار بند المصروف أو اكتب بند جديد');
  if (category.length > 40) throw new AppError('اسم البند طويل (40 حرف بالكتير)');
  if (!methodOk(method)) throw new AppError('اختار طريقة الدفع');
  if (!date) throw new AppError('اختار التاريخ');
  return runTx(async (tx) => {
    const r = ref('expenses'), at = nowIso();
    const data = { date, category, amount: a, method, accountId, note: note || '', status: 'active', at, userId: uid() };
    tx.set(r, data);
    tx.set(ref('cashMoves'), { date, direction: 'out', amount: a, method, accountId, category: 'expense', refType: 'expense', refId: r.id, note: `مصروف ${category}${note ? `: ${note}` : ''}`, at, userId: uid() });
    audit(tx, 'create', 'expenses', r.id, null, data);
    return r.id;
  });
}
export async function cancelExpense(id, reason) {
  requireOnline();
  if (!reason) throw new AppError('اكتب سبب الإلغاء');
  return runTx(async (tx) => {
    const r = ref('expenses', id);
    const s0 = await tx.get(r);
    if (!s0.exists()) throw new AppError('المصروف مش موجود');
    const x = s0.data();
    if (x.status === 'cancelled') throw new AppError('المصروف ملغي بالفعل');
    const at = nowIso();
    tx.update(r, { status: 'cancelled', cancelledAt: at, cancelReason: reason });
    tx.set(ref('cashMoves'), { date: today(), direction: 'in', amount: x.amount, method: x.method, accountId: accountOf(x), category: 'reversal', refType: 'expenseCancel', refId: id, note: `إلغاء مصروف ${x.category}: ${reason}`, at, userId: uid() });
    audit(tx, 'cancel', 'expenses', id, x, { status: 'cancelled', reason });
  });
}

// ---------- تذكير العملاء بالواتساب ----------
export async function listReminders() { return listAll('reminders'); }
// بيتسجل بعد ما يتفتح الشات: مين اتفكّر امتى وبكام (عشان الشاشة تعدّي عليه لحد المدة اللي في الإعدادات)
export async function addReminder({ customerId, customerName, balance, overdue, phone }) {
  const r = ref('reminders');
  const data = { date: today(), customerId, customerName, balance: r2(balance), overdue: r2(overdue), phone: phone || '', at: nowIso(), userId: uid() };
  setDoc(r, data);
  setDoc(ref('auditLog'), { userId: uid(), userEmail: auth.currentUser?.email || null, action: 'whatsapp', entity: 'reminders', entityId: r.id, before: null, after: data, at: nowIso() });
  return { id: r.id, ...data };
}

// ملخص الخزنة لفترة: لكل طريقة داخل/خارج/صافي، وصافي الكاش لوحده، ورصيد كل حساب آخر يوم `to`
export function cashSummary(moves, from, to, accounts = accountsList()) {
  const inRange = moves.filter((m) => (!from || m.date >= from) && (!to || m.date <= to));
  const by = Object.fromEntries(METHODS.map((k) => [k, { in: 0, out: 0 }]));
  for (const m of inRange) by[m.method][m.direction] += Math.round(m.amount * 100);
  const res = { byMethod: {}, totalIn: 0, totalOut: 0 };
  for (const k of METHODS) {
    res.byMethod[k] = { in: by[k].in / 100, out: by[k].out / 100, net: (by[k].in - by[k].out) / 100 };
    res.totalIn += by[k].in; res.totalOut += by[k].out;
  }
  res.totalIn /= 100; res.totalOut /= 100;
  res.netCash = res.byMethod.cash.net;
  res.balances = accountBalances(accounts, moves, to);
  const cashAcc = accounts.filter((x) => x.type === 'cash');
  res.cashBalance = cashAcc.reduce((t, x) => t + Math.round(res.balances.get(x.id) * 100), 0) / 100;
  // حركة حسابات الكاش في الفترة (داخل − خارج) ورصيدها أول الفترة: الرصيد آخر الفترة = البداية + الحركة
  const cashFrom = new Map(cashAcc.map((x) => [x.id, x.openingDate || '']));
  let mv = 0;
  for (const m of inRange) { const id = accountOf(m); if (cashFrom.has(id) && m.date >= cashFrom.get(id)) mv += (m.direction === 'in' ? 1 : -1) * Math.round(m.amount * 100); }
  res.cashMove = mv / 100;
  res.cashStart = (Math.round(res.cashBalance * 100) - mv) / 100;
  res.moves = inRange;
  return res;
}

// ---------- الحسابات (كاش / فودافون كاش / بنك …) ----------
export async function listAccounts() { return accountsList(await listAll('accounts')); }
// حساب جديد أو تعديل اسم/رصيد افتتاحي/إيقاف. الحساب الأساسي لكل نوع ليه id = النوع.
export async function saveAccount(id, { name, type, opening, openingDate, active }) {
  requireOnline();
  name = String(name || '').trim();
  if (!name) throw new AppError('اكتب اسم الحساب');
  const o = Number(opening || 0);
  if (!Number.isFinite(o)) throw new AppError('الرصيد الافتتاحي لازم يكون رقم');
  if (Math.abs(r2(o) - o) > 1e-9) throw new AppError('الرصيد الافتتاحي بحد أقصى منزلتين عشريتين (قروش)');
  if (o !== 0 && !openingDate) throw new AppError('اختار تاريخ الرصيد الافتتاحي');
  if (openingDate && openingDate > today()) throw new AppError('تاريخ الرصيد الافتتاحي مينفعش يكون بعد النهارده');
  const [stored, moves] = await Promise.all([listAll('accounts'), listAll('cashMoves')]);
  const all = accountsList(stored);
  const old = id ? all.find((a) => a.id === id) : null;
  if (id && !old) throw new AppError('الحساب مش موجود');
  if (!old && !isType(type)) throw new AppError('اختار نوع الحساب');
  if (all.some((a) => a.id !== id && a.name === name)) throw new AppError(`فيه حساب تاني اسمه "${name}"`);
  if (old && active === false && old.active !== false) {
    if (id === 'cash') throw new AppError('حساب الكاش الأساسي مينفعش يتوقف');
    const bal = accountBalances(all, moves, '').get(id);
    if (bal !== 0) throw new AppError(`رصيد الحساب ${fmtNum(bal)} ج. حوّله لحساب تاني الأول وبعدين وقّفه`);
  }
  const r = id ? ref('accounts', id) : ref('accounts');
  const data = { name, type: old ? old.type : type, opening: r2(o), openingDate: openingDate || '', active: active !== false, at: nowIso(), userId: uid() };
  return runTx(async (tx) => {
    const s0 = await tx.get(r);
    tx.set(r, data);
    audit(tx, s0.exists() ? 'update' : 'create', 'accounts', r.id, s0.exists() ? s0.data() : (old ? { name: old.name, type: old.type, opening: 0, openingDate: '', active: true } : null), data);
    return r.id;
  });
}

// ---------- التحويل بين الحسابات ----------
// تحويل أكبر من رصيد الحساب: بيترفض، والمدير بس يقدر يتجاوز بسبب
export class BalanceError extends AppError {
  constructor(msg, canOverride) {
    super(`${msg}${canOverride ? '' : '\nالمدير بس يقدر يحوّل أكتر من الرصيد'}`);
    this.canOverride = canOverride; this.overridable = true;
  }
}
export async function addTransfer({ fromId, toId, amount, date, note }, { override } = {}) {
  requireOnline();
  const a = checkAmount(amount);
  if (!fromId || !toId) throw new AppError('اختار الحساب اللي هتحوّل منه واللي هتحوّل له');
  if (fromId === toId) throw new AppError('مينفعش تحوّل من الحساب لنفسه');
  if (!date) throw new AppError('اختار التاريخ');
  if (date > today()) throw new AppError('تاريخ التحويل مينفعش يكون بعد النهارده');
  const all = await listAccounts();
  const from = all.find((x) => x.id === fromId), to = all.find((x) => x.id === toId);
  if (!from || !to) throw new AppError('الحساب مش موجود');
  if (from.active === false || to.active === false) throw new AppError('الحساب ده متوقف');
  const avail = accountBalances(all, await listAll('cashMoves'), date).get(fromId);
  let ov = null;
  if (a > avail + 1e-9) {
    const mgr = me.role === 'manager';
    if (!override) throw new BalanceError(`المبلغ ${fmtNum(a)} أكبر من رصيد "${from.name}" (${fmtNum(avail)} ج آخر يوم ${date})`, mgr);
    if (!mgr) throw new AppError('المدير بس يقدر يحوّل أكتر من الرصيد');
    if (!override.reason) throw new AppError('اكتب سبب التجاوز');
    ov = { reason: override.reason, balance: avail, by: auth.currentUser?.email || null };
  }
  return runTx(async (tx) => {
    const r = ref('transfers'), at = nowIso();
    const data = { date, fromId, fromName: from.name, toId, toName: to.name, amount: a, note: note || '', status: 'active', at, userId: uid(), ...(ov ? { balanceOverride: ov } : {}) };
    tx.set(r, data);
    if (ov) audit(tx, 'override', 'transfers', r.id, null, { kind: 'balance', amount: a, from: from.name, ...ov });
    const label = `تحويل من ${from.name} لـ ${to.name}${note ? `: ${note}` : ''}`;
    tx.set(ref('cashMoves'), { date, direction: 'out', amount: a, method: from.type, accountId: from.id, category: 'transfer', refType: 'transfer', refId: r.id, note: label, at, userId: uid() });
    tx.set(ref('cashMoves'), { date, direction: 'in', amount: a, method: to.type, accountId: to.id, category: 'transfer', refType: 'transfer', refId: r.id, note: label, at, userId: uid() });
    audit(tx, 'create', 'transfers', r.id, null, data);
    return r.id;
  });
}
export async function cancelTransfer(id, reason) {
  requireOnline();
  if (!reason) throw new AppError('اكتب سبب الإلغاء');
  const all = await listAccounts();
  return runTx(async (tx) => {
    const r = ref('transfers', id);
    const s0 = await tx.get(r);
    if (!s0.exists()) throw new AppError('التحويل مش موجود');
    const t = s0.data();
    if (t.status === 'cancelled') throw new AppError('التحويل ملغي بالفعل');
    const type = (aid) => (all.find((x) => x.id === aid) || { type: aid }).type;
    const at = nowIso(), label = `إلغاء تحويل من ${t.fromName} لـ ${t.toName}: ${reason}`;
    tx.update(r, { status: 'cancelled', cancelledAt: at, cancelReason: reason });
    tx.set(ref('cashMoves'), { date: today(), direction: 'in', amount: t.amount, method: type(t.fromId), accountId: t.fromId, category: 'reversal', refType: 'transferCancel', refId: id, note: label, at, userId: uid() });
    tx.set(ref('cashMoves'), { date: today(), direction: 'out', amount: t.amount, method: type(t.toId), accountId: t.toId, category: 'reversal', refType: 'transferCancel', refId: id, note: label, at, userId: uid() });
    audit(tx, 'cancel', 'transfers', id, t, { status: 'cancelled', reason });
  });
}

// ---------- قيود يدوية على حساب عميل أو مورد (شيك راجع، خصم، تعويض …) ----------
// effect: +1 بيزوّد الرصيد (العميل: عليه أكتر · المورد: علينا له أكتر)، −1 بيقلّله. من غير حركة فلوس.
export const BOUNCED = 'شيك راجع';
// cashOut (للشيك الراجع اللي بيزوّد الرصيد بس): { paymentId } = الدفعة الأصلية (المبلغ لازم يساويها والفلوس تتعكس من نفس حسابها)،
// أو { method, accountId } = حساب تختاره. العميل: الفلوس بتخرج من الحساب · المورد: الفلوس بترجع للحساب. null = الخزنة مش بتتأثر.
export async function addAdjustment({ partyType, partyId, effect, kind, amount, date, reason, cashOut = null }) {
  requireOnline();
  const P = PARTY[partyType];
  if (!P) throw new AppError('نوع الحساب غير معروف');
  if (partyType === 'customer' && partyId === 'cash') throw new AppError('العميل النقدي مفيش عليه حساب');
  if (effect !== 1 && effect !== -1) throw new AppError('اختار القيد بيزوّد الرصيد ولا بيقلّله');
  kind = String(kind || '').trim();
  if (!kind) throw new AppError('اختار نوع القيد');
  const a = checkAmount(amount);
  if (!date) throw new AppError('اختار التاريخ');
  if (date > today()) throw new AppError('التاريخ مينفعش يكون بعد النهارده');
  reason = String(reason || '').trim();
  if (!reason) throw new AppError('اكتب سبب القيد (إلزامي)');
  if (cashOut && !(kind === BOUNCED && effect === 1)) throw new AppError('حركة الخزنة مع القيد للشيك الراجع اللي بيزوّد الرصيد بس');
  if (cashOut && !cashOut.paymentId && !methodOk(cashOut.method)) throw new AppError('اختار الحساب اللي الفلوس هتتعكس منه');
  const sup = partyType === 'supplier';
  // الاستنا على المزامنة برّه الترانزاكشن (عشان الترانزاكشن ميفضلش مفتوح)، وجوّه بنقرا من السيرفر مباشرة
  await Promise.all([P.coll, P.inv, 'payments', 'returns', 'adjustments'].map(settle));
  return runTx(async (tx) => {
    // كل القراءات الأول. الرصيد قبل بيتحسب هنا جوّه الترانزاكشن من السيرفر؛ وأي قيد/إيصال/فاتورة في نفس اللحظة
    // بيكتب في meta/counters اللي قريناه هنا، فالترانزاكشن بتتعاد وبيتحسب الرصيد من جديد
    const counterRef = ref('meta', 'counters');
    const counter = await tx.get(counterRef);
    const ps = await tx.get(ref(P.coll, partyId));
    if (!ps.exists()) throw new AppError('الحساب مش موجود');
    let pay = null;
    if (cashOut?.paymentId) {
      const s1 = await tx.get(ref('payments', cashOut.paymentId));
      if (!s1.exists()) throw new AppError('الدفعة الأصلية مش موجودة');
      pay = { id: s1.id, ...s1.data() };
      if (pay.partyId !== partyId || pay.partyType !== partyType) throw new AppError('الدفعة دي مش على الحساب ده');
      if (pay.status === 'cancelled') throw new AppError('الدفعة دي ملغية بالفعل');
      if (pay.bouncedBy) throw new AppError('الدفعة دي متسجل عليها شيك راجع قبل كده');
      if (Math.abs(pay.amount - a) > 0.004) throw new AppError(`مبلغ الشيك الراجع لازم يساوي الدفعة الأصلية (${fmtNum(pay.amount)})`);
    }
    const before = balanceOf((await partyData(partyType, partyId, true)).entries);
    const number = Number(counter.exists() ? counter.data().adjustment || 0 : 0) + 1;
    const r = ref('adjustments'), at = nowIso();
    const money = cashOut ? (pay ? { method: pay.method, accountId: accountOf(pay) } : { method: cashOut.method, accountId: cashOut.accountId || cashOut.method }) : null;
    const data = { partyType, partyId, partyName: ps.data().name, effect, kind, amount: a, date, reason, number, balanceBefore: before, balanceAfter: r2(before + effect * a),
      cash: money ? { ...money, direction: sup ? 'in' : 'out', paymentId: pay?.id || null, receiptNo: pay?.receiptNo || null } : null, status: 'active', at, userId: uid() };
    tx.set(r, data);
    if (money) tx.set(ref('cashMoves'), { date, direction: data.cash.direction, amount: a, method: money.method, accountId: money.accountId, category: 'bounced', refType: 'adjustment', refId: r.id, note: `شيك راجع — ${ps.data().name}${pay?.receiptNo ? ` (${sup ? 'سند صرف' : 'إيصال'} ${pay.receiptNo})` : ''}: ${reason}`, at, userId: uid() });
    if (pay) tx.update(ref('payments', pay.id), { bouncedBy: r.id });
    tx.set(counterRef, { adjustment: number }, { merge: true });
    audit(tx, 'create', 'adjustments', r.id, null, data);
    return { id: r.id, ...data };
  });
}
export async function cancelAdjustment(id, reason) {
  requireOnline();
  reason = String(reason || '').trim();
  if (!reason) throw new AppError('اكتب سبب الإلغاء');
  return runTx(async (tx) => {
    const r = ref('adjustments', id);
    const s0 = await tx.get(r);
    if (!s0.exists()) throw new AppError('القيد مش موجود');
    const x = s0.data();
    if (x.status === 'cancelled') throw new AppError('القيد ملغي بالفعل');
    const at = nowIso();
    tx.update(r, { status: 'cancelled', cancelledAt: at, cancelReason: reason });
    if (x.cash) {
      tx.set(ref('cashMoves'), { date: today(), direction: x.cash.direction === 'in' ? 'out' : 'in', amount: x.amount, method: x.cash.method, accountId: x.cash.accountId, category: 'reversal', refType: 'adjustmentCancel', refId: id, note: `إلغاء قيد شيك راجع ${x.number} — ${x.partyName}: ${reason}`, at, userId: uid() });
      if (x.cash.paymentId) tx.update(ref('payments', x.cash.paymentId), { bouncedBy: null });
    }
    audit(tx, 'cancel', 'adjustments', id, x, { status: 'cancelled', reason });
  });
}

// ---------- الحساب السريع (ناس مش عملاء ولا موردين) ----------
// person: { id } لشخص موجود، أو { name, phone } لشخص جديد (بيتعمل في نفس العملية)
// stock (اختياري في بعنا/اشترينا): { itemId, warehouseId, tops, meters } — البيع بيخصم توبات من المخزن، والشرا بيدخل توبات جديدة بتكلفة = المبلغ ÷ الأمتار
export async function addQuickEntry({ type, person, amount, paid, accountId, method, date, note, stock = null }) {
  requireOnline();
  const typeName = quickTypeName(type);
  if (!['sold', 'bought', 'in', 'out'].includes(type)) throw new AppError('اختار نوع العملية');
  const a = checkAmount(amount);
  const deal = hasDeal(type);
  const pd = deal ? Number(paid || 0) : 0;
  if (deal) {
    if (!Number.isFinite(pd) || pd < 0) throw new AppError('المدفوع دلوقتي لازم يكون رقم من 0 وطالع');
    if (Math.abs(r2(pd) - pd) > 1e-9) throw new AppError('المدفوع بحد أقصى منزلتين عشريتين (قروش)');
    if (pd > a + 1e-9) throw new AppError(`المدفوع (${fmtNum(pd)}) أكبر من المبلغ (${fmtNum(a)})`);
    if (!note) throw new AppError(type === 'sold' ? 'اكتب بعنا إيه' : 'اكتب اشترينا إيه');
  }
  if (!date) throw new AppError('اختار التاريخ');
  if (date > today()) throw new AppError('التاريخ مينفعش يكون بعد النهارده');
  const money = cashOf(type, a, pd);
  if (money.amount && !methodOk(method)) throw new AppError('اختار الحساب');
  let st = null, picks = null, inc = null, item0 = null;
  if (stock && stock.itemId) {
    if (!deal) throw new AppError('الصنف بيتربط مع "بعنا لـ" و"اشترينا من" بس');
    if (!stock.warehouseId) throw new AppError('اختار المخزن');
    const e0 = validateQtyInput(stock.tops, stock.meters);
    if (e0) throw new AppError(e0);
    item0 = await getOne('items', stock.itemId);
    if (!item0) throw new AppError('صنف مش موجود');
    await ensureTops([[stock.itemId, stock.warehouseId]]);
    if (type === 'sold') [picks] = await planOut([{ itemId: stock.itemId, itemName: item0.name, topSize: item0.topSize, tops: Number(stock.tops) || 0, meters: Number(stock.meters) || 0, topNos: [], cutFrom: '' }], stock.warehouseId);
    else { inc = incomingEntries({ tops: Number(stock.tops) || 0, meters: Number(stock.meters) || 0 }, item0.topSize); if (inc.error) throw new AppError(inc.error); }
    st = { itemId: stock.itemId, itemName: item0.name, itemCode: item0.code || '', warehouseId: stock.warehouseId, inputTops: Number(stock.tops) || 0, inputMeters: Number(stock.meters) || 0 };
  }
  let personId = person?.id || null, newPerson = null;
  if (!personId) {
    const name = String(person?.name || '').trim();
    if (!name) throw new AppError('اكتب اسم الشخص');
    const people = await listAll('quickPeople');
    const same = people.find((x) => x.name === name);
    if (same) personId = same.id; else newPerson = { name, phone: String(person?.phone || '').trim(), note: '', at: nowIso(), userId: uid() };
  }
  return runTx(async (tx) => {
    let pName;
    const c = st ? new StockCtx(tx) : null;
    if (c) {
      await c.item(st.itemId); await c.stock(st.itemId, st.warehouseId);
      if (picks) for (const pk of picks) await c.top(st.itemId, pk.no);
      else await c.counters();
    }
    if (newPerson) {
      const pr = ref('quickPeople'); personId = pr.id; pName = newPerson.name;
      tx.set(pr, newPerson);
      audit(tx, 'create', 'quickPeople', pr.id, null, newPerson);
    } else {
      const ps = await tx.get(ref('quickPeople', personId));
      if (!ps.exists()) throw new AppError('الشخص مش موجود');
      pName = ps.data().name;
    }
    const r = ref('quickEntries'), at = nowIso();
    let stockData = null;
    if (c) {
      const it = c.items.get(st.itemId);
      const base = { date, itemId: st.itemId, refType: 'quick', refId: r.id, warehouseId: st.warehouseId, note: `${quickTypeName(type)} ${pName}${note ? `: ${note}` : ''}` };
      let tops;
      if (picks) {
        tops = picks.map((pk) => ({ no: pk.no, m: pk.take }));
        for (const pk of picks) c.take(st.itemId, pk.no, pk.take, { wh: st.warehouseId, whole: pk.whole });
        c.move({ ...base, type: 'out', qtyInput: sumM(tops), unitInput: 'meter', qtyMeters: -sumM(tops), costPerMeter: Number(it.avgCostPerMeter || 0) });
      } else {
        tops = inc.entries.map((e) => ({ no: c.autoNo(), m: e.length }));
        const cost = r2(a / sumM(tops));
        for (const t of tops) c.create(st.itemId, t.no, t.m, st.warehouseId, { refType: 'quick', refId: r.id }, cost);
        c.move({ ...base, type: 'in', qtyInput: sumM(tops), unitInput: 'meter', qtyMeters: sumM(tops), costPerMeter: cost });
      }
      c.moves[c.moves.length - 1].tops = tops;
      c.moves[c.moves.length - 1].topKeys = tops.map((t) => topId(st.itemId, t.no));
      c.flush();
      stockData = { ...st, qtyMeters: sumM(tops), tops };
    }
    const data = { date, type, personId, personName: pName, amount: a, paid: deal ? r2(pd) : null, effect: effectOf(type, a, pd), method: money.amount ? method : null, accountId: money.amount ? (accountId || method) : null, note: note || '', stock: stockData, status: 'active', at, userId: uid() };
    tx.set(r, data);
    if (money.amount) tx.set(ref('cashMoves'), { date, direction: money.direction, amount: money.amount, method, accountId: accountId || method, category: 'quick', refType: 'quick', refId: r.id, note: `${typeName} ${pName}${note ? `: ${note}` : ''}`, at, userId: uid() });
    audit(tx, 'create', 'quickEntries', r.id, null, data);
    return { id: r.id, personId };
  });
}
export async function cancelQuickEntry(id, reason) {
  requireOnline();
  if (!reason) throw new AppError('اكتب سبب الإلغاء');
  return runTx(async (tx) => {
    const r = ref('quickEntries', id);
    const s0 = await tx.get(r);
    if (!s0.exists()) throw new AppError('القيد مش موجود');
    const e = s0.data();
    if (e.status === 'cancelled') throw new AppError('القيد ملغي بالفعل');
    const at = nowIso();
    if (e.stock) {
      const S = e.stock, c = new StockCtx(tx);
      await c.item(S.itemId); await c.stock(S.itemId, S.warehouseId, { legacy: true });
      for (const t of S.tops) await c.top(S.itemId, t.no);
      const it = c.items.get(S.itemId);
      const base = { date: today(), itemId: S.itemId, refType: 'quickCancel', refId: id, note: `إلغاء ${quickTypeName(e.type)} ${e.personName}: ${reason}`, tops: S.tops };
      if (e.type === 'sold') {
        const rows = S.tops.map((t) => ({ wh: c.give(S.itemId, t.no, t.m, S.warehouseId), no: t.no, m: t.m }));
        for (const [wh, tops] of groupByWh(rows)) c.move({ ...base, type: 'in', qtyInput: sumM(tops), unitInput: 'meter', qtyMeters: sumM(tops), costPerMeter: Number(it.avgCostPerMeter || 0), warehouseId: wh, tops });
      } else {
        for (const t of S.tops) c.cancelTop(S.itemId, t.no, t.m, S.warehouseId, `إلغاء ${quickTypeName(e.type)} ${e.personName}`);
        c.move({ ...base, type: 'out', qtyInput: S.qtyMeters, unitInput: 'meter', qtyMeters: -S.qtyMeters, costPerMeter: Number(it.avgCostPerMeter || 0), warehouseId: S.warehouseId });
      }
      c.flush();
    }
    tx.update(r, { status: 'cancelled', cancelledAt: at, cancelReason: reason });
    const money = cashOf(e.type, e.amount, e.paid || 0);
    if (money.amount) tx.set(ref('cashMoves'), { date: today(), direction: money.direction === 'in' ? 'out' : 'in', amount: money.amount, method: e.method, accountId: e.accountId || e.method, category: 'reversal', refType: 'quickCancel', refId: id, note: `إلغاء ${quickTypeName(e.type)} ${e.personName}: ${reason}`, at, userId: uid() });
    audit(tx, 'cancel', 'quickEntries', id, e, { status: 'cancelled', reason });
  });
}
export async function saveQuickPerson(id, { name, phone, note }) {
  requireOnline();
  name = String(name || '').trim();
  if (!name) throw new AppError('اكتب الاسم');
  const people = await listAll('quickPeople');
  if (people.some((x) => x.id !== id && x.name === name)) throw new AppError(`فيه شخص تاني اسمه "${name}"`);
  return runTx(async (tx) => {
    const r = ref('quickPeople', id);
    const s0 = await tx.get(r);
    if (!s0.exists()) throw new AppError('الشخص مش موجود');
    const data = { ...s0.data(), name, phone: String(phone || '').trim(), note: String(note || '').trim() };
    tx.set(r, data);
    audit(tx, 'update', 'quickPeople', id, s0.data(), data);
  });
}

// ---------- تقفيل اليوم ----------
// بتكتب الفعلي لكل حساب، والفرق (عجز/زيادة) بيتسجل حركة تسوية عشان رصيد الحساب يبقى = الفعلي.
// إعادة تقفيل نفس اليوم = عكس تسويات التقفيل القديم + تقفيل جديد (بسبب)، والقديم بيفضل في السجل.
export async function closeDay({ date, actuals, note, reason }) {
  requireOnline();
  if (!date) throw new AppError('اختار اليوم');
  if (date > today()) throw new AppError('مينفعش تقفّل يوم لسه ماجاش');
  const [stored, moves, closings] = await Promise.all([listAll('accounts'), listAll('cashMoves'), listAll('closings')]);
  const accounts = accountsList(stored);
  const prev = activeClosing(closings, date);
  if (prev && !reason) throw new AppError(`اليوم ده متقفل قبل كده. اكتب سبب إعادة التقفيل`);
  const rows = closingRows(accounts, moves, date, actuals, prev);
  for (const row of rows) {
    if (row.actual === null || !Number.isFinite(row.actual)) throw new AppError(`اكتب المبلغ الفعلي في "${row.name}" (لو مفيش اكتب 0)`);
    if (Math.abs(r2(row.actual) - row.actual) > 1e-9) throw new AppError(`المبلغ في "${row.name}" بحد أقصى منزلتين عشريتين`);
  }
  const totals = closingTotals(rows);
  const prevMoves = prev ? moves.filter((m) => m.refType === 'closing' && m.refId === prev.id) : [];
  return runTx(async (tx) => {
    let prevSnap = null;
    if (prev) {
      prevSnap = await tx.get(ref('closings', prev.id));
      if (prevSnap.data().status !== 'active') throw new AppError('التقفيل اتعاد من جهاز تاني. افتح الشاشة من جديد');
    }
    const r = ref('closings'), at = nowIso();
    if (prev) {
      tx.update(prevSnap.ref, { status: 'replaced', replacedBy: r.id, replacedAt: at, replaceReason: reason });
      for (const m of prevMoves) tx.set(ref('cashMoves'), { date, direction: m.direction === 'in' ? 'out' : 'in', amount: m.amount, method: m.method, accountId: m.accountId, category: 'reversal', refType: 'closingReplace', refId: prev.id, note: `عكس فرق تقفيل يوم ${date} (إعادة التقفيل: ${reason})`, at, userId: uid() });
      audit(tx, 'replace', 'closings', prev.id, prev, { status: 'replaced', replacedBy: r.id, reason });
    }
    const data = { date, rows, totals, note: note || '', status: 'active', replaces: prev ? prev.id : null, replaceReason: reason || '', at, userId: uid(), userEmail: auth.currentUser?.email || null };
    tx.set(r, data);
    for (const row of rows) {
      if (!row.diff) continue;
      tx.set(ref('cashMoves'), { date, direction: row.diff > 0 ? 'in' : 'out', amount: Math.abs(row.diff), method: row.type, accountId: row.accountId, category: 'closingDiff', refType: 'closing', refId: r.id, note: `${row.diff > 0 ? 'زيادة' : 'عجز'} في تقفيل يوم ${date} — ${row.name}${note ? `: ${note}` : ''}`, at, userId: uid() });
    }
    audit(tx, 'create', 'closings', r.id, null, data);
    return { id: r.id, ...data };
  });
}

// =====================================================================
// المرحلة 4: الاستيراد (كله أو مفيش) + النسخة الاحتياطية
// =====================================================================
export const MAX_IMPORT_ROWS = 1000;
export async function importRecords(kind, records) {
  requireOnline();
  if (!records.length) throw new AppError('مفيش صفوف سليمة للاستيراد');
  if (records.length > MAX_IMPORT_ROWS) throw new AppError(`الملف فيه ${records.length} صف، والحد الأقصى ${MAX_IMPORT_ROWS} في المرة. قسّمه على أكتر من ملف`);
  if (kind === 'openingStock') await ensureTops(records.map((r) => [r.itemId, r.warehouseId]));
  return runTx(async (tx) => {
    const at = nowIso();
    if (kind === 'items') {
      const keys = records.map((r) => r.code.trim().toUpperCase().replace(/\//g, '-'));
      const snaps = await Promise.all(keys.map((k) => tx.get(ref('itemCodes', k))));
      snaps.forEach((s0, i) => { if (s0.exists()) throw new AppError(`صف ${records[i]._row}: الكود "${records[i].code}" اتضاف لصنف تاني في نفس اللحظة. محصلش أي استيراد`); });
      records.forEach((r, i) => {
        const { _row, ...data } = r;
        const iRef = ref('items');
        tx.set(iRef, { ...data, stockMeters: 0, avgCostPerMeter: 0, lastMoveAt: null, defaultSupplierId: null, createdAt: at });
        tx.set(ref('itemCodes', keys[i]), { itemId: iRef.id });
      });
    } else if (kind === 'customers' || kind === 'suppliers') {
      for (const r of records) { const { _row, ...data } = r; tx.set(ref(kind), { ...data, createdAt: at }); }
    } else if (kind === 'openingStock') {
      const c = new StockCtx(tx);
      for (const r of records) { await c.item(r.itemId); await c.stock(r.itemId, r.warehouseId); }
      await c.counters();
      // الرصيد الافتتاحي بيدخل توبات بالطول الافتراضي للصنف + توب للأمتار الزيادة، بأرقام تلقائية
      for (const r of records) {
        const it = c.items.get(r.itemId), cost = r.costPerMeter > 0 ? r.costPerMeter : null;
        const lens = r.tops || r.meters ? legacyLens({ tops: r.tops, meters: r.meters, topSize: it.topSize }) : legacyLens({ tops: 0, meters: r.qtyMeters });
        const tops = lens.map((len) => { const no = c.autoNo(); c.create(r.itemId, no, len, r.warehouseId, { refType: 'import' }, cost); return { no, m: len }; });
        c.move({ date: today(), itemId: r.itemId, type: 'in', qtyInput: r.qtyMeters, unitInput: r.tops && r.meters ? 'mixed' : r.tops ? 'top' : 'meter', qtyMeters: sumM(tops), costPerMeter: r.costPerMeter || 0, refType: 'import', refId: null, docNo: 'OPEN', warehouseId: r.warehouseId, note: 'رصيد افتتاحي (استيراد إكسل)', tops });
      }
      c.flush();
    } else throw new AppError('نوع استيراد غير معروف');
    tx.set(ref('auditLog'), { userId: uid(), userEmail: auth.currentUser?.email || null, action: 'import', entity: kind, entityId: null, before: null, after: { count: records.length, rows: records.map((r) => r.code || r.name) }, at });
    return records.length;
  });
}

export const BACKUP_COLLECTIONS = ['items', 'itemCodes', 'stock', 'stockMoves', 'warehouses', 'salesInvoices', 'purchaseInvoices', 'customers', 'suppliers', 'payments', 'cashMoves', 'expenses', 'returns', 'tops', 'reminders', 'accounts', 'transfers', 'closings', 'quickPeople', 'quickEntries', 'adjustments', 'users', 'auditLog', 'meta'];
export async function backupAll(officeIdValue) {
  requireOnline();
  const out = { app: 'دفتر القماش', format: 1, officeId: officeIdValue, exportedAt: nowIso(), exportedBy: auth.currentUser?.email || null, collections: {} };
  for (const name of BACKUP_COLLECTIONS) {
    const s0 = await getDocs(col(name));
    out.collections[name] = s0.docs.map((d) => ({ id: d.id, ...d.data() }));
  }
  return out;
}

// ---------- المستخدمين والصلاحيات (المدير بس) ----------
const ROLE_IDS = ['manager', 'accountant', 'sales', 'disabled'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export async function listUsers() {
  requireOnline();
  const [u, i] = await Promise.all([getDocs(col('users')), getDocs(col('invites'))]);
  return { users: u.docs.map((d) => ({ id: d.id, ...d.data() })), invites: i.docs.map((d) => ({ id: d.id, ...d.data() })) };
}
export async function saveInvite({ email, name, role, perms = {} }) {
  requireOnline();
  const em = String(email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(em)) throw new AppError('اكتب إيميل صحيح');
  if (!['manager', 'accountant', 'sales'].includes(role)) throw new AppError('اختار الصلاحية');
  const users = await getDocs(query(col('users'), where('email', '==', em)));
  if (!users.empty) throw new AppError('الإيميل ده متضاف بالفعل كمستخدم. غيّر صلاحيته من القايمة');
  await runTx(async (tx) => {
    const r = ref('invites', em);
    const old = await tx.get(r);
    const d = { email: em, name: String(name || '').trim() || em, role, perms: cleanPerms(role, perms), invitedBy: uid(), at: nowIso() };
    tx.set(r, d);
    audit(tx, old.exists() ? 'update' : 'create', 'invite', em, old.exists() ? old.data() : null, d);
  });
}
export async function deleteInvite(em) {
  requireOnline();
  await runTx(async (tx) => {
    const r = ref('invites', em);
    const old = await tx.get(r);
    if (!old.exists()) throw new AppError('الدعوة دي مش موجودة');
    tx.delete(r);
    audit(tx, 'cancel', 'invite', em, old.data(), null);
  });
}
// إنشاء حساب موظف من جوه البرنامج: الدعوة الأول (عشان لو حاجة وقعت في النص، الموظف يقدر يدخل برضه)،
// وبعدين حساب الدخول، وبعدين ملف المستخدم بالصلاحيات
export async function createEmployee({ email, name, role, perms = {}, password }) {
  const pw = String(password || '');
  if (pw.length < 6) throw new AppError('الباسورد 6 حروف أو أرقام على الأقل');
  if (pw.length > 100) throw new AppError('الباسورد طويل قوي');
  await saveInvite({ email, name, role, perms });
  const em = String(email).trim().toLowerCase();
  let newUid;
  try { newUid = await createAuthAccount(em, pw); } catch (e) {
    if (e.code === 'auth/email-already-in-use') return { existed: true };
    if (e.code === 'auth/weak-password') throw new AppError('الباسورد ضعيف: 6 حروف أو أرقام على الأقل');
    if (e.code === 'auth/invalid-email') throw new AppError('اكتب إيميل صحيح');
    if (e.code === 'auth/operation-not-allowed') throw new AppError('الدخول بالإيميل والباسورد مش متفعّل في سوبابيز (Authentication ← Sign In / Providers ← Email)');
    throw e;
  }
  await runTx(async (tx) => {
    const ir = ref('invites', em), inv = await tx.get(ir);
    const d = inv.data();
    const u = { name: d.name, email: em, role: d.role, perms: d.perms || {}, joinedAt: nowIso(), createdBy: uid() };
    tx.set(ref('users', newUid), u);
    tx.delete(ir);
    audit(tx, 'create', 'user', newUid, null, u);
  });
  return { uid: newUid };
}

// الدور والصلاحيات التفصيلية مع بعض
export async function setUserAccess(userId, role, perms = {}) {
  requireOnline();
  if (role === 'disabled') return setUserRole(userId, role);
  if (!['manager', 'accountant', 'sales'].includes(role)) throw new AppError('صلاحية غير معروفة');
  if (userId === uid() && Object.keys(cleanPerms(role, perms)).length) throw new AppError('مينفعش تشيل صلاحيات من نفسك. مدير تاني يعملها');
  await setUserRole(userId, role);
  const p = cleanPerms(role, perms);
  await runTx(async (tx) => {
    const r = ref('users', userId), old = await tx.get(r);
    const before = old.data().perms || {};
    if (JSON.stringify(before) === JSON.stringify(p)) return;
    tx.update(r, { perms: p, permsChangedAt: nowIso(), permsChangedBy: uid() });
    audit(tx, 'update', 'user', userId, { perms: before }, { perms: p });
  });
}
// إيقاف الحساب ورجوعه بنفس الدور اللي كان عليه
export async function disableUser(userId) {
  if (userId === uid()) throw new AppError('مينفعش توقف حسابك إنت');
  await setUserRole(userId, 'disabled');
}
export async function enableUser(userId) {
  requireOnline();
  const s0 = await getDoc(ref('users', userId));
  if (!s0.exists()) throw new AppError('المستخدم مش موجود');
  await setUserRole(userId, s0.data().roleBefore || 'sales');
}
export async function setUserRole(userId, role) {
  requireOnline();
  if (!ROLE_IDS.includes(role)) throw new AppError('صلاحية غير معروفة');
  // لازم يفضل مدير واحد على الأقل
  const managers = (await getDocs(query(col('users'), where('role', '==', 'manager')))).docs.map((d) => d.id);
  if (role !== 'manager' && managers.length === 1 && managers[0] === userId) throw new AppError('ده آخر مدير في المكتب. ضيف مدير تاني الأول قبل ما تغيّر صلاحيته');
  await runTx(async (tx) => {
    const r = ref('users', userId);
    const old = await tx.get(r);
    if (!old.exists()) throw new AppError('المستخدم مش موجود');
    if (old.data().role === role) return;
    tx.update(r, { role, roleChangedAt: nowIso(), roleChangedBy: uid(), ...(role === 'disabled' ? { roleBefore: old.data().role } : {}) });
    audit(tx, 'update', 'user', userId, { role: old.data().role }, { role });
  });
}

// ---------- سجل التغييرات ----------
// الفلترة بالنوع بتتعمل في الشاشة (عشان ميحتاجش index مركّب في Firebase)
export async function auditPage({ after = null, n = 100 } = {}) {
  requireOnline();
  const parts = [col('auditLog'), orderBy('at', 'desc')];
  if (after) parts.push(startAfter(after));
  parts.push(limit(n));
  const s = await getDocs(query(...parts));
  return { rows: s.docs.map((d) => ({ id: d.id, ...d.data() })), last: s.docs[s.docs.length - 1] || null, more: s.docs.length === n };
}
