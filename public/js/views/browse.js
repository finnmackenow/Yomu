import {
  getSources, getExtensions, refreshExtensions, updateExtension, browseSource, getStores,
} from '../api.js';
import { setQuery, navigate } from '../router.js';
import {
  html, ic, setHTML, $, $$, coverCard, skeletonRows, emptyState, errorState, watchScroll,
  langName, langShort, cleanExtName, toast, openSheet, store, pool,
} from '../ui.js';

const TABS = [
  { id: 'sources', label: 'Sources' },
  { id: 'extensions', label: 'Extensions' },
  { id: 'search', label: 'Global search' },
];

const isNsfw = (x) => x.contentWarning && x.contentWarning !== 'NONE' && x.contentWarning !== 'SAFE';

/** Languages the user wants to see in Extensions / Global search. */
export function preferredLangs() {
  const browser = (navigator.language || 'en').split('-')[0];
  return store.get('browse.langs', [...new Set(['all', 'en', browser])]);
}

export function render(main, { params, query }) {
  const tab = TABS.some((t) => t.id === params.tab) ? params.tab : 'sources';
  const cleanups = [];

  setHTML(
    main,
    html`<div class="page">
      <header class="page-header" id="br-header">
        <div class="page-header-row">
          <h1 class="page-title">Browse</h1>
          <div class="page-header-actions">
            <a class="icon-btn" href="#/more/repos" aria-label="Manage repositories">${ic('gitBranch')}</a>
          </div>
        </div>
        <div class="page-header-tools">
          <div class="segmented" role="tablist" aria-label="Browse sections">
            ${TABS.map((t) => html`<button role="tab" aria-selected="${String(t.id === tab)}" data-tab="${t.id}">${t.label}</button>`)}
          </div>
          <div id="br-tools"></div>
        </div>
      </header>
      <section id="br-body" class="mt-2"></section>
    </div>`,
  );

  cleanups.push(watchScroll($('#br-header', main)));

  main.addEventListener('click', (e) => {
    const t = e.target.closest('[data-tab]');
    if (t) navigate('#/browse/' + t.dataset.tab, { replace: true });
  });

  const body = $('#br-body', main);
  const tools = $('#br-tools', main);
  let ready;
  if (tab === 'sources') ready = renderSources(body, tools);
  else if (tab === 'extensions') ready = renderExtensions(body, tools);
  else ready = renderGlobalSearch(body, tools, query, cleanups);

  return { ready, cleanup: () => cleanups.forEach((f) => f()) };
}

/* ======================================================================
   Sources
   ====================================================================== */

