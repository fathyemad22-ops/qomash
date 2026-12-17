// تنظيم الأصناف: خامة (التصنيف) ← رسمة ← لون. كل لون صنف لوحده (كود ورصيد وتوبات)، والرسمة = الأصناف اللي ليها نفس الخامة ونفس اسم الرسمة.
const norm = (s) => String(s || '').trim();
export const materialOf = (i) => norm(i.category) || 'من غير خامة';
export const designKey = (material, design) => `${norm(material)}|${norm(design)}`;
export const itemDesignKey = (i) => (norm(i.design) ? designKey(i.category, i.design) : null);
const meters = (i) => Math.round(Number(i.stockMeters || 0) * 100);

// [{ material, totalMeters, designs: [{ key, design, items, totalMeters }], singles: [items من غير رسمة] }]
export function groupItems(items) {
  const mats = new Map();
  for (const i of items) {
    const m = materialOf(i);
    if (!mats.has(m)) mats.set(m, { material: m, total: 0, designs: new Map(), singles: [] });
    const g = mats.get(m);
    g.total += meters(i);
    const d = norm(i.design);
    if (!d) { g.singles.push(i); continue; }
    if (!g.designs.has(d)) g.designs.set(d, { key: designKey(i.category, d), design: d, items: [], total: 0 });
    const dg = g.designs.get(d);
    dg.items.push(i); dg.total += meters(i);
  }
  const ar = (a, b) => a.localeCompare(b, 'ar');
  return [...mats.values()].sort((a, b) => ar(a.material, b.material)).map((g) => ({
    material: g.material, totalMeters: g.total / 100,
    designs: [...g.designs.values()].sort((a, b) => ar(a.design, b.design)).map((d) => ({ ...d, totalMeters: d.total / 100, items: d.items.sort((a, b) => ar(norm(a.color), norm(b.color))) })),
    singles: g.singles,
  }));
}
export const designItems = (items, material, design) => items.filter((i) => itemDesignKey(i) === designKey(material, design));

// الألوان من النص: لون في كل سطر (أو مفصولين بفاصلة)، من غير تكرار
export function parseColors(text) {
  const out = [];
  for (const c of String(text || '').split(/[\n,،]+/).map(norm).filter(Boolean)) if (!out.includes(c)) out.push(c);
  return out;
}
// أكواد الألوان: البادئة-رقم بيكمّل بعد أكبر رقم مستخدم بنفس البادئة (01، 02 …)
export function nextCodes(prefix, n, usedCodes) {
  const p = norm(prefix).toUpperCase();
  const re = new RegExp(`^${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(\\d+)$`);
  let max = 0;
  for (const c of usedCodes) { const m = String(c).toUpperCase().match(re); if (m) max = Math.max(max, Number(m[1])); }
  return Array.from({ length: n }, (_, k) => `${p}-${String(max + k + 1).padStart(2, '0')}`);
}
