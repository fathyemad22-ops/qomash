import { officeId } from '../firebase.js';
import { esc, busy, toast, AppError } from '../lib/ui.js';
import { BACKUP_COLLECTIONS } from '../lib/db.js';
import { checkBackup, currentCounts, countOf, restoreBackup, loadPreRestore } from '../lib/backup.js';

const LABELS = { items: 'الأصناف', itemCodes: 'أكواد الأصناف', stock: 'أرصدة المخزون', stockMoves: 'حركات المخزون', tops: 'التوبات', warehouses: 'المخازن', salesInvoices: 'فواتير البيع', purchaseInvoices: 'فواتير الشراء', customers: 'العملاء', suppliers: 'الموردين', payments: 'السندات', cashMoves: 'حركات الخزنة', expenses: 'المصاريف', returns: 'المرتجعات', reminders: 'تذكيرات الواتساب', accounts: 'الحسابات', transfers: 'التحويلات بين الحسابات', closings: 'تقفيلات اليوم', quickPeople: 'ناس الحساب السريع', quickEntries: 'قيود الحساب السريع', adjustments: 'القيود اليدوية', users: 'المستخدمين (مش بتتسترجع)', auditLog: 'سجل التغييرات (بيتضاف عليه بس)', meta: 'الإعدادات والعدادات' };
const WORD = 'استرجاع';
const dt = (iso) => (iso ? `<bdi dir="ltr">${esc(iso.slice(0, 16).replace('T', ' '))}</bdi>` : '—');

export async function render(root) {
  let pre = null;
  try { pre = await loadPreRestore(officeId); } catch { /* المتصفح مش بيدعم الحفظ المحلي */ }
  root.innerHTML = `
    <header class="page-head"><a class="btn" href="#/more">رجوع</a><h1>استرجاع نسخة احتياطية</h1></header>
    <div class="card warn">الاسترجاع بيرجّع <b>كل</b> بيانات المكتب زي ما كانت وقت النسخة: أي فاتورة أو سند أو حركة اتعملت بعدها هتتمسح.
      قبل ما نبدأ هنا بناخد نسخة من الوضع الحالي (بتتنزل عندك وبتتحفظ على الجهاز ده) عشان تقدر ترجع.</div>
    ${pre ? `<div class="card" id="undoCard"><h2>رجوع لما قبل آخر استرجاع أو مسح</h2>
      <p class="muted">فيه نسخة محفوظة على الجهاز ده من وقت ${dt(pre.exportedAt)} (${countOf(pre)} سجل) — دي الوضع اللي كان ${esc(pre.note || 'قبل الاسترجاع')}.</p>
      <button class="btn" id="undo">رجّع النسخة دي</button></div>` : ''}
    <div class="card form" id="pick"><h2>اختار ملف النسخة</h2>
      <label>ملف النسخة الاحتياطية (JSON)<input type="file" id="file" accept=".json,application/json"></label></div>
    <div id="step"></div>`;
  const step = root.querySelector('#step');
  root.querySelector('#file').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    let data;
    try { data = JSON.parse(await f.text()); } catch { step.innerHTML = '<div class="card warn">الملف ده مش JSON سليم. اختار ملف النسخة الاحتياطية اللي نزّلته من الإعدادات.</div>'; return; }
    start(step, data, f.name);
  };
  root.querySelector('#undo')?.addEventListener('click', () => start(step, pre, `النسخة المحفوظة (${pre.note || 'قبل الاسترجاع'})`));
}

async function start(step, data, source) {
  const { errors, warnings } = checkBackup(data, officeId);
  if (errors.length) { step.innerHTML = `<div class="card warn"><b>مينفعش نسترجع الملف ده:</b><div class="errlist">${errors.map((x) => `<div>${esc(x)}</div>`).join('')}</div></div>`; return; }
  step.innerHTML = '<div class="card muted">بنقارن بالبيانات الحالية…</div>';
  let cur;
  try { cur = await currentCounts(); } catch (e) { step.innerHTML = `<div class="card warn">${esc(e instanceof AppError ? e.message : 'معرفناش نقرا البيانات الحالية. اتأكد من النت وجرّب تاني')}</div>`; return; }
  // التأكيد الأول: ملخص + "فاهم"
  step.innerHTML = `<div class="card" id="c1"><h2>تأكيد 1 من 2: راجع الفرق</h2>
    <div class="kv"><span>المصدر</span><b>${esc(source)}</b></div>
    <div class="kv"><span>تاريخ النسخة</span><b>${dt(data.exportedAt)}</b></div>
    <div class="kv"><span>اتعملت بواسطة</span><b dir="ltr">${esc(data.exportedBy || '—')}</b></div>
    ${warnings.map((w) => `<div class="card warn">${esc(w)}</div>`).join('')}
    <div class="table-scroll"><table class="report-table"><thead><tr><th>البيان</th><th>دلوقتي</th><th>بعد الاسترجاع</th></tr></thead><tbody>
      ${BACKUP_COLLECTIONS.map((n) => {
        const after = n === 'users' ? cur[n] : n === 'auditLog' ? `${cur[n]}+` : data.collections[n].length;
        const diff = typeof after === 'number' && after !== cur[n];
        return `<tr${diff ? ' class="hl"' : ''}><td>${LABELS[n]}</td><td>${cur[n]}</td><td>${after}</td></tr>`;
      }).join('')}
    </tbody></table></div>
    <label class="check"><input type="checkbox" id="ok1"> فاهم إن كل اللي اتعمل بعد ${dt(data.exportedAt)} هيتمسح</label>
    <button class="btn primary" id="next" disabled>التالي</button></div>`;
  const ok1 = step.querySelector('#ok1'), next = step.querySelector('#next');
  ok1.onchange = () => { next.disabled = !ok1.checked; };
  next.onclick = () => confirm2(step, data);
}

function confirm2(step, data) {
  step.innerHTML = `<div class="card form" id="c2"><h2>تأكيد 2 من 2</h2>
    <p>اكتب كلمة <b>${WORD}</b> في الخانة عشان تبدأ.</p>
    <label>التأكيد<input id="word" autocomplete="off"></label>
    <div class="actions"><button class="btn danger" id="go" disabled>استرجع دلوقتي</button><a class="btn" href="#/more">إلغاء</a></div>
    <p class="muted" id="prog"></p></div>`;
  const word = step.querySelector('#word'), go = step.querySelector('#go'), prog = step.querySelector('#prog');
  word.oninput = () => { go.disabled = word.value.trim() !== WORD; };
  go.onclick = () => busy(go, async () => {
    if (word.value.trim() !== WORD) throw new AppError(`اكتب كلمة ${WORD} الأول`);
    word.disabled = true;
    const r = await restoreBackup(data, officeId, (msg) => { prog.textContent = msg; });
    step.innerHTML = `<div class="card" id="doneCard"><h2>تم الاسترجاع</h2>
      <p>اتكتب ${r.sets} سجل واتمسح ${r.deletes}. نسخة "قبل الاسترجاع" اتنزلت عندك واتحفظت على الجهاز ده.</p>
      <button class="btn primary" id="reload">افتح البرنامج من جديد</button></div>`;
    step.querySelector('#reload').onclick = () => { location.hash = '#/'; location.reload(); };
    toast('تم الاسترجاع');
  });
}
