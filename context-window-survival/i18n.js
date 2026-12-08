// Browser locale loader with live language switching without resetting game state.
(() => {
  const requested = new URLSearchParams(location.search).get('lang');
  const initialLang = requested === 'zh-CN' ? 'zh-CN' : 'en';
  document.documentElement.lang = initialLang;

  const baseUrl = document.currentScript.src;
  const cache = {};

  async function loadLocale(lang) {
    const code = lang === 'zh-CN' ? 'zh-CN' : 'en';
    if (!cache[code]) {
      const res = await fetch(new URL(`i18n/${code}.json`, baseUrl));
      if (!res.ok) throw new Error(`Cannot load locale ${code}: HTTP ${res.status}`);
      cache[code] = await res.json();
    }
    return cache[code];
  }

  window.GAI18n = Promise.all([loadLocale('en'), loadLocale('zh-CN')]).then(([enTable, zhTable]) => {
    const tables = { en: enTable, 'zh-CN': zhTable };
    let current = initialLang;
    function t(key, vars = {}, lang = current) {
      const table = tables[lang] || tables.en;
      if (!Object.hasOwn(table, key)) throw new Error(`Missing ${lang} translation: ${key}`);
      return table[key].replace(/\{(\w+)\}/g, (_, name) => String(vars[name] ?? `{${name}}`));
    }
    t.getLang = () => current;
    t.setLang = (lang) => {
      current = lang === 'zh-CN' ? 'zh-CN' : 'en';
      document.documentElement.lang = current;
      for (const el of document.querySelectorAll('[data-i18n]')) {
        el.textContent = t(el.dataset.i18n);
      }
      document.title = t('title');
      return current;
    };
    return t;
  });
})();
