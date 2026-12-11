import { getStores, addStore, removeStore, refreshExtensions, getServerInfo, setUpdateInterval, normalizeRepoUrl } from '../api.js';
import { back } from '../router.js';
import { html, ic, setHTML, $, skeletonRows, errorState, watchScroll, toast, confirmSheet, openSheet } from '../ui.js';

const INTERVALS = [
  [0, 'Off'],
  [6, 'Every 6 hours'],
  [12, 'Every 12 hours'],
  [24, 'Daily'],
  [48, 'Every 2 days'],
  [168, 'Weekly'],
];

export function render(main, { params }) {
  if (params.section === 'repos') return renderRepos(main);
  return renderMore(main);
}

/* ======================================================================
   More
   ====================================================================== */

function renderMore(main) {
  const cleanups = [];
  setHTML(
    main,
    html`<div class="page page-narrow">
      <header class="page-header" id="mo-header">
        <div class="page-header-row"><h1 class="page-title">More</h1></div>
      </header>
      <div class="stack-lg mt-2" id="mo-body">${skeletonRows(4)}</div>
    </div>`,
  );
  cleanups.push(watchScroll($('#mo-header', main)));
  const body = $('#mo-body', main);

  async function load() {
    let info;
    let stores = [];
    let auth = { required: false };
    try {
      [info, stores, auth] = await Promise.all([
        getServerInfo(),
        getStores().catch(() => []),
        fetch('/auth/status').then((r) => r.json()).catch(() => ({ required: false })),
      ]);
    } catch (err) {
      setHTML(body, errorState(err));
      return;
    }
    const interval = info.settings.globalUpdateInterval;
    const intervalLabel = (INTERVALS.find(([h]) => h === interval) || [0, `Every ${interval} hours`])[1];

    setHTML(
      body,
      html`
        <section>
          <h2 class="eyebrow" style="margin-bottom:var(--s2)">Sources</h2>
          <div class="list-group">
            <a class="row" href="#/more/repos">
              <span class="row-icon">${ic('gitBranch')}</span>
              <span class="row-body"><span class="row-title" style="display:block">Repositories</span>
                <span class="row-sub" style="display:block">${stores.length ? `${stores.length} added` : 'Add a Tachiyomi extension repository'}</span></span>
              <span class="row-end">${ic('chevronRight', 'icon-sm')}</span>
            </a>
            <a class="row" href="#/browse/extensions">
              <span class="row-icon">${ic('puzzle')}</span>
              <span class="row-body"><span class="row-title" style="display:block">Extensions</span>
                <span class="row-sub" style="display:block">Install, update and remove sources</span></span>
              <span class="row-end">${ic('chevronRight', 'icon-sm')}</span>
            </a>
          </div>
        </section>

        <section>
          <h2 class="eyebrow" style="margin-bottom:var(--s2)">Library</h2>
          <div class="list-group">
            <button class="row" data-action="interval">
              <span class="row-icon">${ic('clock')}</span>
              <span class="row-body"><span class="row-title" style="display:block">Automatic update check</span>
                <span class="row-sub" style="display:block" id="mo-interval">${intervalLabel}</span></span>
              <span class="row-end">${ic('chevronRight', 'icon-sm')}</span>
            </button>
            <a class="row" href="#/updates">
              <span class="row-icon">${ic('bell')}</span>
              <span class="row-body"><span class="row-title" style="display:block">Check for new chapters now</span>
                <span class="row-sub" style="display:block">Opens Updates</span></span>
              <span class="row-end">${ic('chevronRight', 'icon-sm')}</span>
            </a>
          </div>
        </section>

        <section>
          <h2 class="eyebrow" style="margin-bottom:var(--s2)">About</h2>
          <div class="list-group">
            <div class="row">
              <span class="row-icon">${ic('server')}</span>
              <span class="row-body"><span class="row-title" style="display:block">${info.aboutServer.name}</span>
                <span class="row-sub" style="display:block">${info.aboutServer.version} · ${info.aboutServer.buildType}</span></span>
            </div>
            <div class="row">
              <span class="row-icon"><img src="/icon.svg" alt=""></span>
              <span class="row-body"><span class="row-title" style="display:block">Yomu</span>
                <span class="row-sub" style="display:block">Web reader 1.0</span></span>
            </div>
            ${auth.required
              ? html`<button class="row" data-action="logout">
                  <span class="row-icon" style="color:var(--danger)">${ic('logout')}</span>
                  <span class="row-body"><span class="row-title" style="display:block;color:var(--danger)">Sign out</span></span>
                </button>`
              : ''}
          </div>
        </section>`,
    );
  }

  main.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-action]');
    if (!t) return;
    if (t.dataset.action === 'retry') load();
    else if (t.dataset.action === 'logout') {
      await fetch('/auth/logout', { method: 'POST' });
      location.reload();
    } else if (t.dataset.action === 'interval') {
      openSheet({
        title: 'Automatic update check',
        content: html`<p class="muted text-sm">How often the server looks for new chapters of titles in your library.</p>`,
        actions: INTERVALS.map(([h, label]) => ({
          label,
          icon: 'clock',
          onClick: async () => {
            try {
              await setUpdateInterval(h);
              $('#mo-interval', main).textContent = label;
              toast('Saved');
            } catch (err) {
              toast(err.message, { error: true });
            }
          },
        })),
      });
    }
  });

  const ready = load();
  return { ready, cleanup: () => cleanups.forEach((f) => f()) };
}

