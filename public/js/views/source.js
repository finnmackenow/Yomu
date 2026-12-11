import { getSource, browseSource } from '../api.js';
import { back, setQuery } from '../router.js';
import {
  html, ic, setHTML, $, el, coverCard, skeletonGrid, emptyState, errorState, watchScroll,
  onVisible, store, toast,
} from '../ui.js';

export function render(main, { params, query }) {
  const sourceId = params.id;
  const cleanups = [];
  let tab = ['popular', 'latest', 'search'].includes(query.tab) ? query.tab : 'popular';
  let q = query.q || '';
  if (tab === 'search' && !q) tab = 'popular';
  let page = 1;
  let hasNext = true;
  let loading = false;
  let runId = 0;
  const seen = new Set();

  // Remember as recently used
  const recent = store.get('browse.recentSources', []).filter((id) => id !== sourceId);
  store.set('browse.recentSources', [sourceId, ...recent].slice(0, 8));

  setHTML(
    main,
    html`<div class="page">
      <header class="page-header" id="so-header">
        <div class="page-header-row">
          <button class="icon-btn" data-action="back" aria-label="Back" style="margin-left:-10px">${ic('back')}</button>
          <div class="grow">
            <h1 class="page-title" id="so-title" style="font-size:var(--fs-2xl)">&nbsp;</h1>
          </div>
          <a class="icon-btn" id="so-web" href="#" target="_blank" rel="noopener noreferrer" aria-label="Open website" hidden>${ic('external')}</a>
        </div>
        <div class="page-header-tools">
          <form class="search" role="search" id="so-form">
            <label class="sr-only" for="so-input">Search this source</label>
            ${ic('search')}
            <input class="input" id="so-input" type="search" placeholder="Search this source" value="${q}" autocomplete="off" enterkeyhint="search">
            <button class="icon-btn search-clear" type="button" data-action="clear" aria-label="Clear search" ${q ? '' : 'hidden'}>${ic('x', 'icon-sm')}</button>
          </form>
          <div class="segmented" role="tablist" id="so-tabs" aria-label="Listing"></div>
        </div>
      </header>
      <section id="so-grid" class="mt-2" aria-live="polite">${skeletonGrid(12)}</section>
      <div class="sentinel" id="so-sentinel" hidden><div class="spinner"></div></div>
    </div>`,
  );

  cleanups.push(watchScroll($('#so-header', main)));
  const grid = $('#so-grid', main);
  const sentinel = $('#so-sentinel', main);
  const input = $('#so-input', main);
  let supportsLatest = true;

  function drawTabs() {
    const tabs = [{ id: 'popular', label: 'Popular', icon: 'flame' }];
    if (supportsLatest) tabs.push({ id: 'latest', label: 'Latest', icon: 'sparkles' });
    if (tab === 'search') tabs.push({ id: 'search', label: 'Results', icon: 'search' });
    setHTML(
      $('#so-tabs', main),
      html`${tabs.map((t) => html`<button role="tab" data-tab="${t.id}" aria-selected="${String(t.id === tab)}">${t.label}</button>`)}`,
    );
  }

  function switchTo(nextTab, nextQ = '') {
    tab = nextTab;
    q = nextQ;
    setQuery({ tab: tab === 'popular' ? null : tab, q: tab === 'search' ? q : null });
    drawTabs();
    reset();
  }

  main.addEventListener('click', (e) => {
    const t = e.target.closest('[data-tab], [data-action]');
    if (!t) return;
    if (t.dataset.tab && t.dataset.tab !== tab) {
      if (t.dataset.tab !== 'search') {
        input.value = '';
        $('[data-action="clear"]', main).hidden = true;
      }
      switchTo(t.dataset.tab, t.dataset.tab === 'search' ? q : '');
    } else if (t.dataset.action === 'back') {
      back('#/browse');
    } else if (t.dataset.action === 'clear') {
      input.value = '';
      t.hidden = true;
      if (tab === 'search') switchTo('popular');
      input.focus();
    } else if (t.dataset.action === 'retry') {
      reset();
    }
  });

  input.addEventListener('input', () => {
    $('[data-action="clear"]', main).hidden = !input.value;
  });

  $('#so-form', main).addEventListener('submit', (e) => {
    e.preventDefault();
    const value = input.value.trim();
    if (!value) return;
    input.blur();
    switchTo('search', value);
  });

  async function loadMore() {
    if (loading || !hasNext) return;
    loading = true;
    const id = runId;
    sentinel.hidden = false;
    try {
      const type = tab === 'search' ? 'SEARCH' : tab === 'latest' ? 'LATEST' : 'POPULAR';
      const res = await browseSource(sourceId, type, page, tab === 'search' ? q : null);
      if (id !== runId) return;
      if (page === 1) grid.innerHTML = '<div class="cover-grid"></div>';
      const container = grid.firstElementChild;
      const fresh = res.mangas.filter((m) => !seen.has(m.id));
      for (const m of fresh) {
        seen.add(m.id);
        container.append(
          el(
            coverCard({
              href: `#/manga/${m.id}`,
              url: m.thumbnailUrl,
              title: m.title,
              badges: m.inLibrary ? html`<span class="badge" aria-label="In library">${ic('heart', 'icon-filled')}</span>` : '',
            }),
          ),
        );
      }
      hasNext = res.hasNextPage && fresh.length > 0;
      page++;
      if (seen.size === 0) {
        setHTML(
          grid,
          emptyState({
            iconName: 'search',
            title: tab === 'search' ? 'No results' : 'Nothing here',
            text: tab === 'search' ? `Nothing matched “${q}” on this source.` : 'This source returned no titles.',
          }),
        );
      }
    } catch (err) {
      if (id !== runId) return;
      hasNext = false;
      if (seen.size === 0) setHTML(grid, errorState(err));
      else toast(err.message, { error: true });
    } finally {
      if (id === runId) {
        loading = false;
        sentinel.hidden = !hasNext;
        // Keep filling the screen if the first page was short
        if (hasNext && sentinel.getBoundingClientRect().top < window.innerHeight + 800) loadMore();
      }
    }
  }

  function reset() {
    runId++;
    loading = false;
    page = 1;
    hasNext = true;
    seen.clear();
    setHTML(grid, skeletonGrid(12));
    window.scrollTo(0, 0);
    return loadMore();
  }

  getSource(sourceId)
    .then((s) => {
      $('#so-title', main).textContent = s.displayName;
      document.title = `${s.displayName} · Yomu`;
      supportsLatest = s.supportsLatest;
      if (!supportsLatest && tab === 'latest') switchTo('popular');
      drawTabs();
      if (s.homeUrl) {
        const a = $('#so-web', main);
        a.href = s.homeUrl;
        a.hidden = false;
      }
    })
    .catch(() => {});

  drawTabs();
  cleanups.push(onVisible(sentinel, loadMore));
  cleanups.push(() => {
    runId++;
    document.title = 'Yomu';
  });
  const ready = loadMore();
  return { ready, cleanup: () => cleanups.forEach((f) => f()) };
}
