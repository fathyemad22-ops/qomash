import { LIST_LABELS, listSetting, parseList } from '../lib/lists.js';
import { loadRefs, store } from '../lib/store.js';
import { saveSettings, saveWarehouse, saveItem, addStockMove, saveCustomer, saveSupplier, getOne, requireOnline, backupAll } from '../lib/db.js';
import { downloadBackup, currentCounts, wipeOffice, WIPE_COLLECTIONS } from '../lib/backup.js';
import { auth, signOut, clearConfig, setDoc, ref, officeId } from '../firebase.js';
import { esc, busy, toast, AppError } from '../lib/ui.js';
import { can } from '../lib/perms.js';
import { WA_DEFAULTS, WA_VARS, normalizePhone } from '../lib/wa.js';
import { CREDIT_DEFAULTS, WEEKDAYS } from '../lib/credit.js';

const WA_TEXTS = [['waInvoiceText', 'نص إرسال الفاتورة'], ['waStatementText', 'نص إرسال كشف الحساب'], ['waReceiptText', 'نص إيصال الدفعة'], ['waReminderText', 'نص التذكير'], ['waLateText', 'نص تذكير القسط المتأخر'], ['waClosingText', 'نص تقفيل اليوم']];

export async function render(root) {
  await loadRefs('settings', 'warehouses');
  const s = store.settings;
  const dark = document.documentElement.dataset.theme === 'dark';
  root.innerHTML = `
    <header class="page-head"><h1>الإعدادات</h1></header>
    <form class="card form" id="f" ${can('settings.edit') ? '' : 'hidden'}>
      <h2>بيانات المكتب (بتطلع على الفواتير)</h2>
      <label>اسم المكتب<input name="officeName" value="${esc(s.officeName || '')}"></label>
      <label>الاسم/الشعار في رأس الفاتورة<input name="logoText" value="${esc(s.logoText || '')}" placeholder="لو فاضي هيظهر اسم المكتب"></label>
      <label>التليفون<input name="phone" dir="ltr" inputmode="tel" value="${esc(s.phone || '')}"></label>
      <label>العنوان<input name="address" value="${esc(s.address || '')}"></label>
      <label>سطر أسفل الفاتورة<input name="invoiceFooter" value="${esc(s.invoiceFooter || '')}"></label>
      <label>مدة السداد (يوم)<input name="paymentTermsDays" inputmode="numeric" value="${s.paymentTermsDays ?? 30}"></label>
      <small class="muted">الفاتورة اللي يعدّي عليها أكتر من المدة دي ولسه مفتوحة بتظهر "متأخرة" في الرئيسية.</small>
      <label>حد الفضلة (متر)<input name="remnantMeters" inputmode="decimal" value="${s.remnantMeters ?? 10}"></label>
      <small class="muted">التوب اللي يفضل فيه أقل من كده بعد البيع بيتعلّم "فضلة" ويتعرض لوحده، وتقدر تحطله سعر أقل. رقمه مبيتغيرش.</small>
      <label>طول التوب الافتراضي للأصناف الجديدة (متر)<input name="defaultTopSize" inputmode="numeric" value="${s.defaultTopSize ?? 50}"></label>
      <label>أقصى خصم للموظف %<input name="maxSalesDiscountPct" inputmode="decimal" value="${s.maxSalesDiscountPct ?? 10}"></label>
      <small class="muted">موظف المبيعات يقدر يخصم لحد النسبة دي بس، على البند وعلى إجمالي الفاتورة. المدير والمحاسب مش متأثرين. 0 = مفيش خصم للموظف.</small>
      <label>العملة<input value="جنيه مصري (EGP)" disabled></label>
      <h2>القوائم</h2>
      ${Object.entries(LIST_LABELS).map(([k, l]) => `<label>${l} — اختيار في كل سطر<textarea name="${k}" rows="4">${esc(listSetting(s, k).join('\n'))}</textarea></label>`).join('')}
      <small class="muted">الاختيار اللي تشيله من هنا مش بيتشال من المستندات القديمة اللي اتسجلت بيه.</small>
      <h2>سياسة الآجل والأقساط (الافتراضي لكل العملاء)</h2>
      <div class="grid2">
        <label>حد الائتمان (ج)<input name="defaultCreditLimit" inputmode="decimal" value="${s.defaultCreditLimit ?? CREDIT_DEFAULTS.defaultCreditLimit}"></label>
        <label>المقدم الأدنى في الآجل %<input name="defaultDownPct" inputmode="decimal" value="${s.defaultDownPct ?? CREDIT_DEFAULTS.defaultDownPct}"></label>
        <label>القسط الأسبوعي (ج)<input name="defaultWeeklyInstallment" inputmode="decimal" value="${s.defaultWeeklyInstallment ?? CREDIT_DEFAULTS.defaultWeeklyInstallment}"></label>
        <label>يوم القسط<select name="installmentDay">${WEEKDAYS.map(([k, l]) => `<option value="${k}" ${Number(s.installmentDay ?? CREDIT_DEFAULTS.installmentDay) === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label>الأقساط بتتحسب من تاريخ<input type="date" name="installmentsFrom" value="${esc(s.installmentsFrom || '')}"></label>
        <label>مهلة قبل ما يتحسب متأخر (يوم)<input name="lateGraceDays" inputmode="numeric" value="${s.lateGraceDays ?? CREDIT_DEFAULTS.lateGraceDays}"></label>
      </div>
      <small class="muted">0 = من غير حد / من غير مقدم / من غير أقساط. أي عميل تقدر تحددله غير كده من "تعديل العميل". الفاتورة الآجل اللي تخالف السياسة بتترفض، والمدير بس يقدر يتجاوز بسبب مكتوب. لو تاريخ البداية فاضي، الأقساط بتتحسب من تاريخ الرصيد الافتتاحي للعميل.</small>
      <h2>واتساب</h2>
      <div class="grid2">
        <label>كود الدولة<input name="waCountryCode" dir="ltr" inputmode="numeric" value="${esc(s.waCountryCode ?? WA_DEFAULTS.waCountryCode)}"></label>
        <label>رقم صاحب المكتب (لتقفيل اليوم)<input name="waOwnerPhone" dir="ltr" inputmode="tel" value="${esc(s.waOwnerPhone ?? '')}" placeholder="01xxxxxxxxx"></label>
        <label>التذكير لمين رصيده من (ج)<input name="reminderMinBalance" inputmode="decimal" value="${s.reminderMinBalance ?? WA_DEFAULTS.reminderMinBalance}"></label>
        <label>متفكّرش نفس العميل قبل (يوم)<input name="reminderEveryDays" inputmode="numeric" value="${s.reminderEveryDays ?? WA_DEFAULTS.reminderEveryDays}"></label>
      </div>
      <small class="muted">الأرقام اللي بتبدأ بـ 0 بيتحطلها كود الدولة لوحدها (01012345678 ← ‎+201012345678).</small>
      ${WA_TEXTS.map(([k, l]) => `<label>${l}<textarea name="${k}" rows="3">${esc(s[k] || WA_DEFAULTS[k])}</textarea></label>
      <small class="muted">تقدر تكتب: ${WA_VARS[k].map((v) => `{${v}}`).join(' ')}</small>`).join('')}
      <button class="btn primary big" id="save">حفظ</button>
    </form>
    <div class="card"><h2>المظهر</h2><label class="check"><input type="checkbox" id="dark" ${dark ? 'checked' : ''}> الوضع الليلي</label></div>
    <div class="card" ${can('items.edit') ? '' : 'hidden'}><h2>المخازن</h2>
      ${store.warehouses.map((w) => `<div class="kv"><span>${esc(w.name)}</span><button class="btn small" data-ren="${w.id}">تغيير الاسم</button></div>`).join('')}
      <div class="grid2"><input id="whName" placeholder="اسم مخزن جديد"><button class="btn" id="whAdd">+ إضافة مخزن</button></div>
    </div>
    <div class="card" id="backup" ${can('backup') ? '' : 'hidden'}><h2>نسخة احتياطية</h2><p class="muted">ملف JSON فيه كل بيانات المكتب (الأصناف والفواتير والحسابات والخزنة وسجل التغييرات). احفظه في مكان آمن.</p>
      <div class="actions"><button class="btn primary" id="bk">تنزيل نسخة احتياطية كاملة</button>${can('restore') ? '<a class="btn" href="#/restore">استرجاع نسخة…</a>' : ''}</div></div>
    <div class="card" ${can('demo') ? '' : 'hidden'}><h2>بيانات تجريبية</h2><p class="muted">بتضيف 4 أصناف (معامل 50 و30 و60 و100)، و3 عملاء بأرصدة افتتاحية بتواريخ مختلفة، ومورّدين، ورصيد أول المدة للمخزون. بتتعمل مرة واحدة بس.</p>
      <button class="btn" id="demo">إضافة بيانات تجريبية</button></div>
    ${can('wipe') ? `<div class="card" id="wipeCard"><h2>مسح كل بيانات المكتب</h2>
      <p class="muted">بيمسح الأصناف والعملاء والموردين والفواتير والمخزون والدفعات والخزنة والمصاريف والمرتجعات، ويرجّع ترقيم الفواتير من الأول. مش بيلمس المستخدمين ولا الإعدادات ولا سجل التغييرات ولا المخازن ولا "عميل نقدي". قبل المسح بتتاخد نسخة احتياطية تلقائي.</p>
      <button class="btn danger" id="wipe">مسح كل بيانات المكتب…</button><div id="wipeStep"></div></div>` : ''}
    <div class="card"><h2>الحساب</h2><p class="muted">${esc(auth.currentUser?.email || '')}</p>
      <div class="actions"><button class="btn" id="out">تسجيل خروج</button><button class="btn danger" id="reset">تغيير إعداد القاعدة</button></div></div>`;
  const f = root.querySelector('#f');
  f.onsubmit = (e) => {
    e.preventDefault();
    busy(root.querySelector('#save'), async () => {
      const data = Object.fromEntries(['officeName', 'logoText', 'phone', 'address', 'invoiceFooter'].map((k) => [k, f[k].value.trim()]));
      if (!data.officeName) throw new AppError('اكتب اسم المكتب');
      const terms = Number(f.paymentTermsDays.value);
      if (!Number.isInteger(terms) || terms < 1) throw new AppError('مدة السداد لازم تكون عدد أيام صحيح (مثلاً 30)');
      data.paymentTermsDays = terms;
      const rem = Number(f.remnantMeters.value);
      if (!Number.isFinite(rem) || rem <= 0 || Math.abs(Math.round(rem * 100) / 100 - rem) > 1e-9) throw new AppError('حد الفضلة لازم يكون رقم أكبر من صفر بحد أقصى منزلتين (مثلاً 10)');
      const dts = Number(f.defaultTopSize.value);
      if (!Number.isInteger(dts) || dts <= 0) throw new AppError('طول التوب الافتراضي لازم يكون رقم صحيح أكبر من صفر (مثلاً 50)');
      data.remnantMeters = rem; data.defaultTopSize = dts;
      const cap = Number(f.maxSalesDiscountPct.value.trim() || 0);
      if (!Number.isFinite(cap) || cap < 0 || cap > 100 || Math.abs(Math.round(cap * 100) / 100 - cap) > 1e-9) throw new AppError('أقصى خصم للموظف لازم نسبة من 0 لـ 100 (بحد أقصى منزلتين)');
      data.maxSalesDiscountPct = cap;
      for (const [k, l] of Object.entries(LIST_LABELS)) {
        const v = parseList(f[k].value);
        if (!v.length) throw new AppError(`${l}: اكتب اختيار واحد على الأقل`);
        data[k] = v;
      }
      const money = (name, label) => { const v = Number(f[name].value.trim() || 0); if (!Number.isFinite(v) || v < 0 || Math.abs(Math.round(v * 100) / 100 - v) > 1e-9) throw new AppError(`${label} لازم رقم صفر أو أكبر بحد أقصى منزلتين`); return v; };
      data.defaultCreditLimit = money('defaultCreditLimit', 'حد الائتمان الافتراضي');
      data.defaultDownPct = money('defaultDownPct', 'المقدم الأدنى');
      if (data.defaultDownPct > 100) throw new AppError('المقدم الأدنى نسبة من 0 لـ 100');
      data.defaultWeeklyInstallment = money('defaultWeeklyInstallment', 'القسط الأسبوعي');
      data.installmentDay = Number(f.installmentDay.value);
      data.installmentsFrom = f.installmentsFrom.value || '';
      const grace = Number(f.lateGraceDays.value.trim() || 0);
      if (!Number.isInteger(grace) || grace < 0) throw new AppError('المهلة لازم عدد أيام صحيح (صفر = من غير مهلة)');
      data.lateGraceDays = grace;
      const cc = f.waCountryCode.value.trim().replace(/^\+/, '');
      if (!/^\d{1,4}$/.test(cc)) throw new AppError('كود الدولة أرقام بس (مصر 20)');
      data.waCountryCode = cc;
      const own = f.waOwnerPhone.value.trim();
      if (own && !normalizePhone(own, cc)) throw new AppError('رقم صاحب المكتب مش صحيح. اكتبه زي 01012345678');
      data.waOwnerPhone = own;
      const minB = Number(f.reminderMinBalance.value);
      if (!Number.isFinite(minB) || minB < 0) throw new AppError('حد رصيد التذكير لازم رقم صفر أو أكبر');
      const every = Number(f.reminderEveryDays.value);
      if (!Number.isInteger(every) || every < 0) throw new AppError('مدة تكرار التذكير لازم عدد أيام صحيح (صفر = من غير انتظار)');
      data.reminderMinBalance = minB; data.reminderEveryDays = every;
      for (const [k, l] of WA_TEXTS) {
        const v = f[k].value.trim();
        if (!v) throw new AppError(`${l} فاضي — اكتب الرسالة`);
        if (v.length > 1000) throw new AppError(`${l} طويل أوي (أقصى حاجة 1000 حرف)`);
        data[k] = v;
      }
      await saveSettings({ ...data, currency: 'EGP' });
      toast('اتحفظت الإعدادات');
    });
  };
  root.querySelector('#dark').onchange = (e) => {
    const t = e.target.checked ? 'dark' : 'light';
    document.documentElement.dataset.theme = t; localStorage.setItem('qomash.theme', t);
  };
  root.querySelector('#whAdd').onclick = (e) => busy(e.target, async () => { await saveWarehouse(null, root.querySelector('#whName').value); toast('اتضاف المخزن'); render(root); });
  root.querySelectorAll('[data-ren]').forEach((b) => b.onclick = () => {
    const w = store.warehouses.find((x) => x.id === b.dataset.ren);
    const n = prompt('الاسم الجديد للمخزن', w.name);
    if (n) busy(b, async () => { await saveWarehouse(w.id, n); render(root); });
  });
  root.querySelector('#bk').onclick = (e) => busy(e.target, async () => {
    const data = await backupAll(officeId);
    downloadBackup(data, 'نسخة احتياطية');
    toast('اتنزّل ملف النسخة الاحتياطية — احفظه في مكان أمين');
  });
  root.querySelector('#wipe')?.addEventListener('click', (e) => busy(e.target, () => wipeFlow(root.querySelector('#wipeStep'))));
  root.querySelector('#out').onclick = () => signOut(auth);
  root.querySelector('#reset').onclick = () => { if (confirm('هتمسح إعداد القاعدة من الجهاز ده وتسجّل خروج. متأكد؟')) { signOut(auth).finally(() => { clearConfig(); location.reload(); }); } };
  root.querySelector('#demo').onclick = (e) => busy(e.target, async () => {
    requireOnline();
    const flag = await getOne('meta', 'demo');
    if (flag) throw new AppError('البيانات التجريبية اتضافت قبل كده');
    const items = [
      { code: 'QM-50', name: 'قطن مصري سادة', category: 'قطن', topSize: 50, pricePerMeter: 25, pricePerTop: 1200, minStockMeters: 100, notes: '', open: 10, cost: 20 },
      { code: 'QM-30', name: 'شيفون مشجر', category: 'شيفون', topSize: 30, pricePerMeter: 40, pricePerTop: 0, minStockMeters: 60, notes: '', open: 5, cost: 32 },
      { code: 'QM-60', name: 'كتان طبيعي', category: 'كتان', topSize: 60, pricePerMeter: 55, pricePerTop: 3150, minStockMeters: 120, notes: '', open: 4, cost: 45 },
      { code: 'QM-100', name: 'بطانة بوليستر', category: 'بطانة', topSize: 100, pricePerMeter: 12, pricePerTop: 0, minStockMeters: 500, notes: '', open: 3, cost: 9.5 },
    ];
    const wh = store.warehouses;
    for (const it of items) {
      const { open, cost, ...data } = it;
      const id = await saveItem(null, data);
      await addStockMove({ type: 'in', itemId: id, warehouseId: 'main', tops: open, meters: 0, costPerMeter: cost, note: 'رصيد أول المدة (تجريبي)', docNo: 'OPEN', warehouses: wh });
    }
    const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
    await saveCustomer(null, { name: 'محلات الأمل للأقمشة', phone: '01000000001', address: 'الموسكي', openingBalance: 4500, openingDate: daysAgo(100), creditLimit: 50000, notes: '' });
    await saveCustomer(null, { name: 'معرض النور', phone: '01000000002', address: 'العتبة', openingBalance: 1200, openingDate: daysAgo(45), creditLimit: 0, notes: '' });
    await saveSupplier(null, { name: 'مصنع الغزل والنسيج', phone: '01100000001', address: 'المحلة الكبرى', openingBalance: 10000, openingDate: daysAgo(30), creditLimit: 0, notes: '' });
    await saveSupplier(null, { name: 'مستورد الشيفون', phone: '01100000002', address: 'بورسعيد', openingBalance: 0, openingDate: '', creditLimit: 0, notes: '' });
    await saveCustomer(null, { name: 'أقمشة الحرية', phone: '01000000003', address: 'المحلة', openingBalance: 0, openingDate: '', creditLimit: 0, notes: '' });
    setDoc(ref('meta', 'demo'), { at: new Date().toISOString() });
    toast('اتضافت البيانات التجريبية');
  });
}

const WIPE_LABELS = { items: 'الأصناف', itemCodes: 'أكواد الأصناف', stock: 'أرصدة المخزون', stockMoves: 'حركات المخزون', tops: 'التوبات', customers: 'العملاء', suppliers: 'الموردين', salesInvoices: 'فواتير البيع', purchaseInvoices: 'فواتير الشراء', payments: 'السندات', cashMoves: 'حركات الخزنة', expenses: 'المصاريف', returns: 'المرتجعات', reminders: 'تذكيرات الواتساب', accounts: 'الحسابات', transfers: 'التحويلات بين الحسابات', closings: 'تقفيلات اليوم', quickPeople: 'ناس الحساب السريع', quickEntries: 'قيود الحساب السريع', adjustments: 'القيود اليدوية' };
const WIPE_WORD = 'مسح';
async function wipeFlow(step) {
  requireOnline();
  const cur = await currentCounts();
  // التأكيد الأول: اللي هيتمسح + "فاهم"
  step.innerHTML = `<div class="card warn" id="w1"><h2>تأكيد 1 من 2</h2>
    <div class="table-scroll"><table class="report-table"><thead><tr><th>هيتمسح</th><th>العدد</th></tr></thead><tbody>
      ${WIPE_COLLECTIONS.map((n) => `<tr><td>${WIPE_LABELS[n]}</td><td>${n === 'customers' ? Math.max(0, cur[n] - 1) : cur[n]}</td></tr>`).join('')}
    </tbody></table></div>
    <label class="check"><input type="checkbox" id="wok"> فاهم إن كل البيانات دي هتتمسح، والنسخة الاحتياطية اللي هتتنزل هي الطريقة الوحيدة لرجوعها</label>
    <button class="btn" id="wnext" disabled>التالي</button></div>`;
  const wok = step.querySelector('#wok'), wnext = step.querySelector('#wnext');
  wok.onchange = () => { wnext.disabled = !wok.checked; };
  wnext.onclick = () => {
    // التأكيد التاني: كتابة الكلمة
    step.innerHTML = `<div class="card form" id="w2"><h2>تأكيد 2 من 2</h2>
      <p>اكتب كلمة <b>${WIPE_WORD}</b> في الخانة عشان تبدأ.</p>
      <label>التأكيد<input id="wword" autocomplete="off"></label>
      <div class="actions"><button class="btn danger" id="wgo" disabled>امسح دلوقتي</button><button class="btn" id="wcancel">إلغاء</button></div>
      <p class="muted" id="wprog"></p></div>`;
    const word = step.querySelector('#wword'), go = step.querySelector('#wgo'), prog = step.querySelector('#wprog');
    word.oninput = () => { go.disabled = word.value.trim() !== WIPE_WORD; };
    step.querySelector('#wcancel').onclick = () => { step.innerHTML = ''; };
    go.onclick = () => busy(go, async () => {
      if (word.value.trim() !== WIPE_WORD) throw new AppError(`اكتب كلمة ${WIPE_WORD} الأول`);
      word.disabled = true;
      const r = await wipeOffice(officeId, (msg) => { prog.textContent = msg; });
      step.innerHTML = `<div class="card" id="wdone"><h2>تم المسح</h2>
        <p>اتمسح ${r.deleted} سجل. نسخة "قبل المسح" اتنزلت عندك واتحفظت على الجهاز ده — ولو عايز ترجّعها: المزيد ← استرجاع نسخة احتياطية ← رجّع النسخة دي.</p>
        <button class="btn primary" id="wreload">افتح البرنامج من جديد</button></div>`;
      step.querySelector('#wreload').onclick = () => { location.hash = '#/'; location.reload(); };
      toast('تم مسح بيانات المكتب');
    });
  };
}
