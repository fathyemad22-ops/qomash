import { auth, signInWithEmailAndPassword, clearConfig } from '../firebase.js';
import { arabicError, esc } from '../lib/ui.js';

export function render(root) {
  root.innerHTML = `
  <div class="auth-wrap">
    <form class="card" id="f">
      <div class="brand" dir="ltr">souq elqomash</div>
      <h1>تسجيل الدخول</h1>
      <label>الإيميل<input type="email" id="email" dir="ltr" autocomplete="username" required></label>
      <label>كلمة السر<input type="password" id="pass" dir="ltr" autocomplete="current-password" required></label>
      <div id="err" class="error" hidden></div>
      <button class="btn primary big" id="go">دخول</button>
      <button type="button" class="btn link" id="reset">تغيير إعداد القاعدة</button>
    </form>
  </div>`;
  const f = root.querySelector('#f');
  f.onsubmit = async (e) => {
    e.preventDefault();
    const btn = root.querySelector('#go'), err = root.querySelector('#err');
    btn.disabled = true; err.hidden = true;
    try {
      await signInWithEmailAndPassword(auth, root.querySelector('#email').value.trim(), root.querySelector('#pass').value);
    } catch (ex) {
      err.hidden = false; err.innerHTML = esc(arabicError(ex));
    } finally { btn.disabled = false; }
  };
  root.querySelector('#reset').onclick = () => {
    if (confirm('هتمسح إعداد القاعدة من الجهاز ده وترجعه للافتراضي. متأكد؟')) { clearConfig(); location.reload(); }
  };
}
