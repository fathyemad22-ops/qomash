// تقفيل اليوم: المبلغ الفعلي في كل حساب قصاد اللي في السيستم، والفرق بيتسجل (عجز/زيادة)، وسجل التقفيلات
import { listAll, closeDay, cashSummary } from '../lib/db.js';
import { closingRows, closingTotals, activeClosing } from '../lib/accounts.js';
import { esc, busy, toast, today, numVal } from '../lib/ui.js';
import { fmtMoney } from '../lib/units.js';
import { loadRefs, store } from '../lib/store.js';
import { dayClosing } from '../lib/reports.js';
import { renderDocImage } from '../lib/docimage.js';
import { closingSpec } from '../lib/docspecs.js';
import { openSendSheet, fillTemplate, waSetting, officeVars, ltrDate } from '../lib/wa.js';

const diffText = (v) => (v === null ? '—' : v === 0 ? 'مظبوط' : `${v > 0 ? 'زيادة' : 'عجز'} ${fmtMoney(Math.abs(v))}`);

// صورة تقفيل اليوم وإرسالها لصاحب المكتب (من هنا ومن الخزنة)
export async function openClosingSheet(day, cl) {
  const [invoices, payments, returns, expenses, moves] = await Promise.all(['salesInvoices', 'payments', 'returns', 'expenses', 'cashMoves'].map((n) => listAll(n)));
  const d = dayClosing(day, { invoices, payments, returns, expenses, cashMoves: moves });
  const s1 = cashSummary(moves, day, day, store.accounts);
  const text = fillTemplate(waSetting('waClosingText'), { ...officeVars(), 'التاريخ': ltrDate(day), 'المبيعات': fmtMoney(d.salesTotal), 'التحصيل': fmtMoney(d.collectTotal), 'المصاريف': fmtMoney(d.expensesTotal), 'حركة_الكاش': fmtMoney(s1.cashMove), 'صافي_الكاش': fmtMoney(s1.cashMove), 'رصيد_الدرج': fmtMoney(s1.cashBalance), 'الفرق': cl ? `${diffText(cl.totals.diff)}${cl.totals.diff ? ' ج' : ''}` : 'لسه ماتقفلش' });
  await openSendSheet({ title: `تقفيل يوم ${day}`, name: 'صاحب المكتب', phone: waSetting('waOwnerPhone'), text, fileName: `تقفيل-${day}.png`,
    makeImage: () => renderDocImage(closingSpec(d, s1, cl)), log: ['cashDay', day, { kind: 'closing', date: day, closingId: cl?.id || null }] });
}

const diffCls = (v) => (v > 0 ? 'good' : v < 0 ? 'bad' : '');

