/*
 * Small shared helpers: DOM creation, number and date formats, colors.
 * Text from data (asset names, file headers) always goes through textContent.
 */
(function () {
  "use strict";
  const MINUS = "\u2212";
  const I = window.PAI18n, T = I.T;
  const bad = (v) => v === null || v === undefined || Number.isNaN(v);
  const sign = (s) => s.replace(/^-/, MINUS);
  const dec = (s) => (I.comma() ? s.replace(".", ",") : s); // decimal comma in Italian and French
  const unit = () => (I.lang() === "fr" ? "\u202f%" : "%");

  const $ = (id) => document.getElementById(id);

  function el(tag, attrs, children) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === "text") n.textContent = v;
      else if (k === "class") n.className = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? "" : v);
    }
    for (const c of children || []) if (c !== null && c !== undefined && c !== false) n.append(c);
    return n;
  }

  /* An icon from the sprite in index.html. */
  function icon(name) {
    const NS = "http://www.w3.org/2000/svg", s = document.createElementNS(NS, "svg"), u = document.createElementNS(NS, "use");
    s.setAttribute("class", "icon"); s.setAttribute("aria-hidden", "true");
    u.setAttribute("href", "#i-" + name); s.append(u);
    return s;
  }

  const fixed = (v, d) => { const s = v.toFixed(d); return dec(sign(Number(s) === 0 ? s.replace("-", "") : s)); };
  function pct(v, d = 2) { return bad(v) ? "–" : fixed(v * 100, d) + unit(); }
  function num(v, d = 2) { return bad(v) ? "–" : fixed(v, d); }
  /* Axis labels: as many decimals as the distance between two ticks needs. */
  const digits = (step) => (step ? Math.max(0, Math.min(4, Math.ceil(-Math.log10(step) - 1e-9))) : 0);
  const pctTick = (v, step) => pct(v, digits(step * 100)), numTick = (v, step) => num(v, digits(step));
  function signed(v, d = 1) { return bad(v) ? T("n/a") : (Math.round(v * 10 ** (d + 2)) > 0 ? "+" : "") + pct(v, d); }
  function signedNum(v, d = 2) { return bad(v) ? T("n/a") : (Math.round(v * 10 ** d) > 0 ? "+" : "") + num(v, d); }
  function money(v, cur) {
    if (bad(v)) return "–";
    const a = Math.abs(v), d = a >= 1000 || a === 0 ? 0 : a >= 1 ? 2 : 4;
    return sign(v.toLocaleString(I.locale(), { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: "always" })) + (cur ? " " + cur : "");
  }
  /* Money in the chosen currency, with its symbol: whole units above 100. */
  function cash(v, cur) {
    if (bad(v)) return "–";
    const a = Math.abs(v), o = { useGrouping: "always" }; o.minimumFractionDigits = o.maximumFractionDigits = a >= 99.995 || a === 0 ? 0 : 2;
    return sign(v.toLocaleString(I.locale(), cur ? Object.assign(o, { style: "currency", currency: cur, currencyDisplay: "narrowSymbol" }) : o));
  }
  /* The same for an axis: short above a million, cents only when the ticks need them. */
  function cashTick(v, step, cur) {
    const big = Math.abs(v) >= 1e6, d = big ? 1 : digits(step), o = { useGrouping: "always", maximumFractionDigits: d, minimumFractionDigits: big ? 0 : d }; if (big) o.notation = "compact";
    return sign(v.toLocaleString(I.locale(), cur ? Object.assign(o, { style: "currency", currency: cur, currencyDisplay: "narrowSymbol" }) : o));
  }
  function compact(v) {
    const a = Math.abs(v);
    const short = (x, big) => fixed(x, big || Math.abs(x - Math.round(x)) < 0.05 ? 0 : 1);
    if (a >= 1e6) return short(v / 1e6, a >= 1e7) + "M";
    if (a >= 1e4) return short(v / 1e3, a >= 1e5) + "K";
    return sign(Math.round(v).toLocaleString(I.locale(), { useGrouping: "always" }));
  }
  const count = (v) => Math.round(v).toLocaleString(I.locale(), { useGrouping: "always" });
  function date(iso) { return iso ? +iso.slice(8, 10) + " " + I.months()[+iso.slice(5, 7) - 1] + " " + iso.slice(0, 4) : "–"; }
  function month(iso) { return I.months()[+iso.slice(5, 7) - 1] + " " + iso.slice(0, 4); }
  const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
  function span(days) {
    if (days < 60) return days === 1 ? T("1 day") : T("{n} days", { n: days });
    if (days < 700) return T("{n} months", { n: Math.round(days / 30.44) });
    return T("{n} years", { n: dec((days / 365.25).toFixed(1).replace(/\.0$/, "")) });
  }

  function cssVar(node, name) { return getComputedStyle(node || document.documentElement).getPropertyValue(name).trim(); }
  function rgb(hex) {
    let h = hex.replace("#", "");
    if (h.length === 3) h = h.split("").map((c) => c + c).join("");
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  }
  function alpha(hex, a) { const c = rgb(hex); return `rgba(${c[0]},${c[1]},${c[2]},${a})`; }
  function mix(a, b, t) { const x = rgb(a), y = rgb(b); return "#" + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join(""); }
  function luminance(hex) {
    const c = rgb(hex).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  /* Text on a colored cell: the first ink with a contrast of at least 4.5. */
  function inkOn(hex) {
    const l = luminance(hex) + 0.05;
    return l / (luminance("#0d1b30") + 0.05) >= 4.5 ? "#0d1b30" : 1.05 / l >= 4.5 ? "#ffffff" : "#000000";
  }

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private window: settings last until the tab closes */ } }
  };
  function download(name, text, type) {
    const url = URL.createObjectURL(text instanceof Blob ? text : new Blob([text], { type }));
    const a = el("a", { href: url, download: name });
    document.body.append(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 0);
  }
  function debounce(fn, ms) { let t; return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); }; }
  const reducedMotion = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  window.PAF = { MINUS, $, el, icon, pct, num, pctTick, numTick, signed, signedNum, money, cash, cashTick, compact, count, date, month, daysBetween, span,
    cssVar, rgb, alpha, mix, inkOn, store, download, debounce, reducedMotion };
})();
