// ترحيل فاتورة بيع مع سياسة الآجل: لو مخالفة والمستخدم مدير، بيسأله يتجاوز ويكتب السبب
import { PolicyError } from './db.js';
import { AppError } from './ui.js';

// تحويل أكبر من الرصيد: المدير بيتسأل يتجاوز ويكتب السبب
export async function withBalanceOverride(run) {
  try { return await run(null); }
  catch (e) {
    if (!e.overridable || !e.canOverride || e instanceof PolicyError) throw e;
    const reason = prompt(`${e.message}\n\nانت المدير وتقدر تتجاوز. اكتب سبب التحويل أكتر من الرصيد:`);
    if (reason === null || !reason.trim()) throw new AppError(`${e.message}\n${reason === null ? 'التحويل اتلغى.' : 'لازم تكتب سبب التجاوز عشان التحويل يتسجل.'}`);
    return run({ reason: reason.trim() });
  }
}

export async function postWithPolicy(run) {
  try { return await run(null); }
  catch (e) {
    if (!(e instanceof PolicyError) || !e.canOverride) throw e;
    const reason = prompt(`${e.message}\n\nانت المدير وتقدر تتجاوز السياسة. اكتب سبب التجاوز:`);
    if (reason === null || !reason.trim()) throw new AppError(`${e.message}\n${reason === null ? 'الترحيل اتلغى.' : 'لازم تكتب سبب التجاوز عشان الفاتورة تترحّل.'}`);
    return run({ reason: reason.trim() });
  }
}
