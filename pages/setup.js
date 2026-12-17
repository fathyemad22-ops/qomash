import { parseConfigText, saveConfig } from '../firebase.js';
import { esc } from '../lib/ui.js';

export function render(root) {
  root.innerHTML = `
  <div class="auth-wrap">
    <div class="card">
      <div class="brand" dir="ltr">Tex control</div>
      <h1>إعداد أول مرة</h1>
      <p class="muted">الصق إعداد Firebase مرة واحدة بس. هيتحفظ على الجهاز ده، وكل جهاز جديد هيطلبه أول مرة.</p>
      <label>إعداد Firebase (firebaseConfig)
        <textarea id="cfg" rows="9" dir="ltr" placeholder='const firebaseConfig = { apiKey: "...", authDomain: "...", projectId: "...", appId: "..." };'></textarea>
      </label>
      <label>كود المكتب
        <input id="office" dir="ltr" value="main" autocomplete="off">
        <small class="muted">سيبه "main" إلا لو عندك سبب. لازم يبقى نفس الكود على كل الأجهزة.</small>
      </label>
      <div id="err" class="error" hidden></div>
      <button id="save" class="btn primary big">حفظ ومتابعة</button>
    </div>
  </div>`;
  root.querySelector('#save').onclick = () => {
    const err = root.querySelector('#err');
    try {
      const cfg = parseConfigText(root.querySelector('#cfg').value);
      const office = root.querySelector('#office').value.trim();
      if (!/^[\w-]{1,40}$/.test(office)) throw new Error('كود المكتب حروف إنجليزي وأرقام بس، من غير مسافات');
      saveConfig(cfg, office);
      location.hash = '';
      location.reload();
    } catch (e) {
      err.hidden = false; err.innerHTML = esc(e.message);
    }
  };
}
