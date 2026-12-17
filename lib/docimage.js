// رسم المستند (فاتورة / كشف حساب / إيصال / تقفيل يوم) كصورة PNG على canvas مباشرة
// من غير مكتبات خارجية، عشان العربي يطلع متشبّك صح ويشتغل على أي موبايل.
// spec = {
//   office: { name, sub, address, phone }, title, badge?, meta: [[label, value]],
//   table?: { cols: [{ label, w, align: 'start'|'end' }], rows: [[...]], foot?: [[...]], note? },
//   totals?: [[label, value, { strong, big, bad, small }]], note?, footer?
// }
const W = 1080, PAD = 48;
const C = { ink: '#1d2b2c', muted: '#66777a', line: '#dfe5e4', head: '#2f5d62', headInk: '#ffffff', soft: '#eef4f3', bad: '#b3261e', zebra: '#f7faf9' };
const FONT = "Cairo, 'Segoe UI', Tahoma, sans-serif";
// أقصى طول للصورة (المتصفحات على الموبايل بترفض canvas أكبر من كده)
export const MAX_IMAGE_HEIGHT = 14000;

const font = (px, weight = 400) => `${weight} ${px}px ${FONT}`;

async function ensureFont() {
  if (!document.fonts?.load) return;
  try { await Promise.race([Promise.all([document.fonts.load(font(26, 400)), document.fonts.load(font(26, 700))]), new Promise((r) => setTimeout(r, 2500))]); } catch { /* نكمل بخط النظام */ }
}

// تقسيم النص على سطور حسب العرض
function wrap(ctx, text, maxW) {
  const out = [];
  for (const para of String(text ?? '').split('\n')) {
    const words = para.split(' ');
    let cur = '';
    for (const w of words) {
      const t = cur ? `${cur} ${w}` : w;
      if (ctx.measureText(t).width <= maxW || !cur) cur = t;
      else { out.push(cur); cur = w; }
    }
    out.push(cur);
  }
  return out;
}

// x = الحافة اليمين للخانة (RTL). align 'start' = يمين، 'end' = شمال
function textAt(ctx, s, xRight, w, y, align) {
  ctx.textAlign = align === 'end' ? 'left' : 'right';
  ctx.fillText(s, align === 'end' ? xRight - w : xRight, y);
}

