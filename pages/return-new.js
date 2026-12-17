import { loadRefs, store } from '../lib/store.js';
import { listAll, getOne, returnPreview, createReturn, lineTops } from '../lib/db.js';
import { esc, busy, toast, numVal, today } from '../lib/ui.js';
import { fmtMoney, formatQty, formatEntered, r2, fmtNum } from '../lib/units.js';

const K = {
  sale: { coll: 'salesInvoices', title: 'مرتجع من عميل', party: 'customerName', hint: 'البضاعة هترجع المخزن، والمبلغ هيتخصم من حساب العميل بنفس سعر البيع' },
  purchase: { coll: 'purchaseInvoices', title: 'مرتجع لمورد', party: 'supplierName', hint: 'البضاعة هتطلع من المخزن، والمبلغ هيتخصم من المستحق للمورد بنفس سعر الشراء' },
};

export async function render(root) {
  await loadRefs('warehouses');
  const qs = new URLSearchParams(location.hash.split('?')[1] || '');
  const kind = qs.get('kind') === 'purchase' ? 'purchase' : 'sale';
  const k = K[kind];
  const invs = (await listAll(k.coll)).filter((x) => x.status === 'posted').sort((a, b) => b.number - a.number);
  let invId = qs.get('inv') || '';
  root.innerHTML = `
    <header class="page-head"><a class="btn" href="#/returns">رجوع</a><h1>${k.title}</h1></header>
    <div class="seg"><a class="btn ${kind === 'sale' ? 'primary' : ''}" href="#/return/new?kind=sale">من عميل</a><a class="btn ${kind === 'purchase' ? 'primary' : ''}" href="#/return/new?kind=purchase">لمورد</a></div>
    <div class="card form">
      <label>دوّر برقم التوب<input id="topQ" inputmode="search" autocomplete="off" placeholder="رقم التوب اللي راجع"></label>
      <div class="muted" id="topRes"></div>
      <label>الفاتورة<select id="inv"><option value="">اختار الفاتورة…</option>${invs.map((x) => `<option value="${x.id}" ${x.id === invId ? 'selected' : ''}>${x.number} · ${esc(x[k.party])} · ${x.date} · ${fmtMoney(x.total)}</option>`).join('')}</select></label>
      <small class="muted">${k.hint}</small>
    </div>
    <div id="body"></div>`;
  const body = root.querySelector('#body');
  const show = async () => {
    invId = root.querySelector('#inv').value;
    if (!invId) { body.innerHTML = ''; return; }
    const inv = await getOne(k.coll, invId);
    const done = inv.returnedLines || [];
    body.innerHTML = `
      <form id="f" class="form">
        ${inv.lines.map((l, i) => {
          const rem = r2(l.qtyMeters - (done[i]?.qtyMeters || 0));
          return `<div class="card" data-i="${i}">
            <div class="row-top"><b>${esc(l.itemName)}</b><span class="code">${esc(l.itemCode)}</span></div>
            <div class="row-sub">في الفاتورة: ${formatEntered(l.tops, l.meters)} · قيمة البند ${fmtMoney(l.lineTotal)}${done[i]?.qtyMeters ? ` · اترجع قبل كده ${formatQty(done[i].qtyMeters, l.topSize)}` : ''}</div>
            <div class="row-sub">المتاح للإرجاع: <b>${formatQty(rem, l.topSize)}</b></div>
            ${rem > 0 && lineTops(l) ? `<div class="ret-tops">${lineTops(l).map((t) => {
              const left = r2(t.take - Number(done[i]?.picks?.[t.no] || 0));
              const hit = topQ && t.no === topQ;
              return `<div class="tops-row ret-row${hit ? ' hit' : ''}"><b>توب ${esc(t.no)}</b><span class="muted">${kind === 'sale' ? 'خرج' : 'دخل'} ${fmtNum(t.take)} م${left < t.take ? ` · المتاح ${fmtNum(left)}` : ''}</span>
                ${left > 0 ? `<input data-no="${esc(t.no)}" inputmode="decimal" placeholder="متر" value="${hit ? left : ''}"><button type="button" class="btn small" data-all="${left}">كله</button>` : '<span class="muted">اترجع كله</span>'}</div>`;
            }).join('')}</div><div class="muted" data-amt></div>` : rem > 0 ? `<div class="grid2">
              <label>توب (${l.topSize} م)<input data-k="tops" inputmode="numeric" placeholder="0"></label>
              <label>متر<input data-k="meters" inputmode="decimal" placeholder="0.00"></label>
            </div><div class="muted" data-amt></div>` : ''}
          </div>`;
        }).join('')}
        <div class="card">
          <div class="grid2">
            <label>التاريخ<input type="date" name="date" value="${today()}"></label>
            <label>السبب<input name="reason" placeholder="مثلاً: عيب في القماش"></label>
          </div>
          <div class="kv total"><span>قيمة المرتجع</span><span id="total">0.00 ج</span></div>
          <button class="btn primary big post-btn" id="save">تسجيل المرتجع</button>
        </div>
      </form>`;
    const f = body.querySelector('#f');
    const req = () => [...f.querySelectorAll('[data-i]')].map((el) => {
      const byNo = [...el.querySelectorAll('[data-no]')];
      if (byNo.length) return { lineIndex: +el.dataset.i, picks: byNo.map((x) => ({ no: x.dataset.no, meters: numVal(x) })).filter((p) => p.meters) };
      const t = el.querySelector('[data-k=tops]');
      return t ? { lineIndex: +el.dataset.i, tops: numVal(t), meters: numVal(el.querySelector('[data-k=meters]')) } : null;
    }).filter((x) => x && (x.picks ? x.picks.length : x.tops || x.meters));
    f.onclick = (e) => { const b = e.target.closest('[data-all]'); if (!b) return; b.previousElementSibling.value = b.dataset.all; f.oninput(); };
    f.oninput = () => {
      const pv = returnPreview(inv, req());
      f.querySelectorAll('[data-amt]').forEach((el) => { el.textContent = ''; el.classList.remove('bad'); });
      let tot = 0;
      for (const x of pv) {
        const el = f.querySelector(`[data-i="${x.lineIndex}"] [data-amt]`);
        if (x.error) { el.textContent = x.error; el.classList.add('bad'); } else { el.textContent = `= ${formatQty(x.qtyMeters, x.topSize)} · ${fmtMoney(x.amount)} ج`; tot += Math.round(x.amount * 100); }
      }
      body.querySelector('#total').textContent = `${fmtMoney(tot / 100)} ج`;
    };
    f.onsubmit = (e) => {
      e.preventDefault();
      busy(body.querySelector('#save'), async () => {
        const r = await createReturn({ kind, invoiceId: invId, date: f.date.value, reason: f.reason.value.trim(), lines: req(), warehouses: store.warehouses });
        toast(`اتسجل مرتجع ${r.number} بقيمة ${fmtMoney(r.amount)} ج`);
        location.hash = '#/returns';
      });
    };
    if (topQ) f.oninput();
  };
  let topQ = '';
  root.querySelector('#inv').onchange = () => { topQ = ''; show(); };
  // البحث برقم التوب: الفواتير اللي التوب ده طلع فيها (أو دخل بيها)
  root.querySelector('#topQ').oninput = (e) => {
    const no = e.target.value.trim();
    const res = root.querySelector('#topRes');
    if (!no) { res.textContent = ''; return; }
    const hits = invs.filter((x) => x.lines.some((l) => (lineTops(l) || []).some((t) => t.no === no)));
    res.innerHTML = hits.length ? `التوب ${esc(no)} في: ${hits.map((x) => `<button type="button" class="btn small" data-goinv="${x.id}">فاتورة ${x.number} · ${esc(x[k.party])}</button>`).join(' ')}` : `مفيش فاتورة مرحّلة فيها توب ${esc(no)}`;
    if (hits.length === 1) { root.querySelector('#inv').value = hits[0].id; topQ = no; show(); }
  };
  root.querySelector('#topRes').onclick = (e) => { const b = e.target.closest('[data-goinv]'); if (!b) return; root.querySelector('#inv').value = b.dataset.goinv; topQ = root.querySelector('#topQ').value.trim(); show(); };
  if (invId) await show();
}
