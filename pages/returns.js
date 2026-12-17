import { loadRefs, store } from '../lib/store.js';
import { listAll, cancelReturn } from '../lib/db.js';
import { esc, busy, toast, today } from '../lib/ui.js';
import { exportSheet } from '../lib/excel.js';
import { fmtMoney, formatQty } from '../lib/units.js';

export async function render(root) {
  await loadRefs('warehouses');
  const all = (await listAll('returns')).sort((a, b) => (b.date + b.at).localeCompare(a.date + a.at));
  let kind = 'all';
  root.innerHTML = `
    <header class="page-head"><a class="btn" href="#/more">رجوع</a><h1>المرتجعات</h1><button class="btn" id="xl">إكسل</button></header>
    <div class="actions"><a class="btn primary big" href="#/return/new?kind=sale">+ مرتجع من عميل</a><a class="btn big" href="#/return/new?kind=purchase">+ مرتجع لمورد</a></div>
    <div class="seg" id="seg" style="margin-top:12px"><button data-k="all" class="on">الكل</button><button data-k="sale">من عملاء</button><button data-k="purchase">لموردين</button></div>
    <div id="list" class="list"></div>`;
  const draw = () => {
    root.querySelectorAll('#seg button').forEach((b) => b.classList.toggle('on', b.dataset.k === kind));
    root.querySelector('#list').innerHTML = all.filter((r) => kind === 'all' || r.kind === kind).map((r) => `
      <div class="row-card">
        <div class="row-top"><b>مرتجع ${r.number} · ${r.kind === 'sale' ? 'من' : 'لـ'} ${esc(r.partyName)}</b><b class="${r.status === 'cancelled' ? 'strike muted' : ''}">${fmtMoney(r.amount)} ج</b></div>
        <div class="row-sub"><bdi dir="ltr">${r.date}</bdi> · <a href="#/${r.kind === 'sale' ? 'sale' : 'purchase'}/${r.invoiceId}">فاتورة ${r.kind === 'sale' ? 'بيع' : 'شراء'} ${r.invoiceNumber}</a> · ${esc(r.reason)}</div>
        <div class="row-sub">${r.lines.map((l) => `${esc(l.itemName)}: ${formatQty(l.qtyMeters, l.topSize)}${l.picks?.length ? ` (توب ${l.picks.map((p) => esc(p.no)).join('، ')})` : ''}`).join(' · ')}</div>
        ${r.status === 'cancelled' ? `<div class="row-sub bad">ملغي: ${esc(r.cancelReason || '')}</div>` : `<button class="btn small danger post-btn" data-cancel="${r.id}">إلغاء المرتجع</button>`}
      </div>`).join('') || '<div class="empty">مفيش مرتجعات</div>';
  };
  root.querySelector('#seg').onclick = (e) => { if (e.target.dataset.k) { kind = e.target.dataset.k; draw(); } };
  root.querySelector('#list').onclick = (e) => {
    const id = e.target.dataset.cancel; if (!id) return;
    const reason = prompt('سبب إلغاء المرتجع؟ (المخزون والحساب هيرجعوا زي ما كانوا)');
    if (reason === null) return;
    busy(e.target, async () => { await cancelReturn(id, reason.trim(), store.warehouses); toast('اتلغى المرتجع'); render(root); });
  };
  root.querySelector('#xl').onclick = (e) => busy(e.target, () => exportSheet(`المرتجعات ${today()}`, 'المرتجعات',
    ['الرقم', 'النوع', 'التاريخ', 'العميل/المورد', 'رقم الفاتورة', 'القيمة', 'السبب', 'الحالة'],
    all.filter((r) => kind === 'all' || r.kind === kind).map((r) => [r.number, r.kind === 'sale' ? 'من عميل' : 'لمورد', r.date, r.partyName, r.invoiceNumber, r.amount, r.reason, r.status === 'cancelled' ? 'ملغي' : ''])));
  draw();
}