// بيرسم مرتين: مرة يحسب الطول، ومرة يرسم فعلاً
function layout(ctx, spec, draw) {
  let y = PAD;
  const inner = W - PAD * 2, R = W - PAD;
  const set = (px, weight, color) => { ctx.font = font(px, weight); ctx.fillStyle = color; };
  ctx.direction = 'rtl'; ctx.textBaseline = 'top';
  // الرأس: اسم المكتب يمين، عنوان المستند شمال
  const o = spec.office || {};
  set(40, 700, C.head);
  if (draw) textAt(ctx, o.name || '', R, inner * 0.6, y, 'start');
  set(34, 700, C.ink);
  if (draw) textAt(ctx, spec.title || '', R, inner, y + 4, 'end');
  let hy = y + 56;
  set(22, 400, C.muted);
  for (const s of [o.sub, o.address, o.phone].filter(Boolean)) { if (draw) textAt(ctx, s, R, inner * 0.6, hy, 'start'); hy += 32; }
  if (spec.badge) { set(26, 700, C.bad); if (draw) textAt(ctx, spec.badge, R, inner, y + 52, 'end'); }
  y = Math.max(hy, y + 96) + 12;
  if (draw) { ctx.fillStyle = C.head; ctx.fillRect(PAD, y, inner, 4); }
  y += 22;
  // بيانات المستند: عمودين
  const meta = spec.meta || [];
  const colW = inner / 2;
  for (let i = 0; i < meta.length; i += 2) {
    let rowH = 40;
    for (let j = 0; j < 2 && i + j < meta.length; j++) {
      const [label, value] = meta[i + j], xR = R - j * colW;
      set(24, 400, C.muted);
      const lw = ctx.measureText(`${label}: `).width;
      if (draw) textAt(ctx, `${label}:`, xR, colW, y, 'start');
      set(24, 700, C.ink);
      const lines = wrap(ctx, value, colW - lw - 16);
      lines.forEach((ln, k) => { if (draw) textAt(ctx, ln, xR - lw - 6, colW - lw, y + k * 34, 'start'); });
      rowH = Math.max(rowH, lines.length * 34 + 6);
    }
    y += rowH;
  }
  y += 10;
  // الجدول
  const t = spec.table;
  if (t && t.cols?.length) {
    const tot = t.cols.reduce((a, c0) => a + (c0.w || 1), 0);
    const ws = t.cols.map((c0) => ((c0.w || 1) / tot) * inner);
    const cellPad = 10;
    const rowOf = (cells, opts) => {
      set(opts.size || 22, opts.weight || 400, opts.color || C.ink);
      const lines = cells.map((v, k) => wrap(ctx, v ?? '', ws[k] - cellPad * 2));
      const h = Math.max(...lines.map((l) => l.length)) * (opts.lh || 32) + 16;
      if (draw) {
        if (opts.bg) { ctx.fillStyle = opts.bg; ctx.fillRect(PAD, y, inner, h); }
        set(opts.size || 22, opts.weight || 400, opts.color || C.ink);
        let x = R;
        lines.forEach((ls, k) => {
          ls.forEach((ln, q) => textAt(ctx, ln, x - cellPad, ws[k] - cellPad * 2, y + 8 + q * (opts.lh || 32), t.cols[k].align));
          x -= ws[k];
        });
        ctx.fillStyle = C.line; ctx.fillRect(PAD, y + h - 1, inner, 1);
      }
      y += h;
    };
    rowOf(t.cols.map((c0) => c0.label), { weight: 700, color: C.headInk, bg: C.head, size: 22 });
    t.rows.forEach((r, i) => rowOf(r.cells || r, { bg: r.bg || (i % 2 ? C.zebra : null), weight: r.strong ? 700 : 400, color: r.bad ? C.bad : C.ink }));
    (t.foot || []).forEach((r) => rowOf(r, { weight: 700, bg: C.soft }));
    if (t.note) { set(20, 400, C.muted); for (const ln of wrap(ctx, t.note, inner)) { y += 6; if (draw) textAt(ctx, ln, R, inner, y, 'start'); y += 26; } }
    y += 18;
  }
  // الإجماليات: على الشمال بعرض النص
  const totals = spec.totals || [];
  if (totals.length) {
    const tw = inner * (spec.totalsWidth || 0.62), xR = PAD + tw;
    for (const [label, value, op = {}] of totals) {
      const px = op.big ? 32 : op.small ? 19 : 24, h = op.big ? 56 : op.small ? 34 : 42;
      if (draw && op.big) { ctx.fillStyle = C.soft; ctx.fillRect(PAD, y, tw, h); }
      set(px, op.strong || op.big ? 700 : 400, op.bad ? C.bad : op.small ? C.muted : C.ink);
      if (draw) { textAt(ctx, label, xR - 12, tw, y + (h - px * 1.5) / 2, 'start'); textAt(ctx, value, xR - 12, tw - 24, y + (h - px * 1.5) / 2, 'end'); }
      if (draw) { ctx.fillStyle = C.line; ctx.fillRect(PAD, y + h - 1, tw, 1); }
      y += h;
    }
    y += 16;
  }
  if (spec.note) { set(22, 400, C.ink); for (const ln of wrap(ctx, spec.note, inner)) { if (draw) textAt(ctx, ln, R, inner, y, 'start'); y += 32; } y += 8; }
  if (spec.footer) {
    if (draw) { ctx.fillStyle = C.line; ctx.fillRect(PAD, y, inner, 1); }
    y += 14; set(22, 400, C.muted);
    for (const ln of wrap(ctx, spec.footer, inner)) { if (draw) { ctx.textAlign = 'center'; ctx.fillText(ln, W / 2, y); } y += 32; }
  }
  return y + PAD;
}

export async function renderDocImage(spec) {
  await ensureFont();
  const cv = document.createElement('canvas');
  const ctx = cv.getContext('2d');
  cv.width = W; cv.height = 10;
  const h = Math.ceil(layout(ctx, spec, false));
  cv.width = W; cv.height = Math.min(h, MAX_IMAGE_HEIGHT);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, cv.width, cv.height);
  layout(ctx, spec, true);
  return new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('image'))), 'image/png'));
}

// صفوف كتير: نخلي آخر maxRows ونجمّع الأقدم في سطر واحد (الحساب بيفضل مظبوط)
export function capRows(rows, maxRows, makeCarry) {
  if (rows.length <= maxRows) return { rows, cut: 0 };
  const cut = rows.length - (maxRows - 1);
  return { rows: [makeCarry(rows.slice(0, cut)), ...rows.slice(cut)], cut };
}
