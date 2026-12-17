// قيود يدوية مدين/دائن على حساب عميل أو مورد: زرار + فورم بمعاينة الرصيد قبل وبعد + قائمة القيود بإلغاء بسبب (فورم صغير)
import { addAdjustment, cancelAdjustment, BOUNCED } from './db.js';
import { esc, busy, toast, numVal, today } from './ui.js';
import { fmtMoney } from './units.js';
import { can } from './perms.js';
import { accountOptions, pickAccount, accountLabel } from './store.js';

const KINDS = [BOUNCED, 'خصم', 'تعويض', 'تسوية'];
const WORDS = {
  customer: { up: 'يزوّد اللي عليه', down: 'يقلّل اللي عليه', pos: 'عليه', neg: 'ليه عندك', cash: 'سجّل خروج المبلغ من الخزنة في نفس العملية', doc: 'إيصال' },
  supplier: { up: 'يزوّد اللي علينا له', down: 'يقلّل اللي علينا له', pos: 'علينا له', neg: 'ليك عنده', cash: 'سجّل رجوع المبلغ للخزنة في نفس العملية', doc: 'سند صرف' },
};
const balTxt = (w, b) => `${fmtMoney(Math.abs(b))} ج ${b > 0 ? w.pos : b < 0 ? w.neg : '(خالص)'}`;

