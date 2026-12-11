// Minimal hash router with scroll restoration on back/forward.

const routes = [];
let current = null; // { cleanup }
let pushIntent = false;
const scrollPositions = new Map();
let lastKey = null;

export function route(pattern, loader) {
  const keys = [];
  const re = new RegExp(
    '^' +
      pattern.replace(/\//g, '\\/').replace(/:(\w+)/g, (_, k) => {
        keys.push(k);
        return '([^/]+)';
      }) +
      '$',
  );
  routes.push({ re, keys, loader, pattern });
}

export function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/library';
  const [path, qs = ''] = raw.split('?');
  return { path, query: Object.fromEntries(new URLSearchParams(qs)), key: raw };
}

export function navigate(hash, { replace = false } = {}) {
  pushIntent = true;
  if (replace) {
    history.replaceState(null, '', hash);
    render();
  } else {
    location.hash = hash;
  }
}

/** Update the current URL's query without re-rendering. */
export function setQuery(params) {
  const { path, query } = parseHash();
  const merged = { ...query, ...params };
  for (const k of Object.keys(merged)) if (merged[k] == null || merged[k] === '') delete merged[k];
  const qs = new URLSearchParams(merged).toString();
  const hash = '#' + path + (qs ? '?' + qs : '');
  history.replaceState(null, '', hash);
  lastKey = hash.slice(1);
}

// How many in-app pages we can safely go back to.
let depth = 0;

/** Go back inside the app, or to a sensible parent when opened via deep link. */
export function back(fallback = '#/library') {
  if (depth > 0) {
    history.back();
  } else {
    navigate(fallback, { replace: true });
  }
}

let renderId = 0;

async function render(e) {
  const token = ++renderId;
  const { path, query, key } = parseHash();

  if (lastKey) scrollPositions.set(lastKey, window.scrollY);
  const restore = !pushIntent && scrollPositions.has(key) ? scrollPositions.get(key) : 0;
  if (e?.type === 'hashchange') depth = pushIntent ? depth + 1 : Math.max(0, depth - 1);
  pushIntent = false;
  lastKey = key;

  if (current?.cleanup) {
    try {
      current.cleanup();
    } catch (e) {
      console.error(e);
    }
  }
  current = null;

  const main = document.getElementById('main');
  for (const r of routes) {
    const m = path.match(r.re);
    if (!m) continue;
    const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
    window.scrollTo(0, 0);
    document.dispatchEvent(new CustomEvent('yomu:route', { detail: { path, pattern: r.pattern } }));
    const view = await r.loader();
    if (token !== renderId) return;
    // Fresh container per view: listeners attached to it disappear with it.
    const container = document.createElement('div');
    main.replaceChildren(container);
    const result = view.render(container, { params, query }) || {};
    current = result;
    if (result.ready && restore) {
      result.ready.then(() => requestAnimationFrame(() => window.scrollTo(0, restore))).catch(() => {});
    } else if (restore) {
      requestAnimationFrame(() => window.scrollTo(0, restore));
    }
    return;
  }
  location.hash = '#/library';
}

export function startRouter() {
  window.addEventListener('hashchange', render);
  // Links inside the app are navigations "forward": don't restore old scroll.
  document.addEventListener(
    'click',
    (e) => {
      const a = e.target.closest('a[href^="#/"]');
      if (a && !e.metaKey && !e.ctrlKey && !e.shiftKey) pushIntent = true;
    },
    true,
  );
  render();
}

/** Replace the current URL (e.g. reader moving to the next chapter) without rendering. */
export function replacePath(hash) {
  history.replaceState(null, '', hash);
  lastKey = hash.replace(/^#/, '');
}
