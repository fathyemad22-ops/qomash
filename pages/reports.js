import { listAll, allCustomersData } from '../lib/db.js';
import { weeklyDue, reportWeekStart, creditSetting } from '../lib/credit.js';
import { loadRefs, store, itemsById, whName } from '../lib/store.js';
import { salesByPeriod, salesByItem, salesByCustomer, profit, saleCostMap, stagnant, itemMovement, realProfit, salesByUser, expensesByCat, cashFlow } from '../lib/reports.js';
import { MOVE_CATS } from '../lib/accounts.js';
import { exportSheet } from '../lib/excel.js';
import { esc, busy, today } from '../lib/ui.js';
import { fmtMoney, fmtNum, formatQty } from '../lib/units.js';
import { itemOptions, findItem } from './stock.js';

const TABS = [['period', 'مبيعات فترة'], ['item', 'بالصنف'], ['customer', 'بالعميل'], ['real', 'المكسب الحقيقي'], ['profit', 'المكسب بالصنف'], ['users', 'مبيعات الموظفين'], ['expenses', 'المصروفات بالبند'], ['cash', 'النقدية الداخلة والخارجة'], ['stagnant', 'مخزون راكد'], ['movement', 'حركة صنف'], ['weekly', 'المستحق الأسبوعي']];
const typeLabel = { in: 'إضافة', out: 'صرف', adjust: 'جرد', transfer: 'تحويل', return: 'مرتجع' };
const refLabel = { salesInvoice: 'فاتورة بيع', purchaseInvoice: 'فاتورة شراء', salesReturn: 'مرتجع بيع', purchaseReturn: 'مرتجع شراء', import: 'استيراد', manual: 'يدوي' };
let tab = 'period';

