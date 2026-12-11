import { getChapterForReader, getPages, updateChapters, sortChaptersAsc } from '../api.js';
import { navigate, replacePath, back } from '../router.js';
import { html, ic, setHTML, $, el, errorState, loadingBlock, openSheet, isSheetOpen, store, toast, debounce } from '../ui.js';

const PRELOAD_MARGIN = '200% 0px 300% 0px';

export function render(main, { params }) {
  const startId = Number(params.id);
  const settings = {
    width: store.get('reader.width', 820),
    gap: store.get('reader.gap', false),
  };

  let manga = null;
  let chapterList = []; // oldest → newest
  const blocks = []; // loaded chapters in display order: { chapter, pages, node, readMarked }
  let current = { chapterId: startId, index: 0 };
  let loadingNext = false;
  let destroyed = false;
  let sliderDragging = false;
  let lastScrollY = 0;
  let chromeAnchorY = 0;
  const pendingSave = new Map(); // chapterId -> page index

  setHTML(
    main,
    html`
      <div class="reader" id="reader" aria-label="Reader">
        <div class="reader-strip" id="strip">${loadingBlock('Loading chapter')}</div>
      </div>
      <header class="reader-bar reader-top">
        <button class="icon-btn" data-action="exit" aria-label="Back to title">${ic('back')}</button>
        <div class="reader-heading">
          <div class="reader-heading-title" id="rd-title">&nbsp;</div>
          <div class="reader-heading-sub" id="rd-chapter">&nbsp;</div>
        </div>
        <button class="icon-btn" data-action="chapters" aria-label="Chapter list">${ic('list')}</button>
        <button class="icon-btn" data-action="settings" aria-label="Reader settings">${ic('type')}</button>
      </header>
      <footer class="reader-bar reader-bottom">
        <div class="reader-controls">
          <button class="icon-btn" data-action="prev" aria-label="Previous chapter">${ic('chevronsLeft')}</button>
          <label class="sr-only" for="rd-slider">Page</label>
          <input class="reader-slider" id="rd-slider" type="range" min="1" max="1" value="1" step="1">
          <span class="reader-pagecount" id="rd-count" aria-live="off">– / –</span>
          <button class="icon-btn" data-action="next" aria-label="Next chapter">${ic('chevronsRight')}</button>
        </div>
      </footer>
      <div class="reader-progress-pill" id="rd-pill" aria-hidden="true"></div>`,
  );

  const reader = $('#reader', main);
  const strip = $('#strip', main);
  const slider = $('#rd-slider', main);
  applySettings();

  /* ---------------- image loading ---------------- */

  const imgObserver = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const page = e.target;
        imgObserver.unobserve(page);
        loadImage(page);
      }
    },
    { rootMargin: PRELOAD_MARGIN },
  );

  function loadImage(page, bust = 0) {
    const src = page.dataset.src + (bust ? (page.dataset.src.includes('?') ? '&' : '?') + 'retry=' + bust : '');
    let img = page.querySelector('img');
    if (!img) {
      img = new Image();
      img.alt = `Page ${Number(page.dataset.index) + 1}`;
      img.decoding = 'async';
      img.draggable = false;
    }
    img.onload = () => {
      // Manual scroll anchoring: keep the view still if a page above us grows.
      const before = page.getBoundingClientRect();
      const wasAbove = before.bottom <= 0;
      const oldHeight = before.height;
      page.classList.add('is-loaded');
      page.querySelector('.reader-page-num')?.remove();
      page.querySelector('.reader-page-error')?.remove();
      if (!img.isConnected) page.append(img);
      if (wasAbove) {
        const delta = page.getBoundingClientRect().height - oldHeight;
        if (delta) window.scrollBy(0, delta);
      }
    };
    img.onerror = () => {
      img.remove();
      page.querySelector('.reader-page-error')?.remove();
      page.append(
        el(html`<div class="reader-page-error">${ic('alert')}<span>Page ${Number(page.dataset.index) + 1} failed to load</span>
          <button class="btn btn-secondary btn-sm" data-action="retry-page">${ic('refresh')} Retry</button></div>`),
      );
    };
    img.src = src;
    // Append once loaded to avoid broken-image flashes; keep reference meanwhile.
    page._img = img;
  }

  /* ---------------- chapters ---------------- */

  const indexOf = (id) => chapterList.findIndex((c) => c.id === id);
  const neighbour = (id, dir) => chapterList[indexOf(id) + dir] || null;

  async function loadChapter(chapter, { position = 'append', resume = false } = {}) {
    const section = el(html`<section class="reader-chapter" data-chapter="${chapter.id}" aria-label="${chapter.name}"></section>`);
    setHTML(section, loadingBlock('Loading ' + chapter.name));
    if (position === 'append') strip.append(section);

    let data;
    try {
      data = await getPages(chapter.id);
    } catch (err) {
      setHTML(section, errorState(err, 'retry-chapter'));
      section.dataset.failed = '1';
      return null;
    }
    if (destroyed) return null;

    const block = { chapter: { ...chapter, ...data.chapter }, pages: data.pages, node: section, readMarked: data.chapter.isRead };
    blocks.push(block);
    blocks.sort((a, b) => indexOf(a.chapter.id) - indexOf(b.chapter.id));

    setHTML(
      section,
      html`${data.pages.map(
        (src, i) => html`<div class="reader-page" data-chapter="${chapter.id}" data-index="${i}" data-src="${src}">
          <span class="reader-page-num" aria-hidden="true">${i + 1}</span></div>`,
      )}`,
    );
    section.append(divider(block));
    for (const p of section.querySelectorAll('.reader-page')) imgObserver.observe(p);

    if (resume && !data.chapter.isRead && data.chapter.lastPageRead > 0) {
      const target = section.querySelector(`.reader-page[data-index="${data.chapter.lastPageRead}"]`);
      if (target) {
        // Load the target page first so the jump lands precisely.
        requestAnimationFrame(() => {
          target.scrollIntoView({ block: 'start' });
          chromeAnchorY = window.scrollY; // keep controls visible after the jump
        });
      }
    }
    return block;
  }

  function divider(block) {
    const next = neighbour(block.chapter.id, 1);
    return el(html`
      <div class="chapter-divider" data-divider="${block.chapter.id}">
        <span class="eyebrow">Finished</span>
        <h3>${block.chapter.name}</h3>
        ${next
          ? html`<p>Up next: ${next.name}</p><div class="spinner" style="margin-top:var(--s3)" aria-hidden="true"></div>`
          : html`<p>You're all caught up.</p>
            <button class="btn btn-secondary" data-action="exit">${ic('back')} Back to title</button>`}
      </div>`);
  }

  async function loadNext() {
    if (loadingNext) return;
    const last = blocks[blocks.length - 1];
    if (!last) return;
    const next = neighbour(last.chapter.id, 1);
    if (!next || blocks.some((b) => b.chapter.id === next.id)) return;
    loadingNext = true;
    try {
      const block = await loadChapter(next);
      const div = last.node.querySelector(`[data-divider="${last.chapter.id}"] .spinner`);
      if (div) div.remove();
      if (!block) loadingNext = false;
    } finally {
      // allow loading the following one once this one exists
      setTimeout(() => {
        loadingNext = false;
      }, 300);
    }
  }

  /* ---------------- progress ---------------- */

  const flushSaves = async () => {
    const entries = [...pendingSave.entries()];
    pendingSave.clear();
    for (const [chapterId, index] of entries) {
      try {
        await updateChapters([chapterId], { lastPageRead: index });
      } catch {
        /* retried on next scroll */
      }
    }
  };
  const scheduleSave = debounce(flushSaves, 800);

  async function markRead(block) {
    if (block.readMarked) return;
    block.readMarked = true;
    pendingSave.delete(block.chapter.id);
    try {
      await updateChapters([block.chapter.id], { isRead: true, lastPageRead: Math.max(0, block.pages.length - 1) });
    } catch {
      block.readMarked = false;
    }
  }

  function updateCurrent(chapterId, index) {
    const block = blocks.find((b) => b.chapter.id === chapterId);
    if (!block) return;
    const changedChapter = chapterId !== current.chapterId;
    current = { chapterId, index };

    const total = block.pages.length;
    $('#rd-count', main).textContent = `${index + 1} / ${total}`;
    $('#rd-pill', main).textContent = `${index + 1} / ${total}`;
    if (!sliderDragging) {
      slider.max = String(total);
      slider.value = String(index + 1);
    }
    slider.setAttribute('aria-valuetext', `Page ${index + 1} of ${total}`);

    if (changedChapter) {
      $('#rd-chapter', main).textContent = block.chapter.name;
      replacePath('#/read/' + chapterId);
      updateNavButtons();
    }

    if (!block.readMarked) {
      if (index >= total - 1) markRead(block);
      else {
        pendingSave.set(chapterId, index);
        scheduleSave();
      }
    }

    // Seamless continuation
    const isLastLoaded = blocks[blocks.length - 1] === block;
    if (isLastLoaded && index >= total - 4) loadNext();
  }

  function updateNavButtons() {
    $('[data-action="prev"]', main).disabled = !neighbour(current.chapterId, -1);
    $('[data-action="next"]', main).disabled = !neighbour(current.chapterId, 1);
  }

  /* ---------------- scroll tracking ---------------- */

  let ticking = false;
  function onScroll() {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      if (destroyed) return;
      const y = window.scrollY;
      // Auto-hide chrome when reading onward
      if (!reader.classList.contains('is-chrome-hidden') && y - chromeAnchorY > 120 && !isSheetOpen()) {
        setChrome(false);
      }
      lastScrollY = y;

      const probeY = Math.round(window.innerHeight * 0.45);
      const hit = document.elementsFromPoint(window.innerWidth / 2, probeY).find((n) => n.classList?.contains('reader-page'));
      if (hit) {
        updateCurrent(Number(hit.dataset.chapter), Number(hit.dataset.index));
      } else {
        const div = document.elementsFromPoint(window.innerWidth / 2, probeY).find((n) => n.closest?.('.chapter-divider'));
        if (div) {
          const id = Number(div.closest('.chapter-divider').dataset.divider);
          const block = blocks.find((b) => b.chapter.id === id);
          if (block) {
            updateCurrent(id, block.pages.length - 1);
            markRead(block);
            if (blocks[blocks.length - 1] === block) loadNext();
          }
        }
      }
    });
  }

  function setChrome(visible) {
    reader.classList.toggle('is-chrome-hidden', !visible);
    chromeAnchorY = window.scrollY;
  }

  /* ---------------- interactions ---------------- */

  function goToChapter(id) {
    if (!id) return;
    flushSaves();
    navigate('#/read/' + id, { replace: true });
  }

  function exit() {
    flushSaves();
    back(manga ? '#/manga/' + manga.id : '#/library');
  }

  function onClick(e) {
    const t = e.target.closest('[data-action]');
    if (t) {
      const a = t.dataset.action;
      if (a === 'exit') exit();
      else if (a === 'prev') goToChapter(neighbour(current.chapterId, -1)?.id);
      else if (a === 'next') goToChapter(neighbour(current.chapterId, 1)?.id);
      else if (a === 'settings') openSettings();
      else if (a === 'chapters') openChapterList();
      else if (a === 'retry-page') {
        const page = t.closest('.reader-page');
        loadImage(page, Date.now());
      } else if (a === 'retry-chapter') {
        const section = t.closest('.reader-chapter');
        const id = Number(section.dataset.chapter);
        section.remove();
        const chapter = chapterList.find((c) => c.id === id);
        if (chapter) loadChapter(chapter, { resume: true });
      }
      return;
    }
    if (e.target.closest('.reader')) setChrome(reader.classList.contains('is-chrome-hidden'));
  }

  function onKey(e) {
    if (isSheetOpen() || e.target.closest?.('input, textarea')) return;
    if (e.key === 'Escape') exit();
    else if (e.key === 'm') setChrome(reader.classList.contains('is-chrome-hidden'));
    else if (e.key === 'ArrowRight' && e.shiftKey) goToChapter(neighbour(current.chapterId, 1)?.id);
    else if (e.key === 'ArrowLeft' && e.shiftKey) goToChapter(neighbour(current.chapterId, -1)?.id);
  }

  slider.addEventListener('input', () => {
    sliderDragging = true;
    const idx = Number(slider.value) - 1;
    const block = blocks.find((b) => b.chapter.id === current.chapterId);
    if (!block) return;
    $('#rd-count', main).textContent = `${idx + 1} / ${block.pages.length}`;
    const page = block.node.querySelector(`.reader-page[data-index="${idx}"]`);
    if (page) {
      page.scrollIntoView({ block: 'start' });
      chromeAnchorY = window.scrollY;
    }
  });
  slider.addEventListener('change', () => {
    sliderDragging = false;
  });

  function applySettings() {
    strip.style.setProperty('--reader-width', settings.width >= 1600 ? '100%' : settings.width + 'px');
    strip.style.setProperty('--reader-gap', settings.gap ? '8px' : '0px');
  }

  function openSettings() {
    const { node } = openSheet({
      title: 'Reader',
      content: html`
        <div class="setting" style="flex-direction:column;align-items:stretch;gap:var(--s2);padding:var(--s3) 0">
          <div class="cluster" style="justify-content:space-between">
            <label class="setting-label" for="rs-width">Page width</label>
            <span class="muted text-sm" id="rs-width-val"></span>
          </div>
          <input class="range" id="rs-width" type="range" min="400" max="1600" step="40" value="${settings.width}">
        </div>
        <div class="setting">
          <div><div class="setting-label">Gap between pages</div><div class="setting-hint">Adds a thin space between images</div></div>
          <label class="switch"><input type="checkbox" id="rs-gap" ${settings.gap ? 'checked' : ''} aria-label="Gap between pages"><span class="switch-track"></span></label>
        </div>
        <p class="muted text-sm mt-4">Tip: tap the page to show or hide controls. Keyboard: M toggles controls, Shift + ← / → switches chapters, Esc exits.</p>`,
    });
    const range = node.querySelector('#rs-width');
    const label = node.querySelector('#rs-width-val');
    const show = () => (label.textContent = Number(range.value) >= 1600 ? 'Full width' : range.value + ' px');
    show();
    range.addEventListener('input', () => {
      settings.width = Number(range.value);
      store.set('reader.width', settings.width);
      show();
      applySettings();
    });
    // The checked attribute above is escaped text; set state explicitly.
    const gap = node.querySelector('#rs-gap');
    gap.checked = settings.gap;
    gap.addEventListener('change', () => {
      settings.gap = gap.checked;
      store.set('reader.gap', settings.gap);
      applySettings();
    });
  }

  function openChapterList() {
    const items = [...chapterList].reverse();
    const { node, close } = openSheet({
      title: 'Chapters',
      content: html`<div class="list">${items.map(
        (c) => html`<button class="row${c.isRead ? ' is-muted' : ''}" data-goto="${c.id}" ${c.id === current.chapterId ? 'aria-current=true' : ''}
            style="${c.id === current.chapterId ? 'background:var(--accent-soft);border-radius:var(--r-md)' : ''}">
          <span class="row-body"><span class="row-title" style="display:block">${c.name}</span>
          ${c.scanlator ? html`<span class="row-sub" style="display:block">${c.scanlator}</span>` : ''}</span>
          ${c.id === current.chapterId ? html`<span class="row-end" style="color:var(--accent-text)">Reading</span>` : ''}
        </button>`,
      )}</div>`,
    });
    node.addEventListener('click', (e) => {
      const b = e.target.closest('[data-goto]');
      if (!b) return;
      close();
      goToChapter(Number(b.dataset.goto));
    });
    requestAnimationFrame(() => node.querySelector(`[data-goto="${current.chapterId}"]`)?.scrollIntoView({ block: 'center' }));
  }

  /* ---------------- boot ---------------- */

  async function start() {
    let chapter;
    try {
      chapter = await getChapterForReader(startId);
    } catch (err) {
      setHTML(strip, errorState(err, 'exit'));
      return;
    }
    if (destroyed) return;
    manga = chapter.manga;
    chapterList = sortChaptersAsc(manga.chapters.nodes);
    document.title = `${chapter.name} · ${manga.title}`;
    $('#rd-title', main).textContent = manga.title;
    $('#rd-chapter', main).textContent = chapter.name;
    current = { chapterId: chapter.id, index: 0 };
    updateNavButtons();

    strip.innerHTML = '';
    const prev = neighbour(chapter.id, -1);
    if (prev) {
      strip.append(
        el(html`<div class="chapter-divider" style="padding-top:calc(var(--safe-top) + 88px)">
          <span class="eyebrow">Previous</span><h3>${prev.name}</h3>
          <button class="btn btn-secondary" data-action="prev">${ic('arrowUp')} Read previous chapter</button></div>`),
      );
    } else {
      strip.append(el('<div style="height:calc(var(--safe-top) + 64px)"></div>'));
    }
    await loadChapter(chapter, { resume: true });
    onScroll();
  }

  window.addEventListener('scroll', onScroll, { passive: true });
  main.addEventListener('click', onClick);
  document.addEventListener('keydown', onKey);
  const onHide = () => {
    if (document.visibilityState === 'hidden') flushSaves();
  };
  document.addEventListener('visibilitychange', onHide);

  const ready = start();
  return {
    cleanup() {
      destroyed = true;
      flushSaves();
      imgObserver.disconnect();
      window.removeEventListener('scroll', onScroll);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onHide);
      document.title = 'Yomu';
    },
  };
}
