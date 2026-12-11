import { route, startRouter } from './router.js';
import { html, ic, setHTML, el } from './ui.js';

const NAV = [
  { href: '#/library', match: ['/library'], label: 'Library', icon: 'library' },
  { href: '#/updates', match: ['/updates'], label: 'Updates', icon: 'bell' },
  { href: '#/history', match: ['/history'], label: 'History', icon: 'history' },
  { href: '#/browse', match: ['/browse', '/source'], label: 'Browse', icon: 'compass' },
  { href: '#/more', match: ['/more'], label: 'More', icon: 'sliders' },
];

function renderNav() {
  setHTML(
    document.getElementById('nav'),
    html`
      <div class="nav-brand"><img src="/icon.svg" alt="" width="34" height="34"><span>Yomu</span></div>
      <ul class="nav-list">
        ${NAV.map(
          (n) => html`<li style="display:contents"><a class="nav-link" href="${n.href}" data-match="${n.match.join(',')}">
            ${ic(n.icon)}<span>${n.label}</span></a></li>`,
        )}
      </ul>
      <div class="nav-footer">Powered by Suwayomi</div>`,
  );
}

function highlightNav(path) {
  for (const a of document.querySelectorAll('.nav-link')) {
    const active = a.dataset.match.split(',').some((m) => path === m || path.startsWith(m + '/'));
    if (active) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
}

document.addEventListener('yomu:route', (e) => {
  const { path } = e.detail;
  highlightNav(path);
  document.body.classList.toggle('is-reading', path.startsWith('/read/'));
});

/* ---------- Auth ---------- */

async function authStatus() {
  try {
    const r = await fetch('/auth/status', { credentials: 'same-origin' });
    return await r.json();
  } catch {
    return { required: false, authenticated: true };
  }
}

function showLogin() {
  document.getElementById('app').hidden = true;
  const existing = document.getElementById('login');
  if (existing) return;
  const node = el(html`
    <div class="login" id="login">
      <form class="login-card" novalidate>
        <img class="login-logo" src="/icon.svg" alt="">
        <div class="stack" style="gap:6px">
          <h1>Welcome back</h1>
          <p>Enter your password to open your library.</p>
        </div>
        <input type="text" name="username" autocomplete="username" value="yomu" hidden>
        <div class="field">
          <label class="field-label" for="login-password">Password</label>
          <input class="input" id="login-password" name="password" type="password" autocomplete="current-password" required aria-describedby="login-error">
          <div class="field-error" id="login-error" role="alert" hidden></div>
        </div>
        <button class="btn btn-primary btn-block" type="submit">${ic('lock')} Unlock</button>
      </form>
    </div>`);
  document.body.prepend(node);
  const form = node.querySelector('form');
  const input = node.querySelector('#login-password');
  const error = node.querySelector('#login-error');
  input.focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button');
    btn.disabled = true;
    error.hidden = true;
    input.removeAttribute('aria-invalid');
    try {
      const r = await fetch('/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: input.value }),
        credentials: 'same-origin',
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Sign in failed.');
      node.remove();
      document.getElementById('app').hidden = false;
      boot();
    } catch (err) {
      error.innerHTML = '';
      error.append(err.message);
      error.hidden = false;
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      input.select();
    } finally {
      btn.disabled = false;
    }
  });
}

window.addEventListener('yomu:auth-required', showLogin);

/* ---------- Routes ---------- */

route('/library', () => import('./views/library.js'));
route('/updates', () => import('./views/updates.js'));
route('/history', () => import('./views/history.js'));
route('/browse', () => import('./views/browse.js'));
route('/browse/:tab', () => import('./views/browse.js'));
route('/source/:id', () => import('./views/source.js'));
route('/manga/:id', () => import('./views/manga.js'));
route('/read/:id', () => import('./views/reader.js'));
route('/more', () => import('./views/more.js'));
route('/more/:section', () => import('./views/more.js'));

let booted = false;
function boot() {
  if (booted) return;
  booted = true;
  renderNav();
  startRouter();
}

(async () => {
  const s = await authStatus();
  if (s.required && !s.authenticated) showLogin();
  else boot();
})();
