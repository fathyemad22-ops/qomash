// تهيئة Firebase — الإعداد بيتلصق مرة واحدة من شاشة الإعداد ويتحفظ في المتصفح.
import { initializeApp, deleteApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut, createUserWithEmailAndPassword,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  collection, doc, getDoc, getDocs, setDoc, updateDoc, query, where, orderBy, limit, startAfter,
  runTransaction, writeBatch, onSnapshot, getDocsFromCache, getDocFromCache, getDocsFromServer, getDocFromServer,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

export {
  onAuthStateChanged, signInWithEmailAndPassword, signOut,
  getDoc, getDocs, setDoc, updateDoc, query, where, orderBy, limit, startAfter, runTransaction, doc,
  writeBatch, onSnapshot, getDocsFromCache, getDocFromCache, getDocsFromServer, getDocFromServer,
};

const CFG_KEY = 'qomash.config';
const REQUIRED = ['apiKey', 'authDomain', 'projectId', 'appId'];

// بيقبل الكود اللي Firebase بيديهولك زي ما هو (const firebaseConfig = {...}) أو JSON
export function parseConfigText(text) {
  const out = {};
  const re = /["']?(\w+)["']?\s*:\s*["']([^"']*)["']/g;
  let m;
  while ((m = re.exec(text))) out[m[1]] = m[2];
  const missing = REQUIRED.filter((k) => !out[k]);
  if (missing.length) {
    throw new Error(`الإعداد ناقص: مش لاقي ${missing.join(' و ')}. انسخ الكود كله من Firebase (من أول { لحد })`);
  }
  return out;
}

export function loadConfig() {
  try { return JSON.parse(localStorage.getItem(CFG_KEY) || 'null'); } catch { return null; }
}
export function saveConfig(firebase, officeId) {
  localStorage.setItem(CFG_KEY, JSON.stringify({ firebase, officeId }));
}
export function clearConfig() { localStorage.removeItem(CFG_KEY); }

export let app = null, auth = null, db = null, officeId = null;

export function initFirebase() {
  const cfg = loadConfig();
  if (!cfg) return false;
  app = initializeApp(cfg.firebase);
  auth = getAuth(app);
  db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  });
  officeId = cfg.officeId;
  return true;
}

// كل بيانات المكتب تحت /offices/{officeId}/...
export const col = (name) => collection(db, 'offices', officeId, name);
export const ref = (name, id) => (id ? doc(db, 'offices', officeId, name, id) : doc(col(name)));

// عمل حساب دخول لموظف من غير ما المدير يخرج من حسابه: نسخة Firebase تانية مؤقتة، بتتقفل بعد ما الحساب يتعمل
export async function createAuthAccount(email, password) {
  const sec = initializeApp(loadConfig().firebase, `new-user-${Date.now()}`);
  try {
    const a = getAuth(sec);
    const c = await createUserWithEmailAndPassword(a, email, password);
    await signOut(a);
    return c.user.uid;
  } finally { await deleteApp(sec); }
}
