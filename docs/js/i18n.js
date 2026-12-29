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

  /* Italian articles before a date or a percentage: "il 8 dic" is "l'8 dic", "dal 11,5%" is "dall'11,5%", "del 0,5%" is "dello 0,5%". */
  const VOWEL = { il: "l'", al: "all'", dal: "dall'", del: "dell'", nel: "nell'", sul: "sull'" }, ZERO = { il: "lo ", al: "allo ", dal: "dallo ", del: "dello ", nel: "nello ", sul: "sullo " };
  const elide = (s) => s.replace(/\b(il|al|dal|del|nel|sul) (?=(?:(?:8|11) (?:gen|feb|mar|apr|mag|giu|lug|ago|set|ott|nov|dic)\b|(1|8\d?|11|(0))(?:,\d+)?%))/gi, (m, a, _, zero) => { const e = (zero ? ZERO : VOWEL)[a.toLowerCase()]; return a[0] < "a" ? e[0].toUpperCase() + e.slice(1) : e; });
  function T(text, params) {
    const s = packs[lang].ui[text] || text;
    if (!params) return s;
    const out = s.replace(/\{(\w+)\}/g, (m, k) => (params[k] === undefined ? m : params[k]));
    return lang === "it" ? elide(out) : out;
  }
  /* The same, with DOM nodes as parameters: returns a list of strings and nodes. */
  function rich(text, nodes) {
    const parts = (packs[lang].ui[text] || text).split(/(\{\w+\})/).filter(Boolean).map((part) => {
      const m = part.match(/^\{(\w+)\}$/);
      return m && nodes[m[1]] !== undefined ? nodes[m[1]] : part;
    });
    if (lang === "it") for (let i = 1; i < parts.length; i++) if (typeof parts[i - 1] === "string") { // the article and the date are two pieces
      const next = typeof parts[i] === "object" ? parts[i].textContent : String(parts[i]), both = elide(parts[i - 1] + next); parts[i - 1] = both.slice(0, both.length - next.length);
    }
    return parts;
  }
  function load(code) {
    if (packs[code]) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "js/lang/" + code + ".js" + (STAMP ? "?" + STAMP : "");
      s.onload = () => { const p = packs[code] = window.PA_LANG[code]; if (code === "fr") for (const k of Object.keys(p.ui)) p.ui[k] = p.ui[k].replace(/ ([:;?!%»])/g, "\u00a0$1"); resolve(); }; // French: no line break before : ; ? !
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
