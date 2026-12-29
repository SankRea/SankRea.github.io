(() => {
  'use strict';
  if (window.novelReaderInstalled) return;
  window.novelReaderInstalled = true;

  const settingsKey = 'novel-reader:settings:v1';
  const progressKey = id => `novel-reader:progress:v1:${id}`;
  const marksKey = id => `novel-reader:marks:v1:${id}`;
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  let storageAvailable = true;
  let catalogue = new Map();
  let active = null;
  let saveTimer;
  let scrollFrame;

  function read(key) {
    let value;
    try { value = localStorage.getItem(key); } catch { storageAvailable = false; return null; }
    try { return JSON.parse(value); } catch { return null; }
  }

  function write(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      storageAvailable = false;
      showStorageStatus();
      return false;
    }
  }

  const storedSettings = read(settingsKey);
  const settings = {
    fontSize: Number.isFinite(storedSettings?.fontSize) ? clamp(storedSettings.fontSize, 10, 20) : 15,
    theme: ['paper', 'light', 'night'].includes(storedSettings?.theme) ? storedSettings.theme : 'light',
    focus: storedSettings?.focus === true
  };

  function savedProgress(book) {
    const saved = read(progressKey(book.id));
    const index = book.chapters.findIndex(chapter => chapter.path === saved?.chapterPath);
    if (index < 0 || !Number.isFinite(saved?.ratio)) return null;
    return {
      index, chapter: book.chapters[index], ratio: clamp(saved.ratio, 0, 1),
      updatedAt: Number.isFinite(saved.updatedAt) ? saved.updatedAt : 0
    };
  }

  function bookPercent(book, index, ratio) {
    return Math.round((index + ratio) * 100 / book.chapters.length);
  }

  // Only generated catalogue entries may supply destinations, never stored URLs.
  function chapterUrl(chapter, hash) {
    const url = new URL(chapter.url, location.href);
    if (url.origin !== location.origin) return null;
    url.hash = hash;
    return url.href;
  }

  function showStorageStatus() {
    const note = active?.root.querySelector('[data-reader-storage-note]');
    if (!note) return;
    note.hidden = false;
    note.textContent = storageAvailable ? '阅读位置和书签仅保存在当前浏览器。' : '当前浏览器无法保存阅读位置或书签，仍可正常阅读。';
  }

  function refreshShelf() {
    const home = document.querySelector('[data-home-resume]');
    if (home) {
      home.hidden = true;
      let latest = -1;
      for (const book of catalogue.values()) {
        const saved = savedProgress(book);
        if (!saved || saved.updatedAt <= latest) continue;
        const href = chapterUrl(saved.chapter, 'resume-reading');
        if (!href) continue;
        latest = saved.updatedAt;
        home.href = href;
        home.querySelector('[data-home-chapter]').textContent = `${book.title} · ${saved.chapter.title}`;
        home.querySelector('[data-home-percent]').textContent = `本章 ${Math.round(saved.ratio * 100)}% →`;
        home.hidden = false;
      }
    }
    document.querySelectorAll('[data-novel-book]').forEach(element => {
      const book = catalogue.get(element.dataset.novelBook);
      if (!book) return;
      const saved = savedProgress(book);
      const link = element.querySelector('[data-novel-resume]');
      const note = element.querySelector('[data-novel-progress]');
      if (!link || !book.chapters.length) return;
      const href = chapterUrl(saved?.chapter || book.chapters[0], saved ? 'resume-reading' : '');
      if (!href) return;
      link.href = href;
      link.textContent = saved ? '继续阅读 →' : '开始阅读 →';
      if (note) {
        note.hidden = !saved;
        if (saved) note.textContent = `上次读到《${saved.chapter.title}》 · 本章 ${Math.round(saved.ratio * 100)}% · 全书 ${bookPercent(book, saved.index, saved.ratio)}%`;
      }
    });
  }

  function readMarks(book) {
    const marks = read(marksKey(book.id));
    if (!Array.isArray(marks)) return [];
    return marks.filter(mark => Number.isInteger(mark?.point) && mark.point >= 0 && mark.point <= 10000
      && book.chapters.some(chapter => chapter.path === mark.path));
  }

  function refreshMarks() {
    const panel = document.querySelector('[data-marks]');
    const book = panel && catalogue.get(panel.dataset.marks);
    if (!book) return;
    const marks = readMarks(book);
    const add = panel.querySelector('[data-mark-add]');
    panel.hidden = !add && !marks.length;
    const list = panel.querySelector('[data-mark-list]');
    list.replaceChildren();
    for (const mark of marks) {
      const chapter = book.chapters.find(item => item.path === mark.path);
      const href = chapterUrl(chapter, 'reader-mark-' + mark.point);
      if (!href) continue;
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = href;
      link.textContent = `${chapter.title} · ${Math.round(mark.point / 100)}%`;
      if (chapter === active?.chapter) {
        link.addEventListener('click', event => {
          if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          if (chapter !== active?.chapter) return;
          panel.closest('details').open = false;
          active.root.querySelector('[data-reader-resume-notice]').hidden = true;
          active.engaged = false;
          moveToRatio(active, mark.point / 10000);
        });
      }
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = '删除';
      remove.setAttribute('aria-label', '删除书签 ' + link.textContent);
      remove.addEventListener('click', () => {
        const remaining = readMarks(book).filter(entry => entry.path !== mark.path || entry.point !== mark.point);
        if (write(marksKey(book.id), remaining)) refreshMarks();
        else remove.textContent = '删除失败';
      });
      item.append(link, remove);
      list.append(item);
    }
  }

  function addMark(reader) {
    const { book, chapter } = reader;
    const point = Math.round(metrics(reader).ratio * 10000);
    const marks = readMarks(book).filter(mark => mark.path !== chapter.path || mark.point !== point);
    marks.unshift({ path: chapter.path, point });
    const button = reader.root.querySelector('[data-mark-add]');
    if (write(marksKey(book.id), marks)) {
      button.textContent = '在此添加书签';
      refreshMarks();
    } else button.textContent = '保存失败，点击重试';
  }

  function metrics(reader) {
    const rect = reader.prose.getBoundingClientRect();
    const top = rect.top + window.scrollY;
    const toolbar = reader.root.querySelector('.novel-reader-toolbar');
    const offset = Math.ceil(toolbar.getBoundingClientRect().height + (parseFloat(getComputedStyle(toolbar).top) || 0) + 16);
    const toolbarHeight = `${offset}px`;
    if (reader.root.style.getPropertyValue('--reader-toolbar-height') !== toolbarHeight) {
      reader.root.style.setProperty('--reader-toolbar-height', toolbarHeight);
    }
    const bottomSpace = parseFloat(getComputedStyle(document.body).paddingBottom) || 0;
    const viewport = Math.max(1, window.innerHeight - offset - bottomSpace);
    const range = Math.max(1, rect.height - viewport * .55);
    return { top, offset, range, ratio: clamp((window.scrollY - top + offset) / range, 0, 1) };
  }

  function displayProgress() {
    if (!active) return;
    const ratio = metrics(active).ratio;
    const bar = active.root.querySelector('[data-reader-progress]');
    bar.setAttribute('aria-valuenow', Math.round(ratio * 100));
    bar.querySelector('span').style.transform = `scaleX(${ratio})`;
    const label = active.root.querySelector('[data-book-percent]');
    const text = ` · 全书 ${bookPercent(active.book, active.index, ratio)}%`;
    if (label.textContent !== text) label.textContent = text;
  }

  // A second tab may have advanced the book while this chapter was open.
  function syncReadingPosition() {
    const { book, chapter, index, root } = active;
    const saved = savedProgress(book);
    active.engaged = false;
    active.saved = saved?.chapter === chapter ? saved : null;
    active.preview = Boolean(saved && saved.index > index);
    root.querySelector('[data-reader-preview]').hidden = !active.preview;
    if (active.preview) {
      root.querySelector('[data-preview-label]').textContent = `回看本章不会改变续读位置（${saved.chapter.title}）。`;
    }
    const canRestore = active.saved?.ratio > .01;
    root.querySelector('[data-reader-resume-notice]').hidden = !canRestore;
    if (canRestore) {
      root.querySelector('[data-reader-resume-label]').textContent = `上次读到本章 ${Math.round(saved.ratio * 100)}%`;
    }
  }

  function saveProgress(force = false) {
    clearTimeout(saveTimer);
    if (!active || active.suspended || (!force && (active.preview || !active.engaged))) return;
    const { ratio } = metrics(active);
    if (!force && !ratio) return;
    return write(progressKey(active.book.id), {
      chapterPath: active.chapter.path,
      ratio,
      updatedAt: Date.now()
    });
  }

  function applySettings() {
    document.documentElement.classList.toggle('novel-focus', Boolean(active && settings.focus));
    if (!active) {
      delete document.documentElement.dataset.novelTheme;
      return;
    }
    document.documentElement.dataset.novelTheme = settings.theme;
    active.root.dataset.theme = settings.theme;
    active.root.style.setProperty('--reader-font-size', `${settings.fontSize}px`);
    active.root.querySelector('[data-font-size]').textContent = settings.fontSize;
    active.root.querySelector('[data-font-change="-1"]').disabled = settings.fontSize <= 10;
    active.root.querySelector('[data-font-change="1"]').disabled = settings.fontSize >= 20;
    active.root.querySelectorAll('[data-reader-theme]').forEach(button => {
      button.setAttribute('aria-pressed', button.dataset.readerTheme === settings.theme);
    });
    const focus = active.root.querySelector('[data-reader-focus]');
    focus.setAttribute('aria-pressed', settings.focus);
    focus.textContent = settings.focus ? '退出专注' : '专注阅读';
  }

  function moveToRatio(reader, ratio, afterMove) {
    reader.suspended = true;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (active !== reader) return;
      const { top, offset, range } = metrics(reader);
      window.scrollTo({ top: Math.max(0, top - offset + range * ratio), behavior: 'instant' });
      reader.suspended = false;
      displayProgress();
      if (afterMove) afterMove();
    }));
  }

  function restorePosition() {
    if (!active?.saved) return;
    const reader = active;
    reader.root.querySelector('[data-reader-resume-notice]').hidden = true;
    reader.engaged = true;
    moveToRatio(reader, reader.saved.ratio, saveProgress);
  }

  function initialize() {
    clearTimeout(saveTimer);
    active = null;
    catalogue = new Map();
    const data = document.querySelector('[data-novel-catalogue]');
    if (data) {
      try {
        const books = JSON.parse(data.dataset.novelCatalogue);
        catalogue = new Map(books.map(book => [book.id, book]));
      } catch { /* Ordinary links and the chapter directory still work without JavaScript. */ }
    }
    refreshShelf();
    const root = document.querySelector('[data-novel-reader]');
    const book = root && catalogue.get(root.dataset.bookId);
    const chapter = book?.chapters.find(item => item.path === root.dataset.chapterPath);
    if (!chapter) { applySettings(); refreshMarks(); return; }

    active = {
      root, book, chapter, index: book.chapters.indexOf(chapter),
      prose: root.querySelector('[data-reader-prose]'), suspended: false
    };
    applySettings();
    syncReadingPosition();
    refreshMarks();
    root.querySelector('[data-reader-controls]').hidden = false;
    showStorageStatus();

    const mark = readMarks(book).find(item => item.path === chapter.path && location.hash === '#reader-mark-' + item.point);
    if (location.hash === '#resume-reading' && active.saved) {
      restorePosition();
      history.replaceState(history.state, '', location.pathname + location.search);
    } else if (mark) {
      root.querySelector('[data-reader-resume-notice]').hidden = true;
      moveToRatio(active, mark.point / 10000);
      history.replaceState(history.state, '', location.pathname + location.search);
    }
    displayProgress();
  }

  // Initial layout and PJAX scroll resets must not overwrite a saved position.
  function engage(event) {
    if (!active || active.suspended || document.body.classList.contains('search-active')
      || event.target.closest?.('.novel-reader-toc nav, .site-music, .sidebar')) return;
    active.engaged = true;
    active.root.querySelector('[data-reader-resume-notice]').hidden = true;
  }

  window.addEventListener('wheel', engage, { passive: true });
  window.addEventListener('touchmove', engage, { passive: true });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') document.querySelectorAll('.novel-reader-toc[open]').forEach(toc => { toc.open = false; });
    if (!active || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      if (event.repeat || event.target !== document.body || active.root.querySelector('details[open]')
        || document.body.classList.contains('search-active') || window.getSelection()?.isCollapsed === false) return;
      const rel = event.key === 'ArrowLeft' ? 'prev' : 'next';
      const link = active.root.querySelector(`.novel-chapter-nav a[rel="${rel}"]`);
      if (link) { event.preventDefault(); link.click(); }
      return;
    }
    if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '].includes(event.key)
      && !event.target.closest?.('input, textarea, select, button, summary, [contenteditable]')) engage(event);
  });
  document.addEventListener('pointerdown', event => {
    if (event.clientX >= document.documentElement.clientWidth) engage(event);
  });
  window.addEventListener('scroll', () => {
    if (!active) return;
    if (!scrollFrame) scrollFrame = requestAnimationFrame(() => { scrollFrame = null; displayProgress(); });
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveProgress, 250);
  }, { passive: true });

  document.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!active || !button || !active.root.contains(button)) return;
    if (button.hasAttribute('data-reader-restore')) { restorePosition(); return; }
    if (button.hasAttribute('data-mark-add')) { addMark(active); return; }
    if (button.hasAttribute('data-use-position')) {
      if (saveProgress(true)) {
        active.preview = false;
        active.engaged = true;
        active.root.querySelector('[data-reader-preview]').hidden = true;
      } else button.textContent = '无法保存，点击重试';
      return;
    }
    const reader = active;
    const before = metrics(reader);
    const wasInsideProse = window.scrollY >= before.top - before.offset;
    if (button.hasAttribute('data-font-change')) {
      settings.fontSize = clamp(settings.fontSize + Number(button.dataset.fontChange), 10, 20);
    } else if (button.hasAttribute('data-reader-theme')) {
      settings.theme = button.dataset.readerTheme;
    } else if (button.hasAttribute('data-reader-focus')) {
      settings.focus = !settings.focus;
    } else { return; }
    applySettings();
    write(settingsKey, settings);
    if (wasInsideProse) moveToRatio(reader, before.ratio, saveProgress);
  });

  document.addEventListener('click', event => {
    if (!event.target.closest('a[href]')) return;
    saveProgress();
    document.querySelectorAll('.novel-reader-toc[open]').forEach(toc => { toc.open = false; });
  }, true);
  window.addEventListener('pagehide', () => saveProgress());
  window.addEventListener('resize', displayProgress, { passive: true });
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveProgress(); });
  document.addEventListener('pjax:send', () => { saveProgress(); active = null; });
  document.addEventListener('pjax:success', initialize);
  window.addEventListener('pageshow', event => { if (event.persisted) initialize(); });
  window.addEventListener('storage', event => {
    if (active && (!event.key || event.key === progressKey(active.book.id))) syncReadingPosition();
    if (!event.key || event.key.startsWith('novel-reader:progress:')) refreshShelf();
    if (!event.key || event.key.startsWith('novel-reader:marks:')) refreshMarks();
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize, { once: true });
  else initialize();
})();
