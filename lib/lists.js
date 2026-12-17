// قوائم بتتظبط من الإعدادات (سطر لكل اختيار): بنود المصاريف ودرجات البند
export const LIST_DEFAULTS = {
  expenseCats: ['إيجار', 'كهربا', 'مواصلات', 'مرتبات', 'متنوع'],
  lineGrades: ['أولى', 'تانية', 'شريط'],
};
export const LIST_LABELS = { expenseCats: 'بنود المصاريف', lineGrades: 'درجات البند (في فاتورة البيع)' };
export function parseList(text) {
  const out = [];
  for (const x of String(text || '').split(/\n+/).map((s) => s.trim()).filter(Boolean)) if (!out.includes(x)) out.push(x);
  return out;
}
export const listSetting = (settings, key) => (Array.isArray(settings?.[key]) && settings[key].length ? settings[key] : LIST_DEFAULTS[key]);
