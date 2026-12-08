(() => {
  const docEl = document.documentElement;
  const queryLang = new URLSearchParams(location.search).get('lang');
  const lang = queryLang === 'zh-CN' || queryLang === 'en'
    ? queryLang
    : (docEl.dataset.lang === 'zh-CN' ? 'zh-CN' : 'en');
  const base = (docEl.dataset.base || '.').replace(/\/+$/, '');

  const countEl = document.getElementById('demo-count');
  const filterEl = document.getElementById('filter-bar');
  const rootEl = document.getElementById('gallery-root');

  const COPY = {
    en: {
      all: 'All',
      count: (n) => `${n} ${n === 1 ? 'Live Demo' : 'Live Demos'}`,
      empty: 'No demos match this filter.',
      loadError: 'Load failed',
      loadErrorMsg: (msg) => `Failed to load demos.json: ${msg}`,
      playPrimary: 'Play Demo',
      playSecondary: '中文版',
      playAria: (t) => `Launch ${t}`,
      coverAlt: (t) => `${t} screenshot`,
    },
    'zh-CN': {
      all: '全部',
      count: (n) => `${n} 个实战 Demo`,
      empty: '该筛选条件下暂无 Demo。',
      loadError: '读取失败',
      loadErrorMsg: (msg) => `无法加载 demos.json：${msg}`,
      playPrimary: '在线试玩（中文）',
      playSecondary: 'English',
      playAria: (t) => `试玩 ${t}`,
      coverAlt: (t) => `${t} 截图`,
    },
  }[lang];

  let allDemos = [];
  let activeTag = 'ALL';

  function rel(target) {
    const clean = String(target ?? '').replace(/^\/+/, '');
    return base === '.' ? clean : `${base}/${clean}`;
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  function renderFilters() {
    const tagSet = new Set();
    for (const item of allDemos) {
      for (const tag of item.tags || []) tagSet.add(tag);
    }
    const tags = ['ALL', ...tagSet];
    filterEl.innerHTML = tags
      .map((tag) => {
        const label = tag === 'ALL' ? COPY.all : escapeHtml(tag);
        const activeClass = activeTag === tag ? ' active' : '';
        return `<button type="button" class="filter-btn${activeClass}" data-tag="${escapeHtml(tag)}">${label}</button>`;
      })
      .join('');
  }

  function renderCards() {
    const list = activeTag === 'ALL'
      ? allDemos
      : allDemos.filter((item) => (item.tags || []).includes(activeTag));

    countEl.textContent = COPY.count(allDemos.length);

    if (!list.length) {
      rootEl.innerHTML = `<div class="empty-state">${escapeHtml(COPY.empty)}</div>`;
      return;
    }

    const isZh = lang === 'zh-CN';
    const cardsHtml = list.map((item) => {
      const primaryTitle = escapeHtml(isZh ? (item.titleZh || item.title) : item.title);
      const secondaryTitleRaw = isZh ? item.title : item.titleZh;
      const secondaryTitle = secondaryTitleRaw && secondaryTitleRaw !== (isZh ? (item.titleZh || item.title) : item.title)
        ? `<div class="card-subtitle">${escapeHtml(secondaryTitleRaw)}</div>`
        : '';
      const summary = escapeHtml(isZh ? (item.summaryZh || item.summary) : item.summary);
      const metricsRaw = isZh ? (item.metricsZh || item.metrics) : item.metrics;
      const metricsHtml = metricsRaw
        ? `<div class="card-metrics">${escapeHtml(metricsRaw)}</div>`
        : '';
      const tagsHtml = (item.tags || [])
        .map((t) => `<span class="tag-pill">${escapeHtml(t)}</span>`)
        .join('');

      const primaryHref = escapeHtml(rel(isZh ? (item.playZhUrl || item.playUrl) : item.playUrl));
      const secondaryUrl = isZh ? item.playUrl : item.playZhUrl;
      const secondaryBtn = secondaryUrl
        ? `<a class="btn btn-secondary" href="${escapeHtml(rel(secondaryUrl))}">${COPY.playSecondary}</a>`
        : '';

      return `
        <article class="card">
          <a class="cover-link" href="${primaryHref}" aria-label="${escapeHtml(COPY.playAria(primaryTitle))}">
            <img src="${escapeHtml(rel(item.cover))}" alt="${escapeHtml(COPY.coverAlt(primaryTitle))}" loading="lazy" />
          </a>
          <div class="card-body">
            <div class="card-top">
              <span class="tool-pill">${escapeHtml(item.tool)}</span>
              <span class="date-text">${escapeHtml(item.date)}</span>
            </div>
            <h2 class="card-title">${primaryTitle}</h2>
            ${secondaryTitle}
            <p class="card-summary">${summary}</p>
            ${metricsHtml}
            <div class="tag-row">${tagsHtml}</div>
            <div class="card-actions">
              <a class="btn btn-primary" href="${primaryHref}">${COPY.playPrimary}</a>
              ${secondaryBtn}
            </div>
          </div>
        </article>
      `;
    }).join('');

    rootEl.innerHTML = `<div class="grid">${cardsHtml}</div>`;
  }

  filterEl.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-tag]');
    if (!btn) return;
    activeTag = btn.dataset.tag;
    renderFilters();
    renderCards();
  });

  fetch(rel('demos.json'))
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    })
    .then((data) => {
      allDemos = Array.isArray(data) ? data : [];
      renderFilters();
      renderCards();
    })
    .catch((err) => {
      countEl.textContent = COPY.loadError;
      rootEl.innerHTML = `<div class="empty-state">${escapeHtml(COPY.loadErrorMsg(err.message))}</div>`;
    });
})();