/* ======================================================================
   Repositories
   ====================================================================== */

function renderRepos(main) {
  const cleanups = [];
  setHTML(
    main,
    html`<div class="page page-narrow">
      <header class="page-header" id="re-header">
        <div class="page-header-row">
          <button class="icon-btn" data-action="back" aria-label="Back" style="margin-left:-10px">${ic('back')}</button>
          <h1 class="page-title" style="font-size:var(--fs-2xl)">Repositories</h1>
        </div>
      </header>

      <form class="stack mt-2" id="re-form" novalidate>
        <div class="field">
          <label class="field-label" for="re-url">Repository URL</label>
          <div class="cluster" style="flex-wrap:nowrap">
            <input class="input" id="re-url" name="url" type="url" inputmode="url" autocomplete="off" spellcheck="false"
              placeholder="https://github.com/owner/repo" aria-describedby="re-hint re-error" required>
            <button class="btn btn-primary" type="submit" id="re-submit">${ic('plus')} Add</button>
          </div>
          <p class="field-hint" id="re-hint">A GitHub repository or a direct link to its <code>index.min.json</code>. Only add repositories you trust: extensions run code on your server.</p>
          <p class="field-error" id="re-error" role="alert" hidden></p>
        </div>
      </form>

      <section class="section" aria-live="polite">
        <div class="section-head"><h2 class="eyebrow">Added</h2></div>
        <div id="re-list">${skeletonRows(2)}</div>
      </section>
    </div>`,
  );
  cleanups.push(watchScroll($('#re-header', main)));
  const list = $('#re-list', main);
  const input = $('#re-url', main);
  const error = $('#re-error', main);

  async function load() {
    try {
      const stores = await getStores();
      if (!stores.length) {
        setHTML(
          list,
          html`<div class="notice">${ic('info')}<span>No repositories yet. Paste the URL of a Tachiyomi / Mihon extension repository above.</span></div>`,
        );
        return;
      }
      setHTML(
        list,
        html`<div class="list-group">${stores.map(
          (s) => html`<div class="row">
            <span class="row-icon">${ic('package')}</span>
            <span class="row-body">
              <span class="row-title" style="display:block">${s.name || 'Repository'}${s.badgeLabel ? html` <span class="lang-pill">${s.badgeLabel}</span>` : ''}</span>
              <span class="repo-url" style="display:block">${s.indexUrl}</span>
              <span class="row-sub" style="display:block">${s.extensions.totalCount} extensions</span>
            </span>
            <button class="icon-btn" data-action="remove" data-url="${s.indexUrl}" aria-label="Remove ${s.name || s.indexUrl}">${ic('trash', 'icon-sm')}</button>
          </div>`,
        )}</div>`,
      );
    } catch (err) {
      setHTML(list, errorState(err));
    }
  }

  function showError(msg) {
    error.innerHTML = '';
    error.append(msg);
    error.hidden = false;
    input.setAttribute('aria-invalid', 'true');
    input.focus();
  }

  input.addEventListener('input', () => {
    error.hidden = true;
    input.removeAttribute('aria-invalid');
  });

  $('#re-form', main).addEventListener('submit', async (e) => {
    e.preventDefault();
    let url;
    try {
      url = normalizeRepoUrl(input.value);
    } catch (err) {
      showError(err.message);
      return;
    }
    const btn = $('#re-submit', main);
    btn.disabled = true;
    setHTML(btn, html`<span class="spinner"></span> Adding`);
    try {
      await addStore(url);
      const count = await refreshExtensions().catch(() => null);
      input.value = '';
      toast(count != null ? `Repository added · ${count} extensions available` : 'Repository added');
      load();
    } catch (err) {
      const notFound = /\b404\b/.test(err.message);
      showError(
        notFound
          ? `Nothing found at ${url}. Check the address: it must point to a repository that contains an index.min.json.`
          : `Could not add this repository. ${err.message}`,
      );
    } finally {
      btn.disabled = false;
      setHTML(btn, html`${ic('plus')} Add`);
    }
  });

  main.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-action]');
    if (!t) return;
    if (t.dataset.action === 'back') back('#/more');
    else if (t.dataset.action === 'retry') load();
    else if (t.dataset.action === 'remove') {
      const ok = await confirmSheet({
        title: 'Remove repository?',
        text: 'Installed extensions stay installed, but they will no longer receive updates from this repository.',
        confirmLabel: 'Remove',
        danger: true,
      });
      if (!ok) return;
      try {
        await removeStore(t.dataset.url);
        toast('Repository removed');
        load();
      } catch (err) {
        toast(err.message, { error: true });
      }
    }
  });

  const ready = load();
  return { ready, cleanup: () => cleanups.forEach((f) => f()) };
}