async function renderSources(body, tools) {
  setHTML(
    tools,
    html`<label class="search"><span class="sr-only">Filter sources</span>${ic('search')}
      <input class="input" type="search" id="src-filter" placeholder="Filter sources" autocomplete="off"></label>`,
  );
  setHTML(body, skeletonRows(6));

  let sources;
  try {
    sources = await getSources();
  } catch (err) {
    setHTML(body, errorState(err));
    body.querySelector('[data-action="retry"]')?.addEventListener('click', () => renderSources(body, tools));
    return;
  }

  const recent = store.get('browse.recentSources', []);

  function sourceRow(s) {
    return html`
      <div class="row has-link" data-name="${(s.displayName + ' ' + s.lang).toLowerCase()}">
        <a class="row-link" href="#/source/${s.id}">
          <span class="row-icon"><img src="${s.iconUrl}" alt="" loading="lazy" onerror="this.style.visibility='hidden'"></span>
          <span class="row-body">
            <span class="row-title" style="display:block">${s.displayName.replace(/\s*\([^)]*\)$/, '')}</span>
            <span class="row-sub" style="display:flex;gap:6px;align-items:center">
              <span class="lang-pill">${langShort(s.lang)}</span>
              ${isNsfw(s) ? html`<span class="lang-pill nsfw-pill">18+</span>` : ''}
            </span>
          </span>
        </a>
        ${s.supportsLatest ? html`<a class="btn btn-ghost btn-sm" href="#/source/${s.id}?tab=latest">Latest</a>` : ''}
      </div>`;
  }

  const onlyLocal = sources.every((s) => s.id === '0');
  const groups = new Map();
  for (const s of sources) {
    const key = s.id === '0' ? 'localsourcelang' : s.lang;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  const order = [...groups.keys()].sort((a, b) => {
    const rank = (k) => (k === 'localsourcelang' ? 2 : k === 'all' ? 0 : 1);
    return rank(a) - rank(b) || langName(a).localeCompare(langName(b));
  });
  const recentSources = recent.map((id) => sources.find((s) => s.id === id)).filter(Boolean).slice(0, 4);

  setHTML(
    body,
    html`
      ${onlyLocal ? html`<div class="notice mt-2">${ic('info')}<div class="stack" style="gap:6px">
          <strong style="color:var(--text)">Add your first source</strong>
          <span>Add a Tachiyomi extension repository, then install extensions to get sources.</span>
          <div class="cluster mt-2"><a class="btn btn-primary btn-sm" href="#/more/repos">${ic('plus')} Add repository</a>
          <a class="btn btn-secondary btn-sm" href="#/browse/extensions">${ic('puzzle')} Extensions</a></div></div></div>` : ''}
      ${recentSources.length ? html`<div class="section" data-group>
          <div class="section-head"><h2 class="eyebrow">Recently used</h2></div>
          <div class="list-group">${recentSources.map(sourceRow)}</div></div>` : ''}
      ${order.map((k) => html`
        <div class="section" data-group>
          <div class="section-head"><h2 class="eyebrow">${langName(k)}</h2></div>
          <div class="list-group">${groups.get(k).sort((a, b) => a.displayName.localeCompare(b.displayName)).map(sourceRow)}</div>
        </div>`)}`,
  );

  $('#src-filter', tools).addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    for (const group of $$('[data-group]', body)) {
      let visible = 0;
      for (const r of $$('[data-name]', group)) {
        const show = !q || r.dataset.name.includes(q);
        r.hidden = !show;
        if (show) visible++;
      }
      group.hidden = visible === 0;
    }
  });
}

/* ======================================================================
   Extensions
   ====================================================================== */

