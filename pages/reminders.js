// تذكير العملاء: كل عميل عليه فلوس ورا بعضه، بنص جاهز فيه الرصيد، ويفتح شاته على واتساب
import { allCustomersData, listReminders, addReminder } from '../lib/db.js';
import { aging, balanceOf } from '../lib/ledger.js';
import { loadRefs, store } from '../lib/store.js';
import { esc, today, toast } from '../lib/ui.js';
import { fmtMoney } from '../lib/units.js';
import { fillTemplate, waSetting, officeVars, normalizePhone, waLink } from '../lib/wa.js';

const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

// قايمة اللي عليهم فلوس: الرصيد، المتأخر (عدّى عليه مدة السداد)، أقدم فاتورة مفتوحة، وآخر تذكير
export function reminderList(parties, reminders, { asOf, terms, minBalance, everyDays }) {
  const last = new Map();
  for (const r of reminders) if (!last.has(r.customerId) || last.get(r.customerId).at < r.at) last.set(r.customerId, r);
  const rows = [];
  for (const d of parties) {
    const c = d.party;
    if (!c || c.id === 'cash') continue;
    const bal = balanceOf(d.entries);
    if (bal < minBalance - 1e-9 || bal <= 0) continue;
    const ag = aging(d.entries, asOf);
    const oldest = ag.open.reduce((m, o) => (o.days > m.days ? o : m), { days: 0, doc: '' });
    const overdue = Math.round(ag.open.filter((o) => o.days > terms).reduce((s, o) => s + o.open * 100, 0)) / 100;
    const lr = last.get(c.id);
    const since = lr ? daysBetween(lr.date, asOf) : null;
    rows.push({ id: c.id, name: c.name, phone: c.phone || '', wa: normalizePhone(c.phone), balance: bal, overdue, days: oldest.days, oldestDoc: oldest.doc, lastDate: lr?.date || null, since, recent: since != null && since < everyDays });
  }
  // اللي مااتفكّرش قريب الأول، وبعدين الأكتر تأخير، وبعدين الأكبر رصيد
  rows.sort((a, b) => Number(a.recent) - Number(b.recent) || b.overdue - a.overdue || b.days - a.days || b.balance - a.balance);
  return rows;
}

export async function render(root) {
  await loadRefs('settings');
  const [parties, reminders] = await Promise.all([allCustomersData(), listReminders()]);
  const opts = { asOf: today(), terms: Number(store.settings.paymentTermsDays) || 30, minBalance: Number(waSetting('reminderMinBalance')) || 0, everyDays: Number(waSetting('reminderEveryDays')) || 0 };
  const rows = reminderList(parties, reminders, opts);
  const textFor = (r) => fillTemplate(waSetting('waReminderText'), { ...officeVars(), 'الاسم': r.name, 'الرصيد': fmtMoney(r.balance), 'المتأخر': fmtMoney(r.overdue), 'الأيام': r.days, 'أقدم_فاتورة': r.oldestDoc || '—' });
  const sentNow = new Set();
  let onlyOverdue = false;
  root.innerHTML = `
    <header class="page-head"><a class="btn" href="#/more">رجوع</a><h1>تذكير العملاء</h1></header>
    <div class="card">
      <div class="kv"><span>عليهم فلوس</span><b id="cnt"></b></div>
      <div class="kv"><span>الإجمالي</span><b id="tot"></b></div>
      <label class="check"><input type="checkbox" id="od"> المتأخرين بس (عدّى عليهم ${opts.terms} يوم)</label>
      <small class="muted">اللي اتفكّر من أقل من ${opts.everyDays} يوم بيظهر في الآخر. النص والمدد بتتغير من الإعدادات ← واتساب.</small>
    </div>
    <button class="btn primary big" id="next" hidden></button>
    <div id="list" class="list"></div>`;
  const shown = () => rows.filter((r) => !onlyOverdue || r.overdue > 0);
  const nextOne = () => shown().find((r) => r.wa && !r.recent && !sentNow.has(r.id));
  const draw = () => {
    const list = shown();
    root.querySelector('#cnt').textContent = `${list.length} عميل`;
    root.querySelector('#tot').textContent = `${fmtMoney(list.reduce((s, r) => s + Math.round(r.balance * 100), 0) / 100)} ج`;
    root.querySelector('#list').innerHTML = list.map((r) => `<div class="row-card rem-card${sentNow.has(r.id) ? ' done' : ''}" data-id="${esc(r.id)}">
      <div class="row-top"><a href="#/customer/${esc(r.id)}"><b>${esc(r.name)}</b></a><b class="bad">${fmtMoney(r.balance)} ج</b></div>
      <div class="row-sub">${r.overdue ? `متأخر ${fmtMoney(r.overdue)} ج · ` : ''}أقدم فاتورة مفتوحة من ${r.days} يوم${r.phone ? ` · <bdi dir="ltr">${esc(r.phone)}</bdi>` : ''}</div>
      <div class="row-sub">${sentNow.has(r.id) ? '<span class="good">اتبعت دلوقتي</span>' : r.lastDate ? `آخر تذكير: <bdi dir="ltr">${r.lastDate}</bdi> (من ${r.since} يوم)` : 'مااتفكّرش قبل كده'}</div>
      <details><summary>الرسالة</summary><textarea data-text rows="4">${esc(textFor(r))}</textarea></details>
      ${r.wa ? `<button type="button" class="btn ${r.recent || sentNow.has(r.id) ? '' : 'primary'}" data-send>${sentNow.has(r.id) ? 'ابعت تاني' : 'ابعت تذكير على واتساب'}</button>` : `<span class="bad">مالوش رقم موبايل صحيح</span> <a class="btn small" href="#/customer/${esc(r.id)}/edit">ضيف الرقم</a>`}
    </div>`).join('') || '<div class="empty">مفيش عملاء عليهم فلوس</div>';
    const n = nextOne(), nb = root.querySelector('#next');
    nb.hidden = !n;
    if (n) nb.textContent = `ابعت للي عليه الدور: ${n.name} (${fmtMoney(n.balance)} ج)`;
  };
  // فتح الشات لازم يبقى في نفس الضغطة (الموبايل بيمنع الفتح بعد انتظار)
  const send = (r, text) => {
    const w = window.open(waLink(r.wa, text), '_blank', 'noopener');
    if (!w) location.href = waLink(r.wa, text);
    sentNow.add(r.id);
    addReminder({ customerId: r.id, customerName: r.name, balance: r.balance, overdue: r.overdue, phone: r.wa }).catch((e) => toast(`الرسالة اتفتحت بس التذكير ماتسجلش: ${e.message}`, 'err'));
    draw();
    const nx = nextOne();
    if (nx) root.querySelector(`[data-id="${CSS.escape(nx.id)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };
  root.querySelector('#list').onclick = (e) => {
    const b = e.target.closest('[data-send]'); if (!b) return;
    const card = b.closest('[data-id]'), r = rows.find((x) => x.id === card.dataset.id);
    send(r, card.querySelector('[data-text]').value);
  };
  root.querySelector('#next').onclick = () => {
    const r = nextOne(); if (!r) return;
    const card = root.querySelector(`[data-id="${CSS.escape(r.id)}"]`);
    send(r, card ? card.querySelector('[data-text]').value : textFor(r));
  };
  root.querySelector('#od').onchange = (e) => { onlyOverdue = e.target.checked; draw(); };
  draw();
}
