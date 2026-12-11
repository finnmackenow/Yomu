import { getLibrary, getRecentlyRead } from '../api.js';
import {
  html, ic, setHTML, $, cover, coverCard, skeletonGrid, emptyState, errorState,
  watchScroll, openSheet, store, toMs,
} from '../ui.js';

const SORTS = {
  title: { label: 'Title', fn: (a, b) => a.title.localeCompare(b.title) },
  unread: { label: 'Unread chapters', fn: (a, b) => b.unreadCount - a.unreadCount || a.title.localeCompare(b.title) },
  lastRead: { label: 'Last read', fn: (a, b) => toMs(b.lastReadChapter?.lastReadAt) - toMs(a.lastReadChapter?.lastReadAt) },
  latest: { label: 'Latest chapter', fn: (a, b) => toMs(b.latestUploadedChapter?.uploadDate) - toMs(a.latestUploadedChapter?.uploadDate) },
  added: { label: 'Date added', fn: (a, b) => toMs(b.inLibraryAt) - toMs(a.inLibraryAt) },
};

export function render(main) {
  const state = {
    data: null,
    continueItems: [],
    query: '',
    filter: store.get('library.filter', 'all'),
    sort: store.get('library.sort', 'title'),
  };
  const cleanups = [];

  setHTML(
    main,
    html`<div class="page">
      <header class="page-header" id="lib-header">
        <div class="page-header-row">
          <h1 class="page-title">Library</h1>
          <div class="page-header-actions">
            <button class="icon-btn" data-action="sort" aria-label="Sort library">${ic('sort')}</button>
          </div>
        </div>
        <div class="page-header-tools">
          <label class="search">
            <span class="sr-only">Search your library</span>
            ${ic('search')}
            <input class="input" type="search" id="lib-search" placeholder="Search your library" autocomplete="off" enterkeyhint="search">
            <button class="icon-btn search-clear" data-action="clear" aria-label="Clear search" hidden>${ic('x', 'icon-sm')}</button>
          </label>
          <div class="chips" role="toolbar" aria-label="Filter" id="lib-chips"></div>
        </div>
      </header>
      <section class="section" id="lib-continue" hidden></section>
      <section class="section" id="lib-content" aria-live="polite">${skeletonGrid(12)}</section>
    </div>`,
  );

  cleanups.push(watchScroll($('#lib-header', main)));
  const input = $('#lib-search', main);
  const clearBtn = $('[data-action="clear"]', main);

  input.addEventListener('input', () => {
    state.query = input.value.trim().toLowerCase();
    clearBtn.hidden = !input.value;
    renderGrid();
  });

  main.addEventListener('click', onClick);
  cleanups.push(() => main.removeEventListener('click', onClick));

  function onClick(e) {
    const t = e.target.closest('[data-action], [data-filter]');
    if (!t) return;
    if (t.dataset.filter) {
      state.filter = t.dataset.filter;
      store.set('library.filter', state.filter);
      renderChips();
      renderGrid();
    } else if (t.dataset.action === 'clear') {
      input.value = '';
      state.query = '';
      clearBtn.hidden = true;
      input.focus();
      renderGrid();
    } else if (t.dataset.action === 'sort') {
      openSheet({
        title: 'Sort by',
        actions: Object.entries(SORTS).map(([key, s]) => ({
          label: s.label + (state.sort === key ? ' (current)' : ''),
          icon: state.sort === key ? 'check' : 'sort',
          onClick: () => {
            state.sort = key;
            store.set('library.sort', key);
            renderGrid();
          },
        })),
      });
    } else if (t.dataset.action === 'retry') {
      load();
    }
  }

  function filtered() {
    let list = state.data.mangas;
    if (state.filter === 'unread') list = list.filter((m) => m.unreadCount > 0);
    else if (state.filter === 'started') list = list.filter((m) => m.lastReadChapter);
    else if (state.filter.startsWith('cat:')) {
      const id = Number(state.filter.slice(4));
      list = list.filter((m) => m.categories.nodes.some((c) => c.id === id));
    }
    if (state.query) {
      list = list.filter(
        (m) => m.title.toLowerCase().includes(state.query) || m.source?.displayName?.toLowerCase().includes(state.query),
      );
    }
    return [...list].sort(SORTS[state.sort]?.fn || SORTS.title.fn);
  }

  function renderChips() {
    const { mangas, categories } = state.data;
    const unread = mangas.filter((m) => m.unreadCount > 0).length;
    const started = mangas.filter((m) => m.lastReadChapter).length;
    const chips = [
      { id: 'all', label: 'All', count: mangas.length },
      { id: 'unread', label: 'Unread', count: unread },
      { id: 'started', label: 'Started', count: started },
      ...categories.map((c) => ({
        id: 'cat:' + c.id,
        label: c.name,
        count: mangas.filter((m) => m.categories.nodes.some((x) => x.id === c.id)).length,
      })),
    ];
    if (!chips.some((c) => c.id === state.filter)) state.filter = 'all';
    setHTML(
      $('#lib-chips', main),
      html`${chips.map(
        (c) => html`<button class="chip" data-filter="${c.id}" aria-pressed="${String(state.filter === c.id)}">
          ${c.label}<span class="chip-count">${c.count}</span></button>`,
      )}`,
    );
  }

  function renderGrid() {
    const target = $('#lib-content', main);
    if (!state.data.mangas.length) {
      setHTML(
        target,
        emptyState({
          iconName: 'library',
          title: 'Your library is empty',
          text: 'Find something to read in Browse and tap the heart to keep it here.',
          action: html`<a class="btn btn-primary" href="#/browse">${ic('compass')} Browse sources</a>`,
        }),
      );
      return;
    }
    const list = filtered();
    if (!list.length) {
      setHTML(target, emptyState({ iconName: 'search', title: 'No matches', text: 'Try a different search or filter.' }));
      return;
    }
    setHTML(
      target,
      html`<div class="section-head"><h2 class="section-title">${state.filter === 'all' && !state.query ? 'All titles' : 'Results'}</h2>
        <span class="section-meta">${list.length} ${list.length === 1 ? 'title' : 'titles'}</span></div>
      <div class="cover-grid">${list.map((m) =>
        coverCard({
          href: `#/manga/${m.id}`,
          url: m.thumbnailUrl,
          title: m.title,
          sub: m.source?.displayName,
          badges: m.unreadCount
            ? html`<span class="badge badge-accent" aria-label="${m.unreadCount} unread">${m.unreadCount}</span>`
            : '',
        }),
      )}</div>`,
    );
  }

  function renderContinue() {
    const section = $('#lib-continue', main);
    const items = state.continueItems;
    if (!items.length) {
      section.hidden = true;
      return;
    }
    section.hidden = false;
    setHTML(
      section,
      html`<div class="section-head"><h2 class="section-title">Continue reading</h2>
        <a class="link-btn" href="#/history">History ${ic('chevronRight', 'icon-xs')}</a></div>
      <div class="continue">${items.map((it) => {
        const pct = it.pageCount > 0 ? Math.min(100, Math.round(((it.lastPageRead + 1) / it.pageCount) * 100)) : 0;
        return html`
          <a class="continue-card" href="#/read/${it.chapterId}" aria-label="Continue ${it.title}, ${it.chapterName}">
            ${it.thumb ? html`<div class="continue-bg" style="background-image:url('${it.thumb}')" aria-hidden="true"></div>` : ''}
            <div class="continue-cover">${cover(it.thumb, it.title)}</div>
            <div class="continue-body">
              <span class="eyebrow">${it.fresh ? 'Up next' : 'In progress'}</span>
              <span class="continue-title">${it.title}</span>
              <span class="continue-meta">${it.chapterName}${it.pageCount > 0 && !it.fresh ? ` · Page ${it.lastPageRead + 1} of ${it.pageCount}` : ''}</span>
              <div class="progress" aria-hidden="true"><span style="width:${it.fresh ? 0 : pct}%"></span></div>
            </div>
            <span class="continue-play" aria-hidden="true">${ic('play')}</span>
          </a>`;
      })}</div>`,
    );
  }

  function buildContinue(chapters) {
    const seen = new Set();
    const out = [];
    for (const c of chapters) {
      if (seen.has(c.mangaId)) continue;
      seen.add(c.mangaId);
      const m = c.manga;
      if (!c.isRead) {
        out.push({ chapterId: c.id, chapterName: c.name, title: m.title, thumb: m.thumbnailUrl,
          lastPageRead: c.lastPageRead, pageCount: c.pageCount, fresh: false });
      } else if (m.firstUnreadChapter) {
        const n = m.firstUnreadChapter;
        out.push({ chapterId: n.id, chapterName: n.name, title: m.title, thumb: m.thumbnailUrl,
          lastPageRead: n.lastPageRead, pageCount: n.pageCount, fresh: !n.lastPageRead });
      }
      if (out.length >= 8) break;
    }
    return out;
  }

  async function load() {
    try {
      const [data, recent] = await Promise.all([getLibrary(), getRecentlyRead(40).catch(() => [])]);
      state.data = data;
      state.continueItems = buildContinue(recent);
      renderChips();
      renderContinue();
      renderGrid();
    } catch (err) {
      setHTML($('#lib-content', main), errorState(err));
    }
  }

  const ready = load();
  return { ready, cleanup: () => cleanups.forEach((f) => f()) };
}
