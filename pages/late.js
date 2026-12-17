// المتأخرين في الأقساط: القسط المستحق وعدد أيام التأخير لكل عميل، وتذكير على واتساب
import { allCustomersData, addReminder } from '../lib/db.js';
import { lateList, creditSetting, weekdayName } from '../lib/credit.js';
import { loadRefs, store } from '../lib/store.js';
import { esc, today, toast, busy } from '../lib/ui.js';
import { fmtMoney } from '../lib/units.js';
import { exportSheet } from '../lib/excel.js';
import { fillTemplate, waSetting, officeVars, normalizePhone, waLink } from '../lib/wa.js';

export async function render(root) {
  const [parties] = await Promise.all([allCustomersData(), loadRefs('settings')]);
  const s = store.settings, t = today();
  const rows = lateList(parties, s, t);
  const grace = Number(creditSetting(s, 'lateGraceDays'));
  const sum = (arr) => fmtMoney(arr.reduce((a, r) => a + Math.round(r.due * 100), 0) / 100);
  const late = rows.filter((r) => r.isLate);
  root.innerHTML = `
    <header class="page-head"><a class="btn" href="#/more">رجوع</a><h1>المتأخرين في الأقساط</h1><button class="btn" id="xl">إكسل</button></header>
    <div class="card">
      <div class="kv"><span>متأخرين${grace ? ` (أكتر من ${grace} يوم)` : ''}</span><b>${late.length} عميل · ${sum(late)} ج</b></div>
      <div class="kv"><span>عليهم قسط لسه في المهلة</span><b>${rows.length - late.length} عميل · ${sum(rows.filter((r) => !r.isLate))} ج</b></div>
      <small class="muted">القسط بيستحق كل ${weekdayName(creditSetting(s, 'installmentDay'))}. المستحق = الأقساط اللي فات ميعادها − اللي اتدفع (الدفعات والمرتجعات). الأيام من أقدم قسط ماتدفعش. السياسة بتتغير من الإعدادات أو من تعديل العميل.</small>
    </div>
    <div id="list" class="list">${rows.map((r) => `<div class="row-card" data-id="${esc(r.id)}">
      <div class="row-top"><a href="#/customer/${esc(r.id)}"><b>${esc(r.name)}</b></a><b class="${r.isLate ? 'bad' : ''}">${fmtMoney(r.due)} ج</b></div>
      <div class="row-sub">القسط ${fmtMoney(r.weekly)} · ${r.isLate ? `<span class="inst-late">متأخر ${r.lateDays} يوم</span>` : `في المهلة (${r.lateDays} يوم)`} · من قسط <bdi dir="ltr">${r.oldestDue}</bdi></div>
      <div class="row-sub">الرصيد الكلي ${fmtMoney(r.balance)} · آخر دفعة ${r.lastPay ? `<bdi dir="ltr">${r.lastPay}</bdi>` : 'مفيش'}</div>
      <div class="actions"><a class="btn small primary" href="#/customer/${esc(r.id)}">تحصيل</a>${normalizePhone(r.phone) ? '<button type="button" class="btn small" data-wa>واتساب</button>' : '<span class="muted">مالوش رقم</span>'}</div>
    </div>`).join('') || '<div class="empty">مفيش حد متأخر في الأقساط</div>'}</div>`;
  root.querySelector('#list').onclick = (e) => {
    const b = e.target.closest('[data-wa]'); if (!b) return;
    const r = rows.find((x) => x.id === b.closest('[data-id]').dataset.id);
    const phone = normalizePhone(r.phone);
    const text = fillTemplate(waSetting('waLateText'), { ...officeVars(), 'الاسم': r.name, 'القسط': fmtMoney(r.weekly), 'المستحق': fmtMoney(r.due), 'الأيام': r.lateDays, 'الرصيد': fmtMoney(r.balance) });
    // الفتح لازم يبقى في نفس الضغطة
    const w = window.open(waLink(phone, text), '_blank', 'noopener');
    if (!w) location.href = waLink(phone, text);
    addReminder({ customerId: r.id, customerName: r.name, balance: r.balance, overdue: r.due, phone }).catch((err) => toast(`التذكير ماتسجلش: ${err.message}`, 'err'));
    b.textContent = 'اتبعت'; b.disabled = true;
  };
  root.querySelector('#xl').onclick = (e) => busy(e.target, () => exportSheet(`المتأخرين في الأقساط ${t}`, 'المتأخرين',
    ['العميل', 'الموبايل', 'القسط الأسبوعي', 'المستحق', 'أيام التأخير', 'من قسط', 'الرصيد الكلي', 'آخر دفعة', 'الحالة'],
    rows.map((r) => [r.name, r.phone, r.weekly, r.due, r.lateDays, r.oldestDue, r.balance, r.lastPay || '', r.isLate ? 'متأخر' : 'في المهلة'])));
}