async function renderExtensions(body, tools) {
  let all = [];
  let stores = [];
  let filter = '';
  let langs = preferredLangs();
  const busy = new Set();

  setHTML(
    tools,
    html`<div class="cluster" style="flex-wrap:nowrap">
      <label class="search grow"><span class="sr-only">Search extensions</span>${ic('search')}
        <input class="input" type="search" id="ext-filter" placeholder="Search extensions" autocomplete="off"></label>
      <button class="icon-btn" data-ext="langs" aria-label="Choose languages">${ic('globe')}</button>
      <button class="icon-btn" data-ext="refresh" aria-label="Refresh extension list">${ic('refresh')}</button>
    </div>`,
  );
  setHTML(body, skeletonRows(8));

  async function load(refresh = false) {
    try {
      if (refresh) await refreshExtensions();
      [all, stores] = await Promise.all([getExtensions(), getStores()]);
      draw();
    } catch (err) {
      setHTML(body, errorState(err));
    }
  }

  function extRow(x) {
    const working = busy.has(x.pkgName);
    let action;
    if (working) action = html`<span class="btn btn-ghost btn-sm" aria-live="polite"><span class="spinner"></span><span class="sr-only">Working</span></span>`;
    else if (x.hasUpdate) action = html`<button class="btn btn-primary btn-sm" data-ext="update" data-pkg="${x.pkgName}">Update</button>`;
    else if (x.isInstalled) action = html`<button class="icon-btn" data-ext="menu" data-pkg="${x.pkgName}" aria-label="Options for ${cleanExtName(x.name)}">${ic('more')}</button>`;
    else action = html`<button class="btn btn-tonal btn-sm" data-ext="install" data-pkg="${x.pkgName}">${ic('download')} Install</button>`;
    return html`
      <div class="row">
        <span class="row-icon"><img src="${x.iconUrl}" alt="" loading="lazy" onerror="this.style.visibility='hidden'"></span>
        <span class="row-body">
          <span class="row-title" style="display:block">${cleanExtName(x.name)}</span>
          <span class="row-sub" style="display:flex;gap:6px;align-items:center">
            <span class="lang-pill">${langShort(x.lang)}</span>
            ${isNsfw(x) ? html`<span class="lang-pill nsfw-pill">18+</span>` : ''}
            ${x.isObsolete ? html`<span class="lang-pill nsfw-pill">Obsolete</span>` : ''}
            <span>v${x.versionName}</span>
          </span>
        </span>
        <span class="row-end">${action}</span>
      </div>`;
  }

  function draw() {
    if (!stores.length && !all.some((x) => x.isInstalled)) {
      setHTML(
        body,
        emptyState({
          iconName: 'gitBranch',
          title: 'No repositories yet',
          text: 'Extensions come from Tachiyomi-compatible repositories. Add the URL of your repository to see what it offers.',
          action: html`<a class="btn btn-primary" href="#/more/repos">${ic('plus')} Add repository</a>`,
        }),
      );
      return;
    }
    const q = filter.toLowerCase();
    const match = (x) => !q || cleanExtName(x.name).toLowerCase().includes(q) || x.pkgName.toLowerCase().includes(q);
    const updates = all.filter((x) => x.hasUpdate && match(x));
    const installed = all.filter((x) => x.isInstalled && !x.hasUpdate && match(x));
    const available = all.filter((x) => !x.isInstalled && match(x) && (langs.includes(x.lang) || !langs.length));
    const byName = (a, b) => cleanExtName(a.name).localeCompare(cleanExtName(b.name));
    const section = (title, items, extra = '') =>
      items.length
        ? html`<div class="section"><div class="section-head"><h2 class="eyebrow">${title} · ${items.length}</h2>${extra}</div>
            <div class="list-group">${items.sort(byName).map(extRow)}</div></div>`
        : '';
    const allUpdates = all.filter((x) => x.hasUpdate);
    setHTML(
      body,
      html`
        ${section('Updates available', updates, allUpdates.length > 1 ? html`<button class="link-btn" data-ext="update-all">Update all</button>` : '')}
        ${section('Installed', installed)}
        ${section('Available', available.slice(0, 400))}
        ${available.length > 400 ? html`<p class="muted text-sm mt-4">Showing 400 of ${available.length}. Use search to narrow it down.</p>` : ''}
        ${!updates.length && !installed.length && !available.length
          ? emptyState({ iconName: 'search', title: 'No extensions found', text: q ? 'Try another search term.' : 'Try enabling more languages with the globe button.' })
          : ''}`,
    );
  }

  async function run(pkg, patch, verb) {
    busy.add(pkg);
    draw();
    try {
      await updateExtension(pkg, patch);
      const x = all.find((e) => e.pkgName === pkg);
      toast(`${cleanExtName(x?.name)} ${verb}`);
      all = await getExtensions();
    } catch (err) {
      toast(err.message, { error: true });
    } finally {
      busy.delete(pkg);
      draw();
    }
  }

  body.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-ext]');
    if (!t) return;
    const pkg = t.dataset.pkg;
    const x = all.find((e2) => e2.pkgName === pkg);
    switch (t.dataset.ext) {
      case 'install':
        return run(pkg, { install: true }, 'installed');
      case 'update':
        return run(pkg, { update: true }, 'updated');
      case 'update-all':
        for (const u of all.filter((e2) => e2.hasUpdate)) await run(u.pkgName, { update: true }, 'updated');
        return;
      case 'menu':
        return openSheet({
          title: cleanExtName(x.name),
          actions: [
            { label: 'Uninstall', icon: 'trash', danger: true, onClick: () => run(pkg, { uninstall: true }, 'uninstalled') },
          ],
        });
      default:
    }
  });

  tools.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-ext]');
    if (!t) return;
    if (t.dataset.ext === 'refresh') {
      t.disabled = true;
      t.innerHTML = '<span class="spinner"></span>';
      await load(true);
      toast('Extension list refreshed');
      t.disabled = false;
      setHTML(t, ic('refresh'));
    } else if (t.dataset.ext === 'langs') {
      openLangSheet(all, langs, (next) => {
        langs = next;
        draw();
      });
    }
  });

  $('#ext-filter', tools).addEventListener('input', (e) => {
    filter = e.target.value.trim();
    draw();
  });

  await load();
}

