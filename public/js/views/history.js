import { getHistory } from '../api.js';
import {
  html, ic, setHTML, $, el, cover, skeletonRows, emptyState, errorState, watchScroll,
  onVisible, dayLabel, formatTime, toast,
} from '../ui.js';

export function render(main) {
  const cleanups = [];
  const seenManga = new Set();
  let cursor = null;
  let hasNext = true;
  let loading = false;
  let lastDay = null;
  let count = 0;
  let query = '';

  setHTML(
    main,
    html`<div class="page">
      <header class="page-header" id="hi-header">
        <div class="page-header-row"><h1 class="page-title">History</h1></div>
        <div class="page-header-tools">
          <label class="search">
            <span class="sr-only">Search history</span>
            ${ic('search')}
            <input class="input" type="search" id="hi-search" placeholder="Search history" autocomplete="off">
          </label>
        </div>
      </header>
      <section id="hi-list" class="list" aria-live="polite">${skeletonRows(8)}</section>
      <div class="sentinel" id="hi-sentinel" hidden><div class="spinner"></div></div>
    </div>`,
  );

  cleanups.push(watchScroll($('#hi-header', main)));
  const list = $('#hi-list', main);
  const sentinel = $('#hi-sentinel', main);

  $('#hi-search', main).addEventListener('input', (e) => {
    query = e.target.value.trim().toLowerCase();
    let visibleInGroup = 0;
    let heading = null;
    const finish = () => heading && (heading.hidden = visibleInGroup === 0);
    for (const node of list.children) {
      if (node.classList.contains('date-heading')) {
        finish();
        heading = node;
        visibleInGroup = 0;
      } else if (node.dataset.title != null) {
        const show = !query || node.dataset.title.includes(query);
        node.hidden = !show;
        if (show) visibleInGroup++;
      }
    }
    finish();
  });

  main.addEventListener('click', (e) => {
    if (e.target.closest('[data-action="retry"]')) reset();
  });

  function row(c) {
    const m = c.manga;
    const progress = !c.isRead && c.pageCount > 0 ? ` · Page ${c.lastPageRead + 1}/${c.pageCount}` : c.isRead ? ' · Finished' : '';
    return html`
      <div class="row has-link" data-title="${m.title.toLowerCase()}">
        <a class="row-link" href="#/manga/${m.id}">
          <span class="row-thumb">${cover(m.thumbnailUrl, m.title)}</span>
          <span class="row-body">
            <span class="row-title" style="display:block">${m.title}</span>
            <span class="row-sub" style="display:block">${c.name}${progress} · ${formatTime(c.lastReadAt)}</span>
          </span>
        </a>
        <a class="icon-btn" href="#/read/${c.id}" aria-label="Resume ${m.title}, ${c.name}">${ic('play', 'icon-sm')}</a>
      </div>`;
  }

  async function loadMore() {
    if (loading || !hasNext) return;
    loading = true;
    sentinel.hidden = false;
    try {
      const page = await getHistory(cursor);
      cursor = page.pageInfo.endCursor;
      hasNext = page.pageInfo.hasNextPage;
      if (count === 0) list.innerHTML = '';
      for (const c of page.nodes) {
        if (seenManga.has(c.mangaId)) continue;
        seenManga.add(c.mangaId);
        const day = dayLabel(c.lastReadAt);
        if (day !== lastDay) {
          lastDay = day;
          list.append(el(html`<h2 class="date-heading">${day}</h2>`));
        }
        const node = el(row(c));
        if (query && !node.dataset.title.includes(query)) node.hidden = true;
        list.append(node);
        count++;
      }
      if (count === 0 && !hasNext) {
        setHTML(
          list,
          emptyState({
            iconName: 'history',
            title: 'Nothing read yet',
            text: 'Chapters you open appear here so you can jump right back in.',
            action: html`<a class="btn btn-primary" href="#/library">${ic('library')} Go to library</a>`,
          }),
        );
      }
    } catch (err) {
      if (count === 0) setHTML(list, errorState(err));
      else toast(err.message, { error: true });
      hasNext = false;
    } finally {
      loading = false;
      sentinel.hidden = !hasNext;
    }
  }

  function reset() {
    cursor = null;
    hasNext = true;
    count = 0;
    lastDay = null;
    seenManga.clear();
    setHTML(list, skeletonRows(8));
    return loadMore();
  }

  cleanups.push(onVisible(sentinel, loadMore));
  const ready = loadMore();
  return { ready, cleanup: () => cleanups.forEach((f) => f()) };
}
