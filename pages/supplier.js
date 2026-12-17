import { partyData, paySupplier, cancelPayment } from '../lib/db.js';
import { balanceOf } from '../lib/ledger.js';
import { esc, busy, toast, numVal, today, statusLabel } from '../lib/ui.js';
import { fmtMoney } from '../lib/units.js';
import { mountAdjust } from '../lib/adjustui.js';
import { loadRefs, accountOptions, pickAccount, accountLabel } from '../lib/store.js';

export async function render(root, [id]) {
  const [d] = await Promise.all([partyData('supplier', id), loadRefs('accounts')]);
  const s = d.party;
  if (!s) { root.innerHTML = '<div class="card error">المورد مش موجود</div>'; return; }
  const bal = balanceOf(d.entries);
  let tab = 'inv';
  root.innerHTML = `
    <header class="page-head"><a class="btn" href="#/suppliers">رجوع</a><h1>${esc(s.name)}</h1><a class="btn" href="#/supplier/${id}/edit">تعديل</a></header>
    <div class="card">
      <div class="muted">${esc(s.phone || '')}${s.address ? ` · ${esc(s.address)}` : ''}</div>
      <div class="kv total"><span>المستحق للمورد</span><span class="${bal > 0 ? 'bad' : bal < 0 ? 'good' : ''}">${fmtMoney(bal)} ج${bal < 0 ? ' (ليك عنده)' : ''}</span></div>
    </div>
    <div class="actions">
      <button class="btn primary big" id="payBtn">سداد للمورد</button>
      <a class="btn big" href="#/statement/supplier/${id}">كشف حساب</a>
      <a class="btn big" href="#/purchase/new?s=${id}">فاتورة شراء</a>
    </div>
    <form class="card form post-only" id="payForm" hidden>
      <h2>سداد للمورد</h2>
      <div class="grid2">
        <label>المبلغ<input name="amount" inputmode="decimal" placeholder="0.00"></label>
        <label>الطريقة<select name="method">${accountOptions()}</select></label>
        <label>التاريخ<input type="date" name="date" value="${today()}"></label>
        <label>ملاحظة<input name="note"></label>
      </div>
      ${bal > 0 ? `<button type="button" class="btn link" id="payAll">سداد المستحق كله (${fmtMoney(bal)})</button>` : ''}
      <button class="btn primary big post-btn" id="paySave">تسجيل السداد</button>
    </form>
    <div class="seg" id="seg" style="margin-top:12px"><button data-t="inv" class="on">فواتير الشراء</button><button data-t="pay">المدفوعات</button><button data-t="ret">المرتجعات</button></div>
    <div id="list" class="list"></div>`;
  const draw = () => {
    root.querySelectorAll('#seg button').forEach((b) => b.classList.toggle('on', b.dataset.t === tab));
    let html;
    if (tab === 'inv') {
      html = [...d.invoices].sort((a, b) => b.date.localeCompare(a.date)).map((x) => `<a class="row-card" href="#/purchase/${x.id}">
        <div class="row-top"><b>${x.number ? `شراء ${x.number}` : 'مسودة'}${x.supplierRef ? ` · رقم المورد ${esc(x.supplierRef)}` : ''}</b><span class="chip ${x.status}">${statusLabel[x.status]}</span></div>
        <div class="row-top"><span class="muted"><bdi dir="ltr">${x.date}</bdi></span><b>${fmtMoney(x.total)} ج</b></div></a>`).join('') || '<div class="empty">مفيش فواتير شراء</div>';
    } else if (tab === 'pay') {
      html = [...d.payments].sort((a, b) => (b.date + b.at).localeCompare(a.date + a.at)).map((p) => `<div class="row-card">
        <div class="row-top"><b>${p.receiptNo ? `سند صرف ${p.receiptNo}` : 'دفعة مع فاتورة'} · ${esc(accountLabel(p))}</b><b class="${p.status === 'cancelled' ? 'muted strike' : ''}">${fmtMoney(p.amount)} ج</b></div>
        <div class="row-sub"><bdi dir="ltr">${p.date}</bdi> · ${esc(p.note || '')}${p.status === 'cancelled' ? ` · <span class="bad">ملغي: ${esc(p.cancelReason || '')}</span>` : ''}</div>
        ${p.status !== 'cancelled' && !p.invoiceId ? `<button class="btn small danger post-btn" data-cancel="${p.id}">إلغاء السداد</button>` : ''}</div>`).join('') || '<div class="empty">مفيش مدفوعات</div>';
    } else {
      html = d.returns.map((r) => `<div class="row-card"><div class="row-top"><b>مرتجع ${r.number} · فاتورة ${r.invoiceNumber}</b><b class="${r.status === 'cancelled' ? 'strike muted' : ''}">${fmtMoney(r.amount)} ج</b></div>
        <div class="row-sub"><bdi dir="ltr">${r.date}</bdi> · ${esc(r.reason)}</div></div>`).join('') || '<div class="empty">مفيش مرتجعات</div>';
    }
    root.querySelector('#list').innerHTML = html;
  };
  root.querySelector('#seg').onclick = (e) => { if (e.target.dataset.t) { tab = e.target.dataset.t; draw(); } };
  root.querySelector('#list').onclick = (e) => {
    const pid = e.target.dataset.cancel; if (!pid) return;
    const reason = prompt('سبب إلغاء السداد؟ (المبلغ هيرجع للخزنة)');
    if (reason === null) return;
    busy(e.target, async () => { await cancelPayment(pid, reason.trim()); toast('اتلغى السداد'); render(root, [id]); });
  };
  const pf = root.querySelector('#payForm');
  root.querySelector('#payBtn').onclick = () => { pf.hidden = !pf.hidden; if (!pf.hidden) pf.amount.focus(); };
  const pa = root.querySelector('#payAll');
  if (pa) pa.onclick = () => { pf.amount.value = bal; };
  pf.onsubmit = (e) => {
    e.preventDefault();
    busy(root.querySelector('#paySave'), async () => {
      const r = await paySupplier({ supplierId: id, amount: numVal(pf.amount), ...pickAccount(pf.method.value), date: pf.date.value, note: pf.note.value.trim() });
      toast(`اتسجل سند صرف ${r.receiptNo}`);
      render(root, [id]);
    });
  };
  mountAdjust(root, { type: 'supplier', id, bal, adjustments: d.adjustments, payments: d.payments, onDone: () => render(root, [id]) });
  draw();
}
