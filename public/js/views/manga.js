import { getManga, refreshManga, setInLibrary, updateChapters, sortChaptersAsc } from '../api.js';
import { back } from '../router.js';
import {
  html, ic, setHTML, $, el, cover, errorState, loadingBlock, watchScroll, onVisible,
  formatDate, statusLabel, toast, openSheet, store, toMs,
} from '../ui.js';

const STALE_MS = 30 * 60e3;
const BATCH = 80;

export function render(main, { params }) {
  const id = Number(params.id);
  const cleanups = [];
  let manga = null;
  let chapters = []; // oldest → newest
  let sortDesc = store.get('manga.sortDesc', true);
  let filter = store.get('manga.filter', 'all');
  let shown = 0;
  let refreshing = false;
  let disconnectList = null;

  setHTML(main, html`<div class="page">${loadingBlock('Loading title')}</div>`);

  main.addEventListener('click', onClick);

  async function load() {
    try {
      manga = await getManga(id);
      chapters = sortChaptersAsc(manga.chapters.nodes);
      draw();
      const stale = !manga.chaptersLastFetchedAt || Date.now() - toMs(manga.chaptersLastFetchedAt) > STALE_MS;
      if (!manga.initialized || !chapters.length || stale) refresh({ quiet: chapters.length > 0 });
    } catch (err) {
      setHTML(main, html`<div class="page">${errorState(err)}</div>`);
    }
  }

  async function refresh({ quiet = false } = {}) {
    if (refreshing) return;
    refreshing = true;
    const btn = $('[data-action="refresh"]', main);
    if (btn) setHTML(btn, '<span class="spinner"></span>');
    if (!chapters.length) setHTML($('#ch-list', main), loadingBlock('Fetching chapters'));
    try {
      const res = await refreshManga(id, { fetchManga: !manga.initialized || !quiet, fetchChapters: true });
      manga = { ...manga, ...res.manga };
      chapters = sortChaptersAsc(res.chapters);
      draw();
      if (!quiet) toast('Up to date');
    } catch (err) {
      if (!chapters.length) {
        setHTML($('#ch-list', main), errorState(err, 'refresh'));
      } else {
        toast(err.message, { error: true });
      }
    } finally {
      refreshing = false;
      const b = $('[data-action="refresh"]', main);
      if (b) setHTML(b, ic('refresh'));
    }
  }

  function nextChapter() {
    // Same rule as "Continue reading" in the library: the chapter you were last in
    // if unfinished, otherwise the oldest unread chapter.
    const lastOpened = chapters.reduce((a, c) => (toMs(c.lastReadAt) > toMs(a?.lastReadAt) ? c : a), null);
    const next = lastOpened && !lastOpened.isRead && toMs(lastOpened.lastReadAt) ? lastOpened : chapters.find((c) => !c.isRead);
    const started = chapters.some((c) => c.isRead || c.lastPageRead > 0);
    if (next) return { chapter: next, label: started ? 'Continue' : 'Start reading' };
    if (chapters.length) return { chapter: chapters[0], label: 'Read again' };
    return null;
  }

  function draw(keepShown = false) {
    document.title = `${manga.title} · Yomu`;
    const next = nextChapter();
    const authors = [...new Set([manga.author, manga.artist].filter(Boolean))].join(' · ');
    const unread = chapters.filter((c) => !c.isRead).length;

    setHTML(
      main,
      html`<div class="page" style="animation:none">
        <div class="detail-topbar" id="md-top">
          <button class="icon-btn on-media" data-action="back" aria-label="Back">${ic('back')}</button>
          <span class="detail-topbar-title">${manga.title}</span>
          <button class="icon-btn on-media" data-action="refresh" aria-label="Refresh chapters">${ic('refresh')}</button>
          ${manga.realUrl ? html`<a class="icon-btn on-media" href="${manga.realUrl}" target="_blank" rel="noopener noreferrer" aria-label="Open on website">${ic('external')}</a>` : ''}
        </div>

        <section class="detail-hero">
          ${manga.thumbnailUrl ? html`<div class="detail-backdrop" style="background-image:url('${manga.thumbnailUrl}')" aria-hidden="true"></div>` : ''}
          <div class="detail-main">
            <div class="detail-cover">${cover(manga.thumbnailUrl, manga.title, { eager: true })}</div>
            <div class="detail-info">
              <span class="eyebrow">${manga.source?.displayName || 'Unknown source'}</span>
              <h1 class="detail-title">${manga.title}</h1>
              ${authors ? html`<p class="detail-byline">${authors}</p>` : ''}
              <div class="detail-meta">
                ${manga.status && manga.status !== 'UNKNOWN' ? html`<span class="status" data-status="${manga.status}">${statusLabel(manga.status)}</span>` : ''}
                ${chapters.length ? html`${manga.status && manga.status !== 'UNKNOWN' ? html`<span class="dot"></span>` : ''}<span>${chapters.length} chapters</span>` : ''}
              </div>
            </div>
          </div>
          <div class="detail-actions">
            ${next
              ? html`<a class="btn btn-primary" href="#/read/${next.chapter.id}">${ic('play')}
                  <span>${next.label}${next.label !== 'Read again' ? html` · <span style="font-weight:500">${shortName(next.chapter)}</span>` : ''}</span></a>`
              : html`<button class="btn btn-primary" disabled>${ic('play')} No chapters</button>`}
            <button class="btn ${manga.inLibrary ? 'btn-tonal' : 'btn-secondary'}" data-action="library" aria-pressed="${String(manga.inLibrary)}">
              ${ic('heart', manga.inLibrary ? 'icon-filled' : '')}
              <span>${manga.inLibrary ? 'In library' : 'Add to library'}</span>
            </button>
          </div>
        </section>

        ${manga.description || manga.genre?.length
          ? html`<section class="section stack" style="margin-top:var(--s2)">
              ${manga.description ? html`<div class="description is-clamped" id="md-desc">${manga.description}</div>
                <button class="link-btn" data-action="desc" aria-expanded="false" aria-controls="md-desc" style="align-self:flex-start">More ${ic('chevronDown', 'icon-xs')}</button>` : ''}
              ${manga.genre?.length ? html`<div class="tags">${manga.genre.map((g) => html`<span class="tag">${g}</span>`)}</div>` : ''}
            </section>`
          : ''}

        <section class="section" aria-labelledby="ch-heading">
          <div class="chapter-toolbar">
            <h2 class="section-title" id="ch-heading">Chapters${unread ? html` <span class="muted text-sm" style="font-family:var(--font-ui);font-weight:500">· ${unread} unread</span>` : ''}</h2>
            <div class="cluster" style="gap:0">
              <button class="icon-btn" data-action="filter" aria-label="Filter chapters" aria-pressed="${String(filter !== 'all')}">${ic('filter', 'icon-sm')}</button>
              <button class="icon-btn" data-action="sort" aria-label="${sortDesc ? 'Sorted newest first' : 'Sorted oldest first'}">${ic('sort', 'icon-sm')}</button>
            </div>
          </div>
          <div id="ch-list" class="list"></div>
          <div class="sentinel" id="ch-sentinel" hidden></div>
        </section>
      </div>`,
    );

    // Clamp toggle only if text actually overflows
    const desc = $('#md-desc', main);
    if (desc && desc.scrollHeight <= desc.clientHeight + 4) {
      desc.classList.remove('is-clamped');
      $('[data-action="desc"]', main)?.remove();
    }

    cleanups.forEach((f) => f());
    cleanups.length = 0;
    cleanups.push(watchScroll($('#md-top', main), 120));
    drawChapters(keepShown);
  }

  function visibleChapters() {
    let list = chapters;
    if (filter === 'unread') list = list.filter((c) => !c.isRead);
    else if (filter === 'bookmarked') list = list.filter((c) => c.isBookmarked);
    return sortDesc ? [...list].reverse() : list;
  }

  function chapterRow(c, nextId) {
    const date = Number(c.uploadDate) > 0 ? formatDate(c.uploadDate) : '';
    const progress = !c.isRead && c.lastPageRead > 0 ? (c.pageCount > 0 ? `Page ${c.lastPageRead + 1} of ${c.pageCount}` : `Page ${c.lastPageRead + 1}`) : '';
    const meta = [date, c.scanlator].filter(Boolean);
    return html`
      <div class="chapter${c.isRead ? ' is-read' : ''}${c.id === nextId ? ' is-next' : ''}" data-id="${c.id}">
        <a class="chapter-link" href="#/read/${c.id}">
          <span class="chapter-name">${c.isBookmarked ? html`<span class="bookmark-mark">${ic('bookmark', 'icon-xs icon-filled')}</span> ` : ''}${c.name}</span>
          <span class="chapter-meta">
            ${meta.map((m, i) => html`${i ? html`<span class="dot"></span>` : ''}<span>${m}</span>`)}
            ${progress ? html`${meta.length ? html`<span class="dot"></span>` : ''}<span class="chapter-progress">${progress}</span>` : ''}
          </span>
        </a>
        <button class="icon-btn" data-action="chapter-menu" data-id="${c.id}" aria-label="Options for ${c.name}">${ic('more', 'icon-sm')}</button>
      </div>`;
  }

  function drawChapters(keepShown = false) {
    const list = $('#ch-list', main);
    const sentinel = $('#ch-sentinel', main);
    if (!list) return;
    disconnectList?.();
    list.innerHTML = '';
    const initial = keepShown ? Math.max(BATCH, shown) : BATCH;
    shown = 0;
    const items = visibleChapters();
    if (!chapters.length) {
      setHTML(list, refreshing ? loadingBlock('Fetching chapters') : html`<p class="muted text-sm">No chapters found.</p>`);
      return;
    }
    if (!items.length) {
      setHTML(list, html`<p class="muted text-sm" style="padding:var(--s4) 0">No chapters match this filter.</p>`);
      return;
    }
    const nextId = nextChapter()?.chapter.id;
    const more = (n = BATCH) => {
      const slice = items.slice(shown, shown + n);
      const frag = document.createDocumentFragment();
      for (const c of slice) frag.append(el(chapterRow(c, nextId)));
      list.append(frag);
      shown += slice.length;
      sentinel.hidden = shown >= items.length;
    };
    more(initial);
    disconnectList = onVisible(sentinel, () => shown < items.length && more(), '1200px 0px');
  }

  async function markChapters(ids, patch, message) {
    const set = new Set(ids);
    const before = chapters.map((c) => ({ ...c }));
    chapters = chapters.map((c) => (set.has(c.id) ? { ...c, ...patch, ...(patch.isRead === false ? { lastPageRead: 0 } : {}) } : c));
    draw(true);
    try {
      await updateChapters(ids, patch.isRead === false ? { ...patch, lastPageRead: 0 } : patch);
      if (message) toast(message);
    } catch (err) {
      chapters = before;
      draw(true);
      toast(err.message, { error: true });
    }
  }

  async function onClick(e) {
    const t = e.target.closest('[data-action]');
    if (!t) return;
    const action = t.dataset.action;

    if (action === 'back') back('#/library');
    else if (action === 'refresh') refresh();
    else if (action === 'desc') {
      const desc = $('#md-desc', main);
      const open = desc.classList.toggle('is-clamped') === false;
      t.setAttribute('aria-expanded', String(open));
      setHTML(t, html`${open ? 'Less' : 'More'} ${ic('chevronDown', 'icon-xs')}`);
      t.querySelector('.icon').style.transform = open ? 'rotate(180deg)' : '';
    } else if (action === 'library') {
      const next = !manga.inLibrary;
      t.disabled = true;
      try {
        await setInLibrary(id, next);
        manga.inLibrary = next;
        draw(true);
        toast(next ? 'Added to library' : 'Removed from library');
      } catch (err) {
        toast(err.message, { error: true });
        t.disabled = false;
      }
    } else if (action === 'sort') {
      sortDesc = !sortDesc;
      store.set('manga.sortDesc', sortDesc);
      t.setAttribute('aria-label', sortDesc ? 'Sorted newest first' : 'Sorted oldest first');
      drawChapters();
      toast(sortDesc ? 'Newest first' : 'Oldest first', { timeout: 1400 });
    } else if (action === 'filter') {
      const opts = [
        ['all', 'All chapters', 'list'],
        ['unread', 'Unread only', 'eye'],
        ['bookmarked', 'Bookmarked only', 'bookmark'],
      ];
      openSheet({
        title: 'Show',
        actions: [
          ...opts.map(([key, label, iconName]) => ({
            label: label + (filter === key ? ' (current)' : ''),
            icon: filter === key ? 'check' : iconName,
            onClick: () => {
              filter = key;
              store.set('manga.filter', key);
              draw();
            },
          })),
          {
            label: 'Mark all as read',
            icon: 'checkCheck',
            onClick: () => markChapters(chapters.filter((c) => !c.isRead).map((c) => c.id), { isRead: true }, 'All chapters marked as read'),
          },
        ],
      });
    } else if (action === 'chapter-menu') {
      const cid = Number(t.dataset.id);
      const idx = chapters.findIndex((c) => c.id === cid);
      const c = chapters[idx];
      const older = chapters.slice(0, idx).filter((x) => !x.isRead).map((x) => x.id);
      openSheet({
        title: c.name,
        actions: [
          c.isRead
            ? { label: 'Mark as unread', icon: 'eyeOff', onClick: () => markChapters([cid], { isRead: false }) }
            : { label: 'Mark as read', icon: 'check', onClick: () => markChapters([cid], { isRead: true }) },
          ...(older.length
            ? [{ label: `Mark ${older.length} previous as read`, icon: 'checkCheck', onClick: () => markChapters(older, { isRead: true }, `${older.length} chapters marked as read`) }]
            : []),
          c.isBookmarked
            ? { label: 'Remove bookmark', icon: 'bookmark', onClick: () => markChapters([cid], { isBookmarked: false }) }
            : { label: 'Bookmark', icon: 'bookmark', onClick: () => markChapters([cid], { isBookmarked: true }) },
          ...(c.realUrl ? [{ label: 'Open on website', icon: 'external', onClick: () => window.open(c.realUrl, '_blank', 'noopener') }] : []),
        ],
      });
    } else if (action === 'retry') {
      load();
    }
  }

  const ready = load();
  return {
    ready,
    cleanup: () => {
      cleanups.forEach((f) => f());
      disconnectList?.();
      document.title = 'Yomu';
    },
  };
}

function shortName(c) {
  const n = c.chapterNumber;
  if (n >= 0 && /^(chapter|ch\.?)\s*[\d.]+$/i.test(c.name.trim())) return `Ch. ${n}`;
  return c.name.length > 28 ? c.name.slice(0, 26) + '…' : c.name;
}

