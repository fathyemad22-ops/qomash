import { TEMPLATES, validateSheet } from '../lib/importer.js';
import { downloadTemplate, readFirstSheet } from '../lib/excel.js';
import { importRecords, listAll, MAX_IMPORT_ROWS } from '../lib/db.js';
import { loadRefs, store } from '../lib/store.js';
import { esc, busy, toast } from '../lib/ui.js';

let kind = 'items';

export async function render(root) {
  const T = TEMPLATES[kind];
  root.innerHTML = `
    <header class="page-head"><a class="btn" href="#/more">رجوع</a><h1>استيراد من إكسل</h1></header>
    <div class="seg" id="seg">${Object.entries(TEMPLATES).map(([k, t]) => `<button data-k="${k}" class="${k === kind ? 'on' : ''}">${t.title}</button>`).join('')}</div>
    <div class="card">
      <h2>1. نزّل القالب واملاه</h2>
      <ul class="muted">${T.help.map((h) => `<li>${esc(h)}</li>`).join('')}<li>الحد الأقصى ${MAX_IMPORT_ROWS} صف في المرة</li></ul>
      <button class="btn" id="tpl">تنزيل ${esc(T.file)}</button>
    </div>
    <div class="card">
      <h2>2. اختار الملف</h2>
      <input type="file" id="file" accept=".xlsx,.xls,.csv">
    </div>
    <div id="result"></div>`;
  const $ = (s) => root.querySelector(s);
  $('#seg').onclick = (e) => { if (e.target.dataset.k) { kind = e.target.dataset.k; render(root); } };
  $('#tpl').onclick = (e) => busy(e.target, () => downloadTemplate(T));
  $('#file').onchange = () => busy(null, async () => {
    const file = $('#file').files[0];
    if (!file) return;
    $('#result').innerHTML = '<div class="loading">جاري قراية الملف…</div>';
    const aoa = await readFirstSheet(file);
    // بيانات المقارنة: الموجود بالفعل
    await loadRefs('items', 'warehouses');
    const ctx = {
      existingCodes: new Set(store.items.map((i) => i.code.trim().toUpperCase())),
      itemsByCode: new Map(store.items.map((i) => [i.code.trim().toUpperCase(), i])),
      warehousesByName: new Map(store.warehouses.map((w) => [w.name, w])),
      existingNames: kind === 'customers' || kind === 'suppliers' ? new Set((await listAll(kind)).map((x) => x.name.trim())) : new Set(),
    };
    const res = validateSheet(kind, aoa, ctx);
    const okAll = !res.errors.length && res.records.length > 0 && res.count <= MAX_IMPORT_ROWS;
    $('#result').innerHTML = `
      <div class="card">
        <h2>3. المعاينة</h2>
        <div class="kv"><span>الملف</span><span>${esc(file.name)}</span></div>
        <div class="kv"><span>عدد الصفوف</span><b>${res.count}</b></div>
        <div class="kv"><span>صفوف سليمة</span><b class="good">${res.records.length}</b></div>
        <div class="kv"><span>أخطاء</span><b class="${res.errors.length ? 'bad' : ''}">${res.errors.length}</b></div>
        ${res.count > MAX_IMPORT_ROWS ? `<div class="bad">الملف أكبر من ${MAX_IMPORT_ROWS} صف. قسّمه على أكتر من ملف.</div>` : ''}
        ${res.preview?.length ? `<h2 style="margin-top:12px">أول ${res.preview.length} صفوف</h2><div class="table-scroll"><table class="report-table preview-table"><thead><tr><th>صف</th>${T.cols.map(([, l]) => `<th>${l}</th>`).join('')}</tr></thead>
          <tbody>${res.preview.map((p) => `<tr class="${res.errors.some((e) => e.row === p.row) ? 'bad' : ''}"><td>${p.row}</td>${p.cells.map((c) => `<td>${esc(c instanceof Date ? c.toISOString().slice(0, 10) : c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : ''}
      </div>
      ${res.errors.length ? `<div class="card"><h2 class="bad">الأخطاء (لازم تتصلح كلها الأول، مفيش حفظ جزئي)</h2>
        <div class="errlist">${res.errors.map((e) => `<div><b>صف ${e.row}:</b> ${esc(e.msg)}</div>`).join('')}</div></div>` : ''}
      <button class="btn primary big wide post-btn" id="go" ${okAll ? '' : 'disabled'}>${okAll ? `استيراد ${res.records.length} صف` : 'صلّح الأخطاء في الملف واختاره تاني'}</button>`;
    const go = $('#go');
    if (okAll) go.onclick = () => busy(go, async () => {
      const n = await importRecords(kind, res.records);
      toast(`اتستورد ${n} صف بنجاح`);
      $('#result').innerHTML = `<div class="card good">اتستورد ${n} صف من ${esc(file.name)}.</div>`;
      $('#file').value = '';
    });
  });
}
