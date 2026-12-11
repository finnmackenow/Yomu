import { getUpdates, getUpdateInfo, startLibraryUpdate, updateChapters } from '../api.js';
import {
  html, ic, setHTML, $, el, cover, skeletonRows, emptyState, errorState, watchScroll,
  onVisible, relativeTime, dayLabel, toMs, toast,
} from '../ui.js';

export function render(main) {
  const cleanups = [];
  let cursor = null;
  let hasNext = true;
  let loading = false;
  let lastDay = null;
  let pollTimer = null;
  let count = 0;

  setHTML(
    main,
    html`<div class="page">
      <header class="page-header" id="up-header">
        <div class="page-header-row">
          <div class="grow">
            <h1 class="page-title">Updates</h1>
            <p class="page-subtitle" id="up-sub">&nbsp;</p>
          </div>
          <button class="btn btn-tonal btn-sm" data-action="check" id="up-check">${ic('refresh')} Check now</button>
        </div>
        <div id="up-progress" hidden class="mt-2">
          <div class="progress"><span style="width:0%"></span></div>
        </div>
      </header>
      <section id="up-list" class="list" aria-live="polite">${skeletonRows(8)}</section>
      <div class="sentinel" id="up-sentinel" hidden><div class="spinner"></div></div>
    </div>`,
  );

  cleanups.push(watchScroll($('#up-header', main)));
  const list = $('#up-list', main);
  const sentinel = $('#up-sentinel', main);

  main.addEventListener('click', onClick);
  cleanups.push(() => main.removeEventListener('click', onClick));

  async function onClick(e) {
    const t = e.target.closest('[data-action]');
    if (!t) return;
    if (t.dataset.action === 'check') {
      t.disabled = true;
      try {
        await startLibraryUpdate();
        toast('Checking your library for new chapters');
        poll();
      } catch (err) {
        toast(err.message, { error: true });
        t.disabled = false;
      }
    } else if (t.dataset.action === 'toggle-read') {
      const id = Number(t.dataset.id);
      const row = t.closest('.row');
      const nowRead = !row.classList.contains('is-muted');
      row.classList.toggle('is-muted', nowRead);
      t.setAttribute('aria-pressed', String(nowRead));
      t.setAttribute('aria-label', nowRead ? 'Mark as unread' : 'Mark as read');
      try {
        await updateChapters([id], { isRead: nowRead });
      } catch (err) {
        row.classList.toggle('is-muted', !nowRead);
        toast(err.message, { error: true });
      }
    } else if (t.dataset.action === 'retry') {
      reset();
    }
  }

  async function poll() {
    clearTimeout(pollTimer);
    try {
      const info = await getUpdateInfo();
      const { jobs } = info;
      const bar = $('#up-progress', main);
      const btn = $('#up-check', main);
      if (jobs.isRunning) {
        bar.hidden = false;
        const pct = jobs.totalJobs ? Math.round((jobs.finishedJobs / jobs.totalJobs) * 100) : 5;
        bar.querySelector('span').style.width = pct + '%';
        $('#up-sub', main).textContent = `Checking ${jobs.finishedJobs} of ${jobs.totalJobs} titles…`;
        btn.disabled = true;
        pollTimer = setTimeout(poll, 1500);
      } else {
        const wasRunning = !bar.hidden;
        bar.hidden = true;
        btn.disabled = false;
        $('#up-sub', main).textContent = info.last && Number(info.last) > 0 ? `Last checked ${relativeTime(info.last)}` : 'Never checked';
        if (wasRunning) reset();
      }
    } catch {
      /* ignore polling errors */
    }
  }

  function row(c) {
    const m = c.manga;
    const date = c.uploadDate && Number(c.uploadDate) > 0 ? relativeTime(c.uploadDate) : '';
    return html`
      <div class="row has-link${c.isRead ? ' is-muted' : ''}">
        <a class="row-link" href="#/read/${c.id}">
          <span class="row-thumb">${cover(m.thumbnailUrl, m.title)}</span>
          <span class="row-body">
            <span class="row-title" style="display:block">${m.title}</span>
            <span class="row-sub" style="display:block">${c.name}${date ? ' · ' + date : ''}</span>
          </span>
        </a>
        <button class="icon-btn" data-action="toggle-read" data-id="${c.id}"
          aria-pressed="${String(c.isRead)}" aria-label="${c.isRead ? 'Mark as unread' : 'Mark as read'}">${ic('checkCheck', 'icon-sm')}</button>
      </div>`;
  }

  async function loadMore() {
    if (loading || !hasNext) return;
    loading = true;
    sentinel.hidden = false;
    try {
      let added = 0;
      // Skip chapters that were already there when a title was added to the library.
      while (hasNext && added < 20) {
        const page = await getUpdates(cursor);
        cursor = page.pageInfo.endCursor;
        hasNext = page.pageInfo.hasNextPage;
        const fresh = page.nodes.filter((c) => toMs(c.fetchedAt) > toMs(c.manga.inLibraryAt) + 60e3);
        if (count === 0 && added === 0) list.innerHTML = '';
        for (const c of fresh) {
          const day = dayLabel(c.fetchedAt);
          if (day !== lastDay) {
            lastDay = day;
            list.append(el(html`<h2 class="date-heading">${day}</h2>`));
          }
          list.append(el(row(c)));
          added++;
        }
      }
      count += added;
      if (count === 0) {
        setHTML(
          list,
          emptyState({
            iconName: 'bell',
            title: 'No new chapters yet',
            text: 'New chapters for titles in your library show up here. Tap “Check now” or wait for the automatic check.',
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
    setHTML(list, skeletonRows(8));
    return loadMore();
  }

  cleanups.push(onVisible(sentinel, loadMore));
  cleanups.push(() => clearTimeout(pollTimer));
  poll();
  const ready = loadMore();
  return { ready, cleanup: () => cleanups.forEach((f) => f()) };
}
