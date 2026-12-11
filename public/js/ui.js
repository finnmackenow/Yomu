import { icon } from './icons.js';

/* ---------- HTML templating with automatic escaping ---------- */

const RAW = Symbol('raw');
export const raw = (s) => ({ [RAW]: String(s ?? '') });

export function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderValue(v) {
  if (v == null || v === false) return '';
  if (Array.isArray(v)) return v.map(renderValue).join('');
  if (typeof v === 'object' && RAW in v) return v[RAW];
  return esc(v);
}

/** Tagged template: html`<p>${userText}</p>` escapes; nested html`` results stay raw. */
export function html(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i++) out += renderValue(values[i]) + strings[i + 1];
  return raw(out);
}

export const ic = (name, cls) => raw(icon(name, cls));

export function el(markup) {
  const t = document.createElement('template');
  t.innerHTML = typeof markup === 'string' ? markup : markup[RAW];
  return t.content.firstElementChild;
}

export function setHTML(node, markup) {
  node.innerHTML = typeof markup === 'string' ? markup : markup[RAW];
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/* ---------- Formatting ---------- */

const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
const dayFmt = new Intl.DateTimeFormat('en', { weekday: 'long' });
const dateFmt = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric' });
const shortDateFmt = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short' });
const timeFmt = new Intl.DateTimeFormat('en', { hour: '2-digit', minute: '2-digit' });

/** Suwayomi mixes seconds and milliseconds. Normalise to ms. */
export function toMs(ts) {
  const n = Number(ts);
  if (!n) return 0;
  return n < 1e12 ? n * 1000 : n;
}

export function relativeTime(ts) {
  const ms = toMs(ts);
  if (!ms) return '';
  const diff = (ms - Date.now()) / 1000;
  const abs = Math.abs(diff);
  if (abs < 60) return 'just now';
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  if (abs < 86400 * 7) return rtf.format(Math.round(diff / 86400), 'day');
  return formatDate(ms);
}

export function formatDate(ts) {
  const ms = toMs(ts);
  if (!ms) return '';
  const d = new Date(ms);
  return d.getFullYear() === new Date().getFullYear() ? shortDateFmt.format(d) : dateFmt.format(d);
}

export const formatTime = (ts) => (toMs(ts) ? timeFmt.format(new Date(toMs(ts))) : '');

export function dayLabel(ts) {
  const d = new Date(toMs(ts));
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const that = new Date(d);
  that.setHours(0, 0, 0, 0);
  const days = Math.round((today - that) / 864e5);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return dayFmt.format(d);
  return dateFmt.format(d);
}

let langNames;
try {
  langNames = new Intl.DisplayNames(['en'], { type: 'language' });
} catch {
  langNames = null;
}
export function langName(code) {
  if (!code) return 'Other';
  if (code === 'all') return 'Multi-language';
  if (code === 'localsourcelang' || code === 'other') return 'Other';
  try {
    return langNames?.of(code) || code.toUpperCase();
  } catch {
    return code.toUpperCase();
  }
}
export const langShort = (code) =>
  code === 'localsourcelang' ? 'LOCAL' : code === 'all' ? 'ALL' : String(code || '').toUpperCase();

export function statusLabel(s) {
  return (
    {
      ONGOING: 'Ongoing',
      COMPLETED: 'Completed',
      LICENSED: 'Licensed',
      PUBLISHING_FINISHED: 'Publishing finished',
      CANCELLED: 'Cancelled',
      ON_HIATUS: 'On hiatus',
    }[s] || 'Unknown status'
  );
}

export function cleanExtName(name) {
  return String(name || '').replace(/^Tachiyomi:\s*/i, '');
}

/* ---------- Components ---------- */

/** Cover image with fade-in and graceful fallback. */
export function cover(url, title, { eager = false } = {}) {
  const img = url
    ? html`<img src="${url}" alt="" loading="${eager ? 'eager' : 'lazy'}" decoding="async" onload="this.classList.add('is-loaded')" onerror="this.remove()">`
    : '';
  return html`<div class="cover"><div class="cover-fallback" aria-hidden="true">${title || ''}</div>${img}</div>`;
}

export function coverCard({ href, url, title, sub, badges = '' }) {
  return html`
    <a class="cover-card" href="${href}">
      <div style="position:relative">
        ${cover(url, title)}
        ${badges ? html`<div class="cover-badges">${badges}</div>` : ''}
      </div>
      <div class="cover-title">${title}</div>
      ${sub ? html`<div class="cover-sub">${sub}</div>` : ''}
    </a>`;
}

export function skeletonGrid(n = 12) {
  return html`<div class="cover-grid" aria-hidden="true">${Array.from({ length: n }, () => html`
    <div class="cover-card"><div class="skeleton" style="aspect-ratio:2/3;border-radius:var(--r-md)"></div>
    <div class="skeleton skeleton-text" style="width:80%"></div></div>`)}</div>`;
}

export function skeletonRows(n = 6) {
  return html`<div class="list" aria-hidden="true">${Array.from({ length: n }, () => html`
    <div class="row"><div class="skeleton" style="width:44px;height:64px;border-radius:6px"></div>
    <div class="row-body stack" style="gap:8px"><div class="skeleton skeleton-text" style="width:60%"></div>
    <div class="skeleton skeleton-text" style="width:35%"></div></div></div>`)}</div>`;
}

export function emptyState({ iconName = 'inbox', title, text, action = '' }) {
  return html`
    <div class="empty">
      <div class="empty-art">${ic(iconName)}</div>
      <h2>${title}</h2>
      ${text ? html`<p>${text}</p>` : ''}
      ${action}
    </div>`;
}

export function errorState(err, retryAction = 'retry') {
  return html`
    <div class="empty">
      <div class="empty-art" style="color:var(--danger)">${ic('alert')}</div>
      <h2>Something went wrong</h2>
      <p>${err?.message || String(err)}</p>
      <button class="btn btn-secondary" data-action="${retryAction}">${ic('refresh')} Try again</button>
    </div>`;
}

export function loadingBlock(label = 'Loading') {
  return html`<div class="loading-block" role="status"><div class="spinner spinner-lg"></div><span class="text-sm">${label}…</span></div>`;
}

/* ---------- Toasts ---------- */

export function toast(message, { error = false, timeout = 3200 } = {}) {
  const root = document.getElementById('toast-root');
  const t = el(html`<div class="toast${error ? ' is-error' : ''}">${ic(error ? 'alert' : 'check')}<span>${message}</span></div>`);
  root.append(t);
  setTimeout(() => {
    t.classList.add('is-leaving');
    t.addEventListener('animationend', () => t.remove(), { once: true });
    setTimeout(() => t.remove(), 400);
  }, timeout);
}

/* ---------- Sheets / dialogs ---------- */

let openSheetCount = 0;

/**
 * Opens a bottom sheet (dialog on desktop).
 * content: html`` markup. actions: [{label, icon, danger, onClick}]
 * Returns { close, node }.
 */
export function openSheet({ title, content = '', actions = [], onClose } = {}) {
  const root = document.getElementById('overlay-root');
  const previouslyFocused = document.activeElement;
  const scrim = el('<div class="scrim"></div>');
  const titleId = 'sheet-title-' + Math.random().toString(36).slice(2, 8);
  const sheet = el(html`
    <div class="sheet" role="dialog" aria-modal="true" ${raw(title ? `aria-labelledby="${titleId}"` : 'aria-label="Options"')} tabindex="-1">
      <div class="sheet-grabber" aria-hidden="true"></div>
      ${title ? html`<div class="sheet-head"><h2 class="sheet-title" id="${titleId}">${title}</h2>
        <button class="icon-btn" data-close aria-label="Close">${ic('x')}</button></div>` : ''}
      ${content ? html`<div class="sheet-body">${content}</div>` : ''}
      ${actions.length ? html`<div class="sheet-actions">${actions.map((a, i) => html`
        <button class="sheet-action${a.danger ? ' is-danger' : ''}" data-index="${i}">${a.icon ? ic(a.icon) : ''}<span>${a.label}</span></button>`)}</div>` : ''}
    </div>`);

  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    openSheetCount--;
    document.removeEventListener('keydown', onKey, true);
    scrim.classList.add('is-leaving');
    sheet.classList.add('is-leaving');
    const done = () => {
      scrim.remove();
      sheet.remove();
    };
    sheet.addEventListener('animationend', done, { once: true });
    setTimeout(done, 400);
    if (previouslyFocused && previouslyFocused.focus) previouslyFocused.focus({ preventScroll: true });
    onClose?.();
  }

  function onKey(e) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    } else if (e.key === 'Tab') {
      const focusables = $$('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])', sheet).filter(
        (n) => !n.disabled && n.offsetParent !== null,
      );
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  }

  scrim.addEventListener('click', close);
  sheet.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) return close();
    const btn = e.target.closest('.sheet-action');
    if (btn) {
      const action = actions[Number(btn.dataset.index)];
      close();
      action?.onClick?.();
    }
  });
  document.addEventListener('keydown', onKey, true);
  root.append(scrim, sheet);
  openSheetCount++;
  requestAnimationFrame(() => {
    const target = sheet.querySelector('[autofocus]') || sheet;
    target.focus({ preventScroll: true });
  });
  return { close, node: sheet };
}

