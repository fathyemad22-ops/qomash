import { auth, signInWithEmailAndPassword, signUpWithEmailAndPassword, clearConfig, sendPasswordReset } from '../firebase.js';
import { arabicError, esc } from '../lib/ui.js';

export function render(root) {
  root.innerHTML = `
  <div class="auth-wrap">
    <form class="card" id="f">
      <div class="brand" dir="ltr">souq elqomash</div>
      <h1 id="h">تسجيل الدخول</h1>
      <label>الإيميل<input type="email" id="email" dir="ltr" autocomplete="username" required></label>
      <label>كلمة السر<input type="password" id="pass" dir="ltr" autocomplete="current-password" required></label>
      <label id="nameRow" hidden>اسم المكتب<input id="office" placeholder="مثال: محل القماش بتاع أحمد"></label>
      <small class="muted" id="hint" hidden>هيتعملك مكتب جديد لوحدك، وإنت المدير فيه. بياناتك مش بتتشارك مع أي حد تاني.</small>
      <div id="err" class="error" hidden></div>
      <button class="btn primary big" id="go">دخول</button>
      <button type="button" class="btn link" id="mode">معنديش حساب — أعمل حساب جديد</button>
      <button type="button" class="btn link" id="forgot">نسيت كلمة السر</button>
      <button type="button" class="btn link" id="reset">تغيير إعداد القاعدة</button>
    </form>
  </div>`;
  const f = root.querySelector('#f');
  const err = root.querySelector('#err');
  let signup = false;

  const setMode = (on) => {
    signup = on;
    root.querySelector('#h').textContent = on ? 'حساب جديد' : 'تسجيل الدخول';
    root.querySelector('#go').textContent = on ? 'إنشاء الحساب والمكتب' : 'دخول';
    root.querySelector('#nameRow').hidden = !on;
    root.querySelector('#hint').hidden = !on;
    root.querySelector('#pass').autocomplete = on ? 'new-password' : 'current-password';
    root.querySelector('#mode').textContent = on ? 'عندي حساب — أدخل' : 'معنديش حساب — أعمل حساب جديد';
    err.hidden = true;
  };
  root.querySelector('#mode').onclick = () => setMode(!signup);

  f.onsubmit = async (e) => {
    e.preventDefault();
    const btn = root.querySelector('#go');
    const email = root.querySelector('#email').value.trim();
    const pass = root.querySelector('#pass').value;
    btn.disabled = true; err.hidden = true;
    try {
      if (!signup) {
        await signInWithEmailAndPassword(auth, email, pass);
      } else {
        const office = root.querySelector('#office').value.trim();
        if (!office) throw new Error('اكتب اسم المكتب');
        if (pass.length < 6) throw new Error('كلمة السر 6 حروف أو أرقام على الأقل');
        await signUpWithEmailAndPassword(auth, email, pass, office);
        location.hash = '';
        location.reload();
      }
    } catch (ex) {
      err.hidden = false; err.innerHTML = esc(arabicError(ex));
    } finally { btn.disabled = false; }
  };
  root.querySelector('#forgot').onclick = async () => {
    const email = root.querySelector('#email').value.trim();
    err.hidden = true;
    if (!email) { err.hidden = false; err.textContent = 'اكتب إيميلك الأول فوق، وبعدين اضغط "نسيت كلمة السر"'; return; }
    try {
      await sendPasswordReset(email);
      err.hidden = false; err.style.color = '';
      err.innerHTML = esc('بعتنالك رابط على الإيميل. افتحه واكتب كلمة سر جديدة. (لو ماجالكش، بص في الـSpam)');
    } catch (ex) {
      err.hidden = false; err.innerHTML = esc(arabicError(ex));
    }
  };
  root.querySelector('#reset').onclick = () => {
    if (confirm('هتمسح إعداد القاعدة من الجهاز ده وترجعه للافتراضي. متأكد؟')) { clearConfig(); location.reload(); }
  };
}
