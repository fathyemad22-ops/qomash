import { listAll, allCustomersData } from '../lib/db.js';
import { aging, balanceOf } from '../lib/ledger.js';
import { dashboard } from '../lib/reports.js';
import { loadRefs, store } from '../lib/store.js';
import { esc, today } from '../lib/ui.js';
import { can } from '../lib/perms.js';
import { fmtMoney, formatQty } from '../lib/units.js';

export async function render(root) {
  const t = today();
  const [, invoices, payments, expenses, cashMoves, custs] = await Promise.all([
    loadRefs('items', 'settings'), listAll('salesInvoices'), listAll('payments'), can('expenses') ? listAll('expenses') : [], listAll('cashMoves'), allCustomersData(),
  ]);
  const termsDays = Number(store.settings.paymentTermsDays || 30);
  const agingByCustomer = custs.map((d) => ({ customerId: d.party.id, name: d.party.name, balance: balanceOf(d.entries), open: aging(d.entries, t).open }));
  const D = dashboard({ invoices, payments, expenses, cashMoves, items: store.items, agingByCustomer, today: t, termsDays });
  const tile = (label, value, href, cls = '') => `<a class="tile ${cls}" href="${href}"><small>${label}</small><b>${fmtMoney(value)}</b></a>`;
  root.innerHTML = `
    <header class="page-head"><h1>${esc(store.settings.officeName || 'الرئيسية')}</h1><span class="muted"><bdi dir="ltr">${t}</bdi></span></header>
    <div class="tiles">
      ${tile(`مبيعات النهاردة (${D.salesCount})`, D.salesToday, '#/sales')}
      ${tile('تحصيلات النهاردة', D.collectionsToday, '#/customers')}
      ${can('expenses') ? tile('مصاريف النهاردة', D.expensesToday, '#/expenses') : ''}
      ${can('cash') ? tile('حركة الكاش النهاردة (داخل − خارج)', D.netCashToday, '#/cash', 'accent') : ''}
    </div>
    <a class="btn primary big wide" href="#/sale/new">+ فاتورة بيع</a>
    <div class="card"><div class="row-top"><h2>أعلى 5 عملاء مديونية</h2><a href="#/customers">الكل</a></div>
      ${D.debtors.map((r, i) => `<a class="kv link-row" href="#/customer/${r.customerId}"><span>${i + 1}. ${esc(r.name)}</span><b class="bad">${fmtMoney(r.balance)}</b></a>`).join('') || '<div class="empty">مفيش مديونيات</div>'}
    </div>
    <div class="card"><div class="row-top"><h2>فواتير متأخرة (أكتر من ${termsDays} يوم)</h2><span class="chip">${D.overdue.length}</span></div>
      ${D.overdue.slice(0, 10).map((o) => `<a class="kv link-row" href="#/sale/${o.id}"><span>${esc(o.doc)} · ${esc(o.customerName)}<br><small class="muted">متأخرة ${o.lateDays} يوم · من <bdi dir="ltr">${o.date}</bdi></small></span><b class="bad">${fmtMoney(o.open)}</b></a>`).join('') || '<div class="empty">مفيش فواتير متأخرة</div>'}
      ${D.overdue.length > 10 ? '<a href="#/aging">كل أعمار الديون</a>' : ''}
    </div>
    <div class="card"><div class="row-top"><h2>أصناف تحت الحد الأدنى</h2><span class="chip">${D.low.length}</span></div>
      ${D.low.slice(0, 10).map((i) => `<a class="kv link-row" href="#/item/${i.id}"><span>${esc(i.name)} <small class="muted">${esc(i.code)}</small></span><span class="bad">${formatQty(i.stockMeters || 0, i.topSize)}</span></a>`).join('') || '<div class="empty">كل الأصناف فوق الحد الأدنى</div>'}
    </div>
    ${can('reports') ? '<a class="btn big wide" href="#/reports">التقارير</a>' : ''}`;
}