export const isSheetOpen = () => openSheetCount > 0;

export function confirmSheet({ title, text, confirmLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    let result = false;
    const { node, close } = openSheet({
      title,
      content: html`<p class="muted text-sm">${text}</p>
        <div class="cluster mt-6" style="justify-content:flex-end">
          <button class="btn btn-ghost" data-close>Cancel</button>
          <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-confirm autofocus>${confirmLabel}</button>
        </div>`,
      onClose: () => resolve(result),
    });
    node.querySelector('[data-confirm]').addEventListener('click', () => {
      result = true;
      close();
    });
  });
}

/* ---------- Behaviours ---------- */

/** Adds .is-stuck to an element once the page scrolls past a threshold. */
export function watchScroll(node, threshold = 8) {
  let ticking = false;
  const update = () => {
    ticking = false;
    node.classList.toggle('is-stuck', window.scrollY > threshold);
  };
  const onScroll = () => {
    if (!ticking) {
      ticking = true;
      requestAnimationFrame(update);
    }
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  update();
  return () => window.removeEventListener('scroll', onScroll);
}

/** Calls cb when sentinel approaches the viewport. Returns disconnect fn. */
export function onVisible(sentinel, cb, rootMargin = '800px 0px') {
  const io = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) cb();
    },
    { rootMargin },
  );
  io.observe(sentinel);
  return () => io.disconnect();
}

export function debounce(fn, ms) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

/** Runs async tasks with a concurrency limit. */
export async function pool(items, limit, worker) {
  let i = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
}

export const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem('yomu.' + key);
      return v == null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem('yomu.' + key, JSON.stringify(value));
    } catch {
      /* storage full or disabled */
    }
  },
};