function openLangSheet(all, current, onChange) {
  const codes = [...new Set(all.map((x) => x.lang))].sort((a, b) => {
    if (a === 'all') return -1;
    if (b === 'all') return 1;
    return langName(a).localeCompare(langName(b));
  });
  const selected = new Set(current);
  const { node } = openSheet({
    title: 'Languages',
    content: html`<p class="muted text-sm">Extensions and global search only show the languages you pick.</p>
      <div class="cluster mt-4">${codes.map(
        (c) => html`<button class="chip" data-lang="${c}" aria-pressed="${String(selected.has(c))}">${langName(c)}</button>`,
      )}</div>`,
  });
  node.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-lang]');
    if (!chip) return;
    const c = chip.dataset.lang;
    if (selected.has(c)) selected.delete(c);
    else selected.add(c);
    chip.setAttribute('aria-pressed', String(selected.has(c)));
    const next = [...selected];
    store.set('browse.langs', next);
    onChange(next);
  });
}

/* ======================================================================
   Global search
   ====================================================================== */

async function renderGlobalSearch(body, tools, query, cleanups) {
  setHTML(
    tools,
    html`<form class="search" role="search" id="gs-form">
      <label class="sr-only" for="gs-input">Search all sources</label>
      ${ic('search')}
      <input class="input" type="search" id="gs-input" placeholder="Search all sources" value="${query.q || ''}" autocomplete="off" enterkeyhint="search">
    </form>`,
  );
  const input = $('#gs-input', tools);
  let runId = 0;
  cleanups.push(() => runId++);

  async function run(q) {
    const id = ++runId;
    setQuery({ q });
    let sources;
    try {
      sources = await getSources();
    } catch (err) {
      setHTML(body, errorState(err));
      return;
    }
    const langs = preferredLangs();
    sources = sources.filter((s) => s.id !== '0' && (langs.includes(s.lang) || !langs.length));
    if (!sources.length) {
      setHTML(
        body,
        emptyState({
          iconName: 'puzzle',
          title: 'No sources to search',
          text: 'Install extensions in your preferred languages first.',
          action: html`<a class="btn btn-primary" href="#/browse/extensions">${ic('puzzle')} Extensions</a>`,
        }),
      );
      return;
    }
    setHTML(
      body,
      html`<div style="display:flex;flex-direction:column">${sources.map((s) => html`
        <div class="global-row" data-source="${s.id}">
          <div class="global-row-head">
            <span class="row-icon" style="width:32px;height:32px"><img src="${s.iconUrl}" alt="" loading="lazy"></span>
            <a class="row-title" href="#/source/${s.id}?tab=search&q=${encodeURIComponent(q)}">${s.displayName}</a>
            <span class="status-slot muted text-sm"><span class="spinner"></span></span>
          </div>
          <div class="shelf"></div>
        </div>`)}</div>`,
    );
    await pool(sources, 4, async (s) => {
      if (id !== runId) return;
      const rowNode = body.querySelector(`[data-source="${CSS.escape(s.id)}"]`);
      if (!rowNode) return;
      const slot = rowNode.querySelector('.status-slot');
      const shelf = rowNode.querySelector('.shelf');
      try {
        const res = await browseSource(s.id, 'SEARCH', 1, q);
        if (id !== runId) return;
        if (!res.mangas.length) {
          slot.textContent = 'No results';
          shelf.remove();
          rowNode.style.order = '1';
          return;
        }
        slot.innerHTML = '';
        setHTML(
          shelf,
          html`${res.mangas.slice(0, 20).map((m) =>
            coverCard({
              href: `#/manga/${m.id}`,
              url: m.thumbnailUrl,
              title: m.title,
              badges: m.inLibrary ? html`<span class="badge">${ic('heart', 'icon-filled')}</span>` : '',
            }),
          )}`,
        );
      } catch (err) {
        if (id !== runId) return;
        slot.textContent = 'Failed';
        slot.title = err.message;
        shelf.remove();
      }
    });
  }

  $('#gs-form', tools).addEventListener('submit', (e) => {
    e.preventDefault();
    const q = input.value.trim();
    if (q) {
      input.blur();
      run(q);
    }
  });

  if (query.q) return run(query.q);
  setHTML(
    body,
    emptyState({ iconName: 'search', title: 'Search everywhere', text: 'Look up a title across all installed sources at once.' }),
  );
  input.focus();
}