export function mountAdjust(root, { type, id, bal, adjustments, payments = [], onDone }) {
  const w = WORDS[type];
  const list = [...adjustments].sort((a, b) => (b.date + (b.at || '')).localeCompare(a.date + (a.at || '')));
  const pays = payments.filter((p) => p.status !== 'cancelled' && !p.bouncedBy).sort((a, b) => (b.date + (b.at || '')).localeCompare(a.date + (a.at || '')));
  const payName = (p) => `${p.receiptNo ? `${w.doc} ${p.receiptNo}` : 'دفعة مع فاتورة'} · ${fmtMoney(p.amount)} ج · ${accountLabel(p)} · ${p.date}`;
  const box = document.createElement('section');
  box.id = 'adjBox';
  box.innerHTML = `
    ${can('adjust') ? '<button class="btn big" id="adjBtn" type="button">قيد يدوي (شيك راجع / خصم / تعويض)</button>' : ''}
    <form class="card form post-only" id="adjForm" hidden>
      <h2>قيد يدوي على الحساب</h2>
      <div class="seg" id="adjEff"><button type="button" data-e="1">${w.up}</button><button type="button" data-e="-1">${w.down}</button></div>
      <div class="grid2">
        <label>النوع<input name="kind" list="adjKinds" placeholder="${BOUNCED}"><datalist id="adjKinds">${KINDS.map((k) => `<option value="${k}">`).join('')}</datalist></label>
        <label>المبلغ<input name="amount" inputmode="decimal" placeholder="0.00"></label>
        <label>التاريخ<input type="date" name="date" value="${today()}" max="${today()}"></label>
        <label>السبب (إلزامي)<input name="reason"></label>
      </div>
      <fieldset id="bounceBox" hidden>
        <legend>الشيك الراجع والخزنة</legend>
        <label class="check"><input type="checkbox" name="bCash"> ${w.cash}</label>
        <div class="grid2" id="bWhere">
          <label>الدفعة الأصلية<select name="bPay"><option value="">— مفيش دفعة مرتبطة —</option>${pays.map((p) => `<option value="${p.id}">${esc(payName(p))}</option>`).join('')}</select></label>
          <label id="bAccL">الحساب<select name="bAcc">${accountOptions()}</select></label>
        </div>
        <div class="muted" id="bNote"></div>
      </fieldset>
      <div class="kv"><span>الرصيد قبل</span><span id="adjBefore">${balTxt(w, bal)}</span></div>
      <div class="kv total"><span>الرصيد بعد</span><span id="adjAfter">—</span></div>
      <div class="muted" id="adjCashNote">القيد بيأثر على الحساب بس، من غير أي حركة في الخزنة.</div>
      <button class="btn primary big post-btn" id="adjSave">تسجيل القيد</button>
    </form>
    ${list.length ? `<h2>القيود اليدوية</h2><div class="list" id="adjList">${list.map((a) => `<div class="row-card" data-adj="${a.id}">
      <div class="row-top"><b>قيد ${a.number} · ${esc(a.kind)} · ${a.effect > 0 ? w.up : w.down}</b><b class="${a.status === 'cancelled' ? 'muted strike' : ''}">${fmtMoney(a.amount)} ج</b></div>
      <div class="row-sub"><bdi dir="ltr">${a.date}</bdi> · ${esc(a.reason)}${a.cash ? ` · ${a.cash.direction === 'out' ? 'خرج من' : 'رجع لـ'} ${esc(accountLabel(a.cash))}${a.cash.receiptNo ? ` (${w.doc} ${a.cash.receiptNo})` : ''}` : ''}${a.status === 'cancelled' ? ` · <span class="bad">ملغي: ${esc(a.cancelReason || '')}</span> · <span class="muted" data-rev>${a.cash ? `اتعكس بتاريخ <bdi dir="ltr">${(a.cancelledAt || '').slice(0, 10)}</bdi> (حركة الخزنة) · ` : ''}اتلغى يوم <bdi dir="ltr">${(a.cancelledAt || '').slice(0, 10)}</bdi> واتشال من الرصيد من تاريخه الأصلي</span>` : ''}</div>
      ${a.status !== 'cancelled' && can('adjust') ? `<button type="button" class="btn small danger post-btn" data-adjcancel="${a.id}">إلغاء القيد</button>
      <form class="form adj-cancel" data-cform="${a.id}" hidden>
        <label>سبب الإلغاء (إلزامي)<input name="reason"></label>
        <div class="muted">${a.cash ? 'حركة الخزنة بتاعته هتتعكس كمان.' : 'الرصيد هيرجع زي ما كان قبل القيد.'}</div>
        <button class="btn danger post-btn">تأكيد الإلغاء</button> <button type="button" class="btn" data-cclose>رجوع</button>
      </form>` : ''}</div>`).join('')}</div>` : ''}`;
  root.querySelector('.actions').after(box);

  const f = box.querySelector('#adjForm');
  let eff = 0;
  const bounced = () => f.kind.value.trim() === BOUNCED && eff === 1;
  const refresh = () => {
    box.querySelectorAll('#adjEff button').forEach((b) => b.classList.toggle('on', Number(b.dataset.e) === eff));
    const bx = bounced();
    box.querySelector('#bounceBox').hidden = !bx;
    const on = bx && f.bCash.checked;
    const pay = pays.find((p) => p.id === f.bPay.value);
    box.querySelector('#bAccL').hidden = !on || !!pay;
    f.amount.readOnly = !!(on && pay);
    if (on && pay) f.amount.value = pay.amount;
    box.querySelector('#bNote').innerHTML = !bx ? '' : !on
      ? '<span class="bad">تنبيه: الخزنة مش هتتأثر. لو الشيك كان اتسجل كدفعة، فلوسه هتفضل محسوبة في الحساب وهي مش موجودة.</span>'
      : pay ? `المبلغ هيتعكس من نفس حساب الدفعة (${esc(accountLabel(pay))}) والدفعة هتتعلّم إن شيكها رجع.`
        : '<span class="bad">تنبيه: مفيش دفعة مرتبطة، فالمبلغ هيتسجل على الحساب اللي اخترته من غير ربط بالدفعة الأصلية.</span>';
    box.querySelector('#adjCashNote').hidden = on;
    const a = numVal(f.amount);
    box.querySelector('#adjAfter').textContent = eff && a > 0 ? balTxt(w, Math.round((bal + eff * a) * 100) / 100) : '—';
  };
  const btn = box.querySelector('#adjBtn');
  if (btn) btn.onclick = () => { f.hidden = !f.hidden; };
  box.querySelector('#adjEff').onclick = (e) => { if (e.target.dataset.e) { eff = Number(e.target.dataset.e); refresh(); } };
  f.amount.oninput = refresh; f.kind.oninput = refresh; f.bCash.onchange = refresh;
  // العلامة بتتعلّم لوحدها بس لما تختار دفعة أصلية؛ من غير دفعة بتفضل فاضية (مع تنبيه) إلا لو علّمتها بإيدك
  f.bPay.onchange = () => { f.bCash.checked = !!f.bPay.value; if (!f.bPay.value) f.amount.readOnly = false; refresh(); };
  f.onsubmit = (e) => {
    e.preventDefault();
    busy(box.querySelector('#adjSave'), async () => {
      const cashOut = bounced() && f.bCash.checked ? (f.bPay.value ? { paymentId: f.bPay.value } : pickAccount(f.bAcc.value)) : null;
      const r = await addAdjustment({ partyType: type, partyId: id, effect: eff, kind: f.kind.value, amount: numVal(f.amount), date: f.date.value, reason: f.reason.value, cashOut });
      toast(`اتسجل قيد ${r.number}`);
      await onDone();
      // الرصيد المعروض اتحسب وقت فتح الصفحة؛ اللي اتخزن اتحسب جوّه الترانزاكشن. لو اختلفوا يبقى حصلت حركة تانية في النص
      if (Math.abs(r.balanceBefore - bal) > 0.004) {
        const wn = document.createElement('div');
        wn.className = 'card warn'; wn.id = 'adjDrift';
        wn.innerHTML = `<b>انتبه: رصيد الحساب اتغير وانت فاتح الصفحة.</b><br>الرصيد قبل القيد كان فعلاً ${balTxt(w, r.balanceBefore)} (مش ${balTxt(w, bal)} اللي كان ظاهر)، وبعد القيد بقى ${balTxt(w, r.balanceAfter)}.`;
        root.querySelector('.page-head').after(wn);
      }
    });
  };
  const l = box.querySelector('#adjList');
  if (l) {
    l.onclick = (e) => {
      const aid = e.target.dataset.adjcancel;
      if (aid) { const cf = l.querySelector(`[data-cform="${aid}"]`); cf.hidden = false; e.target.hidden = true; cf.reason.focus(); }
      if (e.target.hasAttribute('data-cclose')) { const cf = e.target.closest('form'); cf.hidden = true; l.querySelector(`[data-adjcancel="${cf.dataset.cform}"]`).hidden = false; }
    };
    l.onsubmit = (e) => {
      e.preventDefault();
      const cf = e.target;
      busy(cf.querySelector('.danger'), async () => { await cancelAdjustment(cf.dataset.cform, cf.reason.value); toast('اتلغى القيد'); await onDone(); });
    };
  }
}
