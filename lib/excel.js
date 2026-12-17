// تصدير إكسل بمكتبة SheetJS من الـ CDN (بتتحمّل أول ما تحتاجها بس)
const XLSX_URL = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs';
let lib = null;
async function xlsx() {
  if (!lib) {
    try { lib = await import(XLSX_URL); } catch { throw new Error('مقدرناش نحمّل مكتبة الإكسل. اتأكد من النت وجرّب تاني'); }
  }
  return lib;
}

// rows: مصفوفة صفوف، كل صف مصفوفة قيم (الأرقام تفضل أرقام عشان تتجمع في إكسل)
export async function exportSheet(fileName, sheetName, headers, rows, titleLines = []) {
  const X = await xlsx();
  const aoa = [...titleLines.map((t) => [t]), ...(titleLines.length ? [[]] : []), headers, ...rows];
  const ws = X.utils.aoa_to_sheet(aoa);
  ws['!cols'] = headers.map((h, i) => ({ wch: Math.max(String(h).length, ...rows.map((r) => String(r[i] ?? '').length)) + 2 }));
  const wb = X.utils.book_new();
  X.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  wb.Workbook = { Views: [{ RTL: true }] };
  download(X, wb, fileName);
}

function download(X, wb, fileName) {
  const data = X.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `${fileName.replace(/[\\/:*?"<>|]/g, '-')}.xlsx`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// قالب استيراد: شيت البيانات بالعناوين العربي (* = مطلوب) + شيت تعليمات
export async function downloadTemplate(T) {
  const X = await xlsx();
  const ws = X.utils.aoa_to_sheet([T.cols.map(([, label, req]) => (req ? `${label}*` : label))]);
  ws['!cols'] = T.cols.map(([, l]) => ({ wch: l.length + 8 }));
  const help = X.utils.aoa_to_sheet([['تعليمات'], ['اكتب البيانات في شيت "البيانات" من الصف التاني، ومتغيّرش العناوين'], ['الخانات اللي عليها * مطلوبة'], ...T.help.map((h) => [h])]);
  help['!cols'] = [{ wch: 80 }];
  const wb = X.utils.book_new();
  X.utils.book_append_sheet(wb, ws, 'البيانات');
  X.utils.book_append_sheet(wb, help, 'تعليمات');
  wb.Workbook = { Views: [{ RTL: true }] };
  download(X, wb, T.file);
}

// قراية أول شيت كصفوف (التواريخ بتيجي كـ Date)
export async function readFirstSheet(file) {
  const X = await xlsx();
  const buf = await file.arrayBuffer();
  let wb;
  try { wb = X.read(buf, { type: 'array', cellDates: true }); } catch { throw new Error('الملف ده مش ملف إكسل سليم. احفظه بصيغة .xlsx وجرّب تاني'); }
  const ws = wb.Sheets[wb.SheetNames[0]];
  return X.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '', blankrows: false });
}
