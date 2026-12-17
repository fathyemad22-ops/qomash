import { customerData, receivePayment, cancelPayment } from '../lib/db.js';
import { balanceOf, aging, BUCKETS } from '../lib/ledger.js';
import { esc, busy, toast, numVal, today, statusLabel } from '../lib/ui.js';
import { fmtMoney } from '../lib/units.js';
import { mountAdjust } from '../lib/adjustui.js';
import { can } from '../lib/perms.js';
import { loadRefs, store, accountOptions, pickAccount, accountLabel } from '../lib/store.js';
import { policyOf, installmentStatus, creditSetting, weekdayName } from '../lib/credit.js';


export async function render(root, [id]) {
  const [d] = await Promise.all([customerData(id), loadRefs('settings', 'accounts')]);
  const c = d.customer;
  if (!c) { root.innerHTML = '<div class="card error">العميل مش موجود</div>'; return; }
  const bal = balanceOf(d.entries);
  const ag = aging(d.entries, today());
  const isCash = id === 'cash';
  const pol = policyOf(c.id ? c : { ...c, id }, store.settings);
  const inst = installmentStatus(d.entries, pol, today(), { day: creditSetting(store.settings, 'installmentDay'), grace: creditSetting(store.settings, 'lateGraceDays') });
  let tab = 'open';
  root.innerHTML = `
    <header class="page-head"><a class="btn" href="#/customers">رجوع</a><h1>${esc(c.name)}</h1>${can('customers.edit') ? `<a class="btn" href="#/customer/${id}/edit">تعديل</a>` : ''}</header>
    <div class="card">
      <div class="muted">${esc(c.phone || '')}${c.address ? ` · ${esc(c.address)}` : ''}</div>
      <div class="kv total"><span>الرصيد الحالي</span><span class="${bal > 0 ? 'bad' : bal < 0 ? 'good' : ''}">${fmtMoney(bal)} ج${bal < 0 ? ' (ليه عندك)' : ''}</span></div>
      ${pol.limit > 0 ? `<div class="kv"><span>حد الائتمان</span><span>${fmtMoney(pol.limit)} · المتاح ${fmtMoney(Math.max(0, pol.limit - bal))}</span></div>` : ''}
      ${pol.downPct > 0 ? `<div class="kv"><span>المقدم الأدنى في الآجل</span><span>${pol.downPct}%</span></div>` : ''}
      ${inst ? `<div class="kv"><span>القسط الأسبوعي</span><span>${fmtMoney(inst.weekly)} كل ${weekdayName(creditSetting(store.settings, 'installmentDay'))}</span></div>
      <div class="kv" id="instDue"><span>المستحق دلوقتي</span><span class="${inst.isLate ? 'inst-late' : ''}">${inst.due > 0 ? `${fmtMoney(inst.due)} ج · متأخر ${inst.lateDays} يوم` : 'منتظم'}</span></div>
      ${inst.nextDate ? `<div class="kv"><span>القسط الجاي</span><span><bdi dir="ltr">${inst.nextDate}</bdi></span></div>` : ''}` : ''}
      <div class="aging">${BUCKETS.map(([k, l]) => `<div><small><bdi dir="ltr">${l}</bdi> يوم</small><b>${fmtMoney(ag[k])}</b></div>`).join('')}</div>
    </div>
    <div class="actions">
      ${isCash || !can('payments.receive') ? '' : '<button class="btn primary big" id="payBtn">تحصيل دفعة</button>'}
      <a class="btn big" href="#/statement/${id}">كشف حساب</a>
      <a class="btn big" href="#/sale/new?c=${id}">فاتورة جديدة</a>
    </div>
    <form class="card form post-only" id="payForm" hidden>
      <h2>تحصيل دفعة</h2>
      <div class="grid2">
        <label>المبلغ<input name="amount" inputmode="decimal" placeholder="0.00"></label>
        <label>الطريقة<select name="method">${accountOptions()}</select></label>
        <label>التاريخ<input type="date" name="date" value="${today()}"></label>
        <label>ملاحظة<input name="note"></label>
      </div>
      ${bal > 0 ? `<button type="button" class="btn link" id="payAll">تحصيل الرصيد كله (${fmtMoney(bal)})</button>` : ''}
      <button class="btn primary big post-btn" id="paySave">تسجيل الدفعة</button>
    </form>
    <div class="seg" id="seg" style="margin-top:12px"><button data-t="open" class="on">فواتير مفتوحة</button><button data-t="inv">كل الفواتير</button><button data-t="pay">الدفعات</button></div>
    <div id="list" class="list"></div>`;

  const draw = () => {
    root.querySelectorAll('#seg button').forEach((b) => b.classList.toggle('on', b.dataset.t === tab));
    let html = '';
    if (tab === 'open') {
      html = ag.open.map((o) => `<${o.kind === 'invoice' ? `a href="#/sale/${o.id}"` : 'div'} class="row-card">
        <div class="row-top"><b>${esc(o.doc)}</b><b class="bad">المتبقي ${fmtMoney(o.open)} ج</b></div>
        <div class="row-sub"><bdi dir="ltr">${o.date}</bdi> · المبلغ الأصلي ${fmtMoney(o.amount)}${o.open < o.amount ? ` · اتخصم منه ${fmtMoney(Math.round((o.amount - o.open) * 100) / 100)}` : ''} · عدّى عليها ${o.days} يوم</div></${o.kind === 'invoice' ? 'a' : 'div'}>`).join('')
        || '<div class="empty">مفيش فواتير مفتوحة</div>';
      if (ag.unapplied) html += `<div class="card">رصيد دائن للعميل مش متخصم من فواتير: ${fmtMoney(ag.unapplied)} ج</div>`;
    } else if (tab === 'inv') {
      html = [...d.invoices].sort((a, b) => b.date.localeCompare(a.date)).map((x) => `<a class="row-card" href="#/sale/${x.id}">
        <div class="row-top"><b>${x.number ? `فاتورة ${x.number}` : 'مسودة'}</b><span class="chip ${x.status}">${statusLabel[x.status]}</span></div>
        <div class="row-top"><span class="muted"><bdi dir="ltr">${x.date}</bdi></span><b>${fmtMoney(x.total)} ج</b></div></a>`).join('') || '<div class="empty">مفيش فواتير</div>';
    } else {
      html = [...d.payments].sort((a, b) => (b.date + b.at).localeCompare(a.date + a.at)).map((p) => `<div class="row-card">
        <div class="row-top"><b>${p.receiptNo ? `إيصال ${p.receiptNo}` : 'دفعة مع فاتورة'} · ${esc(accountLabel(p))}</b><b class="${p.status === 'cancelled' ? 'muted strike' : 'good'}">${fmtMoney(p.amount)} ج</b></div>
        <div class="row-sub"><bdi dir="ltr">${p.date}</bdi> · ${esc(p.note || '')}${p.status === 'cancelled' ? ` · <span class="bad">ملغية: ${esc(p.cancelReason || '')}</span>` : ''}</div>
        ${p.receiptNo ? `<a class="btn small" href="#/receipt/${p.id}">الإيصال / واتساب</a>` : ''}
        ${p.status !== 'cancelled' && !p.invoiceId && can('payments.cancel') ? `<button class="btn small danger post-btn" data-cancel="${p.id}">إلغاء الدفعة</button>` : ''}
      </div>`).join('') || '<div class="empty">مفيش دفعات</div>';
    }
    root.querySelector('#list').innerHTML = html;
  };
  root.querySelector('#seg').onclick = (e) => { if (e.target.dataset.t) { tab = e.target.dataset.t; draw(); } };
  root.querySelector('#list').onclick = (e) => {
    const pid = e.target.dataset.cancel; if (!pid) return;
    const reason = prompt('سبب إلغاء الدفعة؟ (هتتعكس في الخزنة)');
    if (reason === null) return;
    busy(e.target, async () => { await cancelPayment(pid, reason.trim()); toast('اتلغت الدفعة'); render(root, [id]); });
  };
  const pf = root.querySelector('#payForm');
  const pb = root.querySelector('#payBtn');
  if (pb) pb.onclick = () => { pf.hidden = !pf.hidden; if (!pf.hidden) pf.amount.focus(); };
  const pa = root.querySelector('#payAll');
  if (pa) pa.onclick = () => { pf.amount.value = bal; };
  pf.onsubmit = (e) => {
    e.preventDefault();
    busy(root.querySelector('#paySave'), async () => {
      const r = await receivePayment({ customerId: id, amount: numVal(pf.amount), ...pickAccount(pf.method.value), date: pf.date.value, note: pf.note.value.trim() });
      toast(`اتسجل إيصال ${r.receiptNo}`);
      await render(root, [id]);
      // كارت سريع للإيصال اللي لسه متسجل
      const done = document.createElement('div');
      done.className = 'card ok-card'; done.id = 'lastReceipt';
      done.innerHTML = `<b>اتسجل إيصال ${r.receiptNo}</b> <a class="btn primary" href="#/receipt/${r.id}">الإيصال / ابعته واتساب</a>`;
      root.querySelector('.page-head').after(done);
    });
  };
  if (!isCash) mountAdjust(root, { type: 'customer', id, bal, adjustments: d.adjustments, payments: d.payments, onDone: () => render(root, [id]) });
  draw();
}
