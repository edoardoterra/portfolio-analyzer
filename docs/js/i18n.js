/*
 * Languages: English (the source), Italian and French.
 *
 * The English text is the key: T("Add a ticker") returns the translation in the
 * current language, or the English text if there is none. {name} placeholders are
 * filled from the second argument. Translations live in js/lang/<code>.js and are
 * loaded only when needed. tests/test_languages.py checks that none is missing.
 *
 * In index.html, data-t translates an element's text and data-t-<attribute> an attribute.
 */
(function () {
  "use strict";
  const STAMP = (document.currentScript && document.currentScript.src.split("?")[1]) || ""; // see scripts/stamp_assets.py
  const LANGS = { en: "en-US", it: "it-IT", fr: "fr-FR" };
  const MONTHS = {
    en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
    it: ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"],
    fr: ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."]
  };
  const packs = { en: { ui: { "by|amount": "by" }, info: null } }; // after "|": which meaning, for the translators
  let lang = "en";

  function T(text, params) {
    const s = packs[lang].ui[text] || text;
    return params ? s.replace(/\{(\w+)\}/g, (m, k) => (params[k] === undefined ? m : params[k])) : s;
  }
  /* The same, with DOM nodes as parameters: returns a list of strings and nodes. */
  function rich(text, nodes) {
    return (packs[lang].ui[text] || text).split(/(\{\w+\})/).filter(Boolean).map((part) => {
      const m = part.match(/^\{(\w+)\}$/);
      return m && nodes[m[1]] !== undefined ? nodes[m[1]] : part;
    });
  }
  function load(code) {
    if (packs[code]) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "js/lang/" + code + ".js" + (STAMP ? "?" + STAMP : "");
      s.onload = () => { packs[code] = window.PA_LANG[code]; resolve(); };
      s.onerror = () => reject(new Error("Could not load " + s.src));
      document.head.append(s);
    });
  }
  function applyStatic(root) {
    for (const n of (root || document).querySelectorAll("[data-t]")) { if (n._t === undefined) n._t = n.textContent.trim().replace(/\s+/g, " "); n.textContent = T(n._t); }
    for (const attr of ["placeholder", "aria-label", "title"]) for (const n of (root || document).querySelectorAll("[data-t-" + attr + "]")) n.setAttribute(attr, T(n.getAttribute("data-t-" + attr)));
  }
  function set(code) {
    if (!LANGS[code]) code = "en";
    return load(code).catch(() => { code = "en"; }).then(() => { lang = code; document.documentElement.lang = code; applyStatic(); return code; });
  }
  function preferred(saved) {
    if (LANGS[saved]) return saved;
    const b = (navigator.language || "en").slice(0, 2).toLowerCase();
    return LANGS[b] ? b : "en";
  }
  window.PAI18n = { T, rich, set, preferred, applyStatic, LANGS, months: () => MONTHS[lang], locale: () => LANGS[lang], lang: () => lang,
    info: () => packs[lang].info || {}, comma: () => lang !== "en" };
})();