export async function render(root) {
  const [, invoices, returns, moves, parties, expenses, cashMoves, users] = await Promise.all([loadRefs('items', 'warehouses', 'settings'), listAll('salesInvoices'), listAll('returns'), listAll('stockMoves'), allCustomersData(), listAll('expenses'), listAll('cashMoves'), listAll('users')]);
  const byId = itemsById();
  const t = today();
  root.innerHTML = `
    <header class="page-head no-print"><a class="btn" href="#/dashboard">رجوع</a><h1>التقارير</h1></header>
    <div class="seg no-print" id="seg">${TABS.map(([k, l]) => `<button data-t="${k}" class="${k === tab ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="card no-print" id="filters">
      <div class="grid2">
        <label data-f="range">من<input type="date" id="from" value="${t.slice(0, 8)}01"></label>
        <label data-f="range">إلى<input type="date" id="to" value="${t}"></label>
        <label data-f="group">التجميع<select id="group"><option value="day">يومي</option><option value="week">أسبوعي (من السبت)</option><option value="month">شهري</option></select></label>
        <label data-f="week">الأسبوع اللي فيه يوم<input type="date" id="week" value="${t}"></label>
        <label data-f="days">متباعش منه من (يوم)<input id="days" inputmode="numeric" value="60"></label>
        <label data-f="item">الصنف<input id="item" list="itemsList" placeholder="اكتب الكود أو الاسم" autocomplete="off"></label>
        <label data-f="wh">المخزن<select id="wh"><option value="">كل المخازن</option>${store.warehouses.map((w) => `<option value="${w.id}">${esc(w.name)}</option>`).join('')}</select></label>
      </div>
      <datalist id="itemsList">${itemOptions()}</datalist>
      <div class="actions"><button class="btn primary" id="pr">طباعة / PDF</button><button class="btn" id="xl">تصدير إكسل</button></div>
    </div>
    <article class="card stmt" id="out"></article>`;
  const $ = (s) => root.querySelector(s);
  const show = { period: ['range', 'group'], item: ['range'], customer: ['range'], profit: ['range'], real: ['range'], users: ['range'], expenses: ['range'], cash: ['range'], stagnant: ['days'], movement: ['range', 'item', 'wh'], weekly: ['week'] };
  let current = null; // { title, cols, rows, total }

  const build = () => {
    const from = $('#from').value, to = $('#to').value;
    const rangeTxt = `من ${from || 'البداية'} إلى ${to || 'الآن'}`;
    if (tab === 'period') {
      const g = $('#group').value;
      const r = salesByPeriod(invoices, returns, from, to, g);
      return { title: `مبيعات ${g === 'day' ? 'يومية' : g === 'week' ? 'أسبوعية' : 'شهرية'} ${rangeTxt}`, cols: [['key', g === 'week' ? 'الأسبوع (يبدأ)' : g === 'month' ? 'الشهر' : 'اليوم'], ['count', 'عدد الفواتير', 'int'], ['sales', 'المبيعات (من غير ضريبة)', 'money'], ['returns', 'المرتجعات (من غير ضريبة)', 'money'], ['net', 'الصافي', 'money']], rows: r.rows, total: { key: 'الإجمالي', ...r.total } };
    }
    if (tab === 'item') {
      const r = salesByItem(invoices, returns, from, to);
      return { title: `المبيعات بالصنف ${rangeTxt}`, cols: [['code', 'الكود'], ['name', 'الصنف'], ['netMeters', 'صافي الأمتار', 'qty'], ['value', 'المبيعات (من غير ضريبة)', 'money'], ['retValue', 'المرتجعات (من غير ضريبة)', 'money'], ['netValue', 'الصافي', 'money']], rows: r.rows, total: { code: 'الإجمالي', ...r.total } };
    }
    if (tab === 'customer') {
      const r = salesByCustomer(invoices, returns, from, to);
      return { title: `المبيعات بالعميل ${rangeTxt}`, cols: [['name', 'العميل'], ['count', 'عدد الفواتير', 'int'], ['sales', 'المبيعات (من غير ضريبة)', 'money'], ['returns', 'المرتجعات (من غير ضريبة)', 'money'], ['net', 'الصافي', 'money']], rows: r.rows, total: { name: 'الإجمالي', ...r.total } };
    }
    if (tab === 'real') {
      const r = realProfit({ invoices, returns, moves, expenses }, from, to, byId);
      const L = [['المبيعات (من غير ضريبة، والشحن جواها)', r.sales], ['− المرتجعات (من غير ضريبة)', -r.returns], ['− تكلفة البضاعة المباعة (بعد المرتجع، والنقل جواها)', -r.cost], ['− المصاريف', -r.expenses], [r.shortage < 0 ? '+ زيادة جرد' : '− عجز جرد (بالتكلفة)', -r.shortage]];
      return { title: `المكسب الحقيقي ${rangeTxt}`, note: `المكسب = المبيعات − المرتجعات − التكلفة − المصاريف − عجز الجرد. المبيعات في كل التقارير من غير ضريبة.${r.tax ? ` الضريبة المحصّلة في الفترة ${fmtMoney(r.tax)} (مش داخلة في المكسب).` : ''}`, cols: [['label', 'البند'], ['amount', 'المبلغ', 'money']], rows: L.map(([label, amount]) => ({ label, amount })), total: { label: 'المكسب الحقيقي', amount: r.profit } };
    }
    if (tab === 'users') {
      const r = salesByUser(invoices, returns, users, from, to);
      return { title: `مبيعات الموظفين ${rangeTxt}`, note: 'الفاتورة بتتحسب على اللي رحّلها (والتعديل على اللي رحّل التعديل). المرتجع بيتخصم من صاحب الفاتورة.', cols: [['name', 'الموظف'], ['count', 'عدد الفواتير', 'int'], ['sales', 'المبيعات (من غير ضريبة)', 'money'], ['returns', 'المرتجعات (من غير ضريبة)', 'money'], ['net', 'الصافي', 'money']], rows: r.rows, total: { name: 'الإجمالي', ...r.total } };
    }
    if (tab === 'expenses') {
      const r = expensesByCat(expenses, from, to);
      return { title: `المصروفات بالبند ${rangeTxt}`, note: 'من غير الملغي. نقل المشتريات مش هنا (داخل في تكلفة البضاعة).', cols: [['category', 'البند'], ['count', 'العدد', 'int'], ['amount', 'المبلغ', 'money']], rows: r.rows, total: { category: 'الإجمالي', ...r.total } };
    }
    if (tab === 'cash') {
      const r = cashFlow(cashMoves, from, to, MOVE_CATS);
      return { title: `النقدية الداخلة والخارجة ${rangeTxt}`, note: 'كل الحسابات (كاش وفودافون وبنك). التحويل بين الحسابات بيطلع داخل وخارج بنفس المبلغ، والإلغاءات في سطر «عكس حركة».', cols: [['name', 'النوع'], ['in', 'داخل', 'money'], ['out', 'خارج', 'money'], ['net', 'الصافي', 'money']], rows: r.rows, total: { name: 'الإجمالي', ...r.total } };
    }
    if (tab === 'profit') {
      const r = profit(invoices, returns, saleCostMap(moves), from, to, byId);
      return { title: `المكسب بالصنف ${rangeTxt}`, note: 'الربح = صافي سعر البيع (بعد الخصومات والمرتجعات) − الأمتار × متوسط تكلفة المتر وقت البيع. من غير المصاريف (شوف «المكسب الحقيقي»). السطور الحرة والشحن في سطرين لوحدهم عشان الإجمالي يساوي المبيعات.', cols: [['code', 'الكود'], ['name', 'الصنف'], ['meters', 'الأمتار', 'qty'], ['revenue', 'المبيعات (من غير ضريبة)', 'money'], ['cost', 'التكلفة', 'money'], ['profit', 'الربح', 'money'], ['margin', 'الهامش %', 'pct']], rows: r.rows, total: { code: 'الإجمالي', ...r.total } };
    }
    if (tab === 'stagnant') {
      const dv = $('#days').value.trim(), dn = Number(dv);
      const days = dv !== '' && Number.isInteger(dn) && dn >= 0 ? dn : 60;
      const r = stagnant(store.items, moves, t, days);
      return { title: `مخزون راكد: أصناف متباعش منها من ${days} يوم أو أكتر`, cols: [['code', 'الكود'], ['name', 'الصنف'], ['stockFmt', 'الرصيد'], ['lastSale', 'آخر بيع'], ['idleDays', 'أيام من غير بيع', 'int'], ['value', 'القيمة بالتكلفة', 'money']], rows: r.rows.map((x) => ({ ...x, stockFmt: formatQty(x.stockMeters, x.topSize), lastSale: x.lastSale || 'متباعش خالص' })), total: { code: 'الإجمالي', value: r.total.value } };
    }
    if (tab === 'weekly') {
      const ws = reportWeekStart($('#week').value || t, creditSetting(store.settings, 'installmentDay'));
      const r = weeklyDue(parties, store.settings, ws, t);
      return { title: `المستحق الأسبوعي: من \u200E${ws} إلى \u200E${r.to}`, note: `القسط بيستحق آخر يوم في الأسبوع. "المطلوب" = اللي لازم يتدفع في الأسبوع ده عشان العميل يبقى منتظم (المتأخر + قسط الأسبوع − أي دفع زيادة قبل كده).${r.to > t ? ' الأسبوع لسه مخلصش: المدفوع لحد النهارده.' : ''}`,
        cols: [['name', 'العميل'], ['weekly', 'القسط', 'money'], ['before', 'متأخر من قبل', 'money'], ['weekInst', 'قسط الأسبوع', 'money'], ['needed', 'المطلوب', 'money'], ['paid', 'اتدفع في الأسبوع', 'money'], ['remaining', 'الباقي', 'money'], ['balance', 'الرصيد الكلي', 'money']],
        rows: r.rows, total: { name: 'الإجمالي', ...r.total, weekly: '', balance: '' } };
    }
    const it = findItem($('#item').value);
    if (!it) return { title: 'حركة صنف', empty: 'اختار الصنف الأول', cols: [], rows: [] };
    const wh = $('#wh').value;
    const r = itemMovement(moves, it.id, from, to, wh);
    return { title: `حركة صنف: ${it.code} — ${it.name}${wh ? ` (${whName(wh)})` : ''} ${rangeTxt}`, note: `الرصيد في الآخر: ${formatQty(r.closing, it.topSize)}`,
      cols: [['date', 'التاريخ'], ['kind', 'النوع'], ['doc', 'المستند / البيان'], ['wh', 'المخزن'], ['inQty', 'وارد (متر)', 'qty'], ['outQty', 'منصرف (متر)', 'qty'], ['balance', 'الرصيد (متر)', 'qty']],
      rows: r.rows.map((x) => (x.opening ? { date: x.date, kind: 'رصيد أول الفترة', doc: '', wh: '', inQty: '', outQty: '', balance: x.balance } : { date: x.date, kind: typeLabel[x.type] || x.type, doc: `${refLabel[x.refType] || ''} ${x.note || ''}`.trim(), wh: whName(x.warehouseId), inQty: x.inQty || '', outQty: x.outQty || '', balance: x.balance })),
      total: { date: 'الإجمالي', inQty: r.totalIn, outQty: r.totalOut, balance: r.closing } };
  };
  const fmt = (v, type) => (v === '' || v == null ? '' : type === 'money' ? fmtMoney(v) : type === 'qty' ? fmtNum(v) : type === 'pct' ? `${fmtNum(v, 1)}%` : type === 'int' ? String(v) : esc(v));
  const draw = () => {
    root.querySelectorAll('#seg button').forEach((b) => b.classList.toggle('on', b.dataset.t === tab));
    root.querySelectorAll('[data-f]').forEach((el) => { el.hidden = !show[tab].includes(el.dataset.f); });
    current = build();
    const c = current;
    $('#out').innerHTML = `<h2>${esc(c.title)}</h2>${c.note ? `<p class="muted">${esc(c.note)}</p>` : ''}
      ${c.empty ? `<div class="empty">${c.empty}</div>` : `<div class="report-wrap"><div class="scroll-hint" hidden>← زحلق الجدول لباقي الأعمدة (اسم العميل/الصنف ثابت)</div><div class="table-scroll"><table class="report-table"><thead><tr>${c.cols.map(([, l, ty]) => `<th class="${ty ? 'num' : ''}">${l}</th>`).join('')}</tr></thead>
      <tbody>${c.rows.map((r) => `<tr>${c.cols.map(([k, , ty]) => `<td class="${ty ? 'num' : ''}">${k === 'date' || k === 'key' || k === 'lastSale' ? `<bdi dir="ltr">${esc(r[k])}</bdi>` : fmt(r[k], ty)}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${c.cols.length}">مفيش بيانات في الفترة دي</td></tr>`}</tbody>
      ${c.total ? `<tfoot><tr>${c.cols.map(([k, , ty]) => `<td class="${ty ? 'num' : ''}">${c.total[k] != null ? fmt(c.total[k], ty) : ''}</td>`).join('')}</tr></tfoot>` : ''}</table></div></div>`}`;
    const sc = $('#out .table-scroll');
    if (sc) $('#out .scroll-hint').hidden = sc.scrollWidth <= sc.clientWidth + 1;
  };
  $('#seg').onclick = (e) => { if (e.target.dataset.t) { tab = e.target.dataset.t; draw(); } };
  $('#filters').onchange = draw;
  $('#item').oninput = () => { if (findItem($('#item').value)) draw(); };
  $('#pr').onclick = () => window.print();
  $('#xl').onclick = (e) => busy(e.target, () => {
    const c = current;
    if (c.empty) throw new Error(c.empty);
    const val = (r, k, ty) => (ty && r[k] !== '' && r[k] != null ? Number(r[k]) : r[k] ?? '');
    return exportSheet(c.title, TABS.find(([k]) => k === tab)[1], c.cols.map(([, l]) => l),
      [...c.rows.map((r) => c.cols.map(([k, , ty]) => val(r, k, ty))), ...(c.total ? [c.cols.map(([k, , ty]) => val(c.total, k, ty))] : [])],
      [store.settings.officeName || '', c.title, ...(c.note ? [c.note] : [])]);
  });
  draw();
}
