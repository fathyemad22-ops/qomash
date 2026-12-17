import { esc, busy } from '../lib/ui.js';
import { auditPage } from '../lib/db.js';

const ACTIONS = { create: 'إضافة', update: 'تعديل', post: 'ترحيل', cancel: 'إلغاء', import: 'استيراد', restore: 'استرجاع نسخة', wipe: 'مسح كل البيانات', whatsapp: 'إرسال واتساب', override: 'تجاوز سياسة الآجل', replace: 'إعادة تقفيل' };
const ENTITIES = { salesInvoices: 'فاتورة بيع', purchaseInvoices: 'فاتورة شراء', payments: 'سند', returns: 'مرتجع', cashMoves: 'حركة خزنة', expenses: 'مصروف', stockMoves: 'حركة مخزون', items: 'صنف', customers: 'عميل', suppliers: 'مورد', warehouses: 'مخزن', settings: 'الإعدادات', user: 'مستخدم', invite: 'دعوة مستخدم', backup: 'نسخة احتياطية', office: 'بيانات المكتب', openingStock: 'رصيد أول المدة', reminders: 'تذكير', accounts: 'حساب', transfers: 'تحويل بين الحسابات', closings: 'تقفيل يوم', quickPeople: 'شخص (حساب سريع)', quickEntries: 'قيد حساب سريع', adjustments: 'قيد يدوي', cashDay: 'تقفيل يوم' };
const fmtV = (v) => (v === undefined ? '—' : typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v));
function changes(before, after) {
  const b = before && typeof before === 'object' ? before : {}, a = after && typeof after === 'object' ? after : {};
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter((k) => JSON.stringify(b[k]) !== JSON.stringify(a[k]));
  return keys.map((k) => `<tr><td>${esc(k)}</td><td dir="ltr">${esc(fmtV(b[k]).slice(0, 300))}</td><td dir="ltr">${esc(fmtV(a[k]).slice(0, 300))}</td></tr>`).join('');
}

export async function render(root) {
  let rows = [], last = null, more = false;
  root.innerHTML = `
    <header class="page-head"><a class="btn" href="#/more">رجوع</a><h1>سجل التغييرات</h1></header>
    <div class="card form"><label>النوع<select id="ent"><option value="">الكل</option>${Object.entries(ENTITIES).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label></div>
    <div id="list"></div><button class="btn" id="more" hidden>تحميل أقدم</button>`;
  const list = root.querySelector('#list'), ent = root.querySelector('#ent'), moreBtn = root.querySelector('#more');
  const draw = () => {
    const shown = rows.filter((r) => !ent.value || r.entity === ent.value);
    list.innerHTML = shown.length ? shown.map((r) => `<details class="card audit-row">
      <summary><b>${ACTIONS[r.action] || esc(r.action)}</b> ${ENTITIES[r.entity] || esc(r.entity)} ${r.entityId ? `<small dir="ltr" class="muted">${esc(String(r.entityId).slice(0, 24))}</small>` : ''}
        <div class="muted"><bdi dir="ltr">${esc((r.at || '').slice(0, 16).replace('T', ' '))}</bdi> — <span dir="ltr">${esc(r.userEmail || r.userId || '')}</span></div></summary>
      <div class="table-scroll"><table class="report-table"><thead><tr><th>الحقل</th><th>قبل</th><th>بعد</th></tr></thead><tbody>${changes(r.before, r.after) || '<tr><td colspan="3">مفيش تفاصيل</td></tr>'}</tbody></table></div>
    </details>`).join('') : '<div class="card muted">مفيش تغييرات من النوع ده في اللي اتحمّل</div>';
    moreBtn.hidden = !more;
  };
  const load = async () => {
    const p = await auditPage({ after: last });
    rows = rows.concat(p.rows); last = p.last; more = p.more;
    draw();
  };
  ent.onchange = draw;
  moreBtn.onclick = () => busy(moreBtn, load);
  await load();
}