export async function render(root) {
  await loadRefs('settings', 'accounts');
  const [moves, closings] = await Promise.all([listAll('cashMoves'), listAll('closings')]);
  closings.sort((a, b) => (b.date + b.at).localeCompare(a.date + a.at));
  root.innerHTML = `
    <header class="page-head"><a class="btn" href="#/cash">رجوع</a><h1>تقفيل اليوم</h1></header>
    <form class="card form" id="cf">
      <label>اليوم<input type="date" name="date" id="day" value="${today()}" max="${today()}"></label>
      <div id="prev"></div>
      <p class="muted">عِد الفلوس في كل حساب واكتب المبلغ الفعلي. "السيستم" = الرصيد المفروض آخر اليوم من الحركات المتسجلة. الفرق بيتسجل حركة (عجز أو زيادة) عشان رصيد الحساب يبقى زي الفعلي.</p>
      <div class="table-scroll"><table class="closing-table">
        <thead><tr><th>الحساب</th><th>السيستم</th><th>الفعلي</th><th>الفرق</th></tr></thead>
        <tbody id="rows"></tbody>
        <tfoot id="foot"></tfoot>
      </table></div>
      <label>ملاحظة (سبب الفرق مثلاً)<input name="note" placeholder="اختياري"></label>
      <button class="btn primary big" id="save">تقفيل اليوم</button>
    </form>
    <h2>سجل التقفيلات</h2>
    <div id="log" class="list"></div>`;
  const f = root.querySelector('#cf');
  let rows = [], prev = null;
  const actuals = () => Object.fromEntries([...f.querySelectorAll('[data-actual]')].map((i) => [i.dataset.actual, i.value.trim() === '' ? '' : numVal(i)]));
  const recalc = () => {
    rows = closingRows(store.accounts, moves, f.date.value, actuals(), prev);
    for (const r of rows) {
      const td = f.querySelector(`[data-diff="${r.accountId}"]`);
      td.textContent = diffText(r.diff); td.className = `num ${diffCls(r.diff)}`;
    }
    const t = closingTotals(rows), done = rows.every((r) => r.actual !== null);
    f.querySelector('#foot').innerHTML = `<tr><th>الإجمالي</th><th class="num">${fmtMoney(t.system)}</th><th class="num">${done ? fmtMoney(t.actual) : '—'}</th><th class="num ${done ? diffCls(t.diff) : ''}" id="totDiff">${done ? diffText(t.diff) : '—'}</th></tr>`;
  };
  const draw = () => {
    const day = f.date.value;
    prev = activeClosing(closings, day);
    rows = closingRows(store.accounts, moves, day, {}, prev);
    const old = prev ? Object.fromEntries(prev.rows.map((r) => [r.accountId, r.actual])) : {};
    f.querySelector('#prev').innerHTML = prev ? `<div class="card warn">اليوم ده اتقفل قبل كده (${esc(prev.userEmail || '')}) — إجمالي الفرق ${diffText(prev.totals.diff)}. لو قفلته تاني هيتعكس الفرق القديم ويتسجل الجديد، ومحتاج تكتب السبب.</div>` : '';
    f.querySelector('#rows').innerHTML = rows.map((r) => `<tr>
      <td>${esc(r.name)}</td>
      <td class="num">${fmtMoney(r.system)}</td>
      <td><input data-actual="${r.accountId}" inputmode="decimal" placeholder="0.00" value="${old[r.accountId] ?? ''}" aria-label="الفعلي في ${esc(r.name)}"></td>
      <td class="num" data-diff="${r.accountId}">—</td></tr>`).join('');
    f.querySelector('#save').textContent = prev ? 'إعادة تقفيل اليوم' : 'تقفيل اليوم';
    recalc();
  };
  f.date.onchange = draw;
  f.querySelector('#rows').oninput = recalc;
  f.onsubmit = (e) => {
    e.preventDefault();
    let reason = '';
    if (prev) {
      const r = prompt('سبب إعادة تقفيل اليوم؟');
      if (r === null) return;
      reason = r.trim();
      if (!reason) { toast('لازم تكتب سبب إعادة التقفيل', 'error'); return; }
    }
    busy(root.querySelector('#save'), async () => {
      const cl = await closeDay({ date: f.date.value, actuals: actuals(), note: f.note.value.trim(), reason });
      toast(cl.totals.diff ? `اتقفل اليوم — ${diffText(cl.totals.diff)}` : 'اتقفل اليوم — مظبوط');
      await render(root);
      const btn = root.querySelector(`[data-img="${cl.id}"]`);
      if (btn) btn.scrollIntoView({ block: 'center' });
    });
  };
  root.querySelector('#log').innerHTML = closings.map((c) => `<div class="row-card ${c.status === 'replaced' ? 'muted' : ''}">
    <div class="row-top"><b>يوم <bdi dir="ltr">${c.date}</bdi></b><b class="${c.status === 'replaced' ? 'strike' : diffCls(c.totals.diff)}">${diffText(c.totals.diff)}</b></div>
    <div class="row-sub">${c.rows.map((r) => `${esc(r.name)}: ${fmtMoney(r.actual)}${r.diff ? ` (${diffText(r.diff)})` : ''}`).join(' · ')}</div>
    <div class="row-sub">${esc(c.userEmail || '')} · <bdi dir="ltr">${new Date(c.at).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' })}</bdi>${c.note ? ` · ${esc(c.note)}` : ''}${c.status === 'replaced' ? ` · <span class="bad">اتعاد تقفيله: ${esc(c.replaceReason || '')}</span>` : ''}${c.replaces ? ' · إعادة تقفيل' : ''}</div>
    ${c.status === 'active' ? `<button class="btn small" data-img="${c.id}">صورة / واتساب</button>` : ''}
  </div>`).join('') || '<div class="empty">لسه مفيش تقفيلات</div>';
  root.querySelector('#log').onclick = (e) => {
    const id = e.target.dataset.img; if (!id) return;
    const cl = closings.find((c) => c.id === id);
    busy(e.target, () => openClosingSheet(cl.date, cl));
  };
  draw();
}
