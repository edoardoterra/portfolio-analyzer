/*
 * Missing data: one window that says what is missing, why, and what can be done.
 *
 * It opens when a ticker is not among the assets on file, when a link or a file asks for
 * one, when a download fails, when an asset has old prices and when there is no inflation
 * for the currency in use. Nothing is ever left out of the analysis in silence.
 */
(function () {
  "use strict";
  const F = window.PAF, I = window.PAI18n, L = window.PALive, CFG = window.PA_CONFIG, { $, el, icon } = F, T = I.T;
  let A = null;
  const b = (text) => el("b", { text }), close = () => $("gap-dialog").close();
  const TICKER = /^\^?[A-Z0-9][A-Z0-9.=-]{0,14}$/;

  /* title, paragraphs (strings or lists of nodes), extra nodes, buttons: [text, action, main] */
  function open(title, paragraphs, extra, buttons) {
    const box = $("gap-body"), d = $("gap-dialog"); $("gap-title").textContent = title; box.textContent = "";
    for (const p of paragraphs) if (p) box.append(el("p", null, [].concat(p)));
    for (const n of extra || []) if (n) box.append(n);
    const act = ([text, run, main]) => (typeof run === "string" ? el("a", { class: "btn" + (main ? " solid" : ""), href: run, target: "_blank", rel: "noopener", text }) : el("button", { type: "button", class: "btn" + (main ? " solid" : ""), text, onclick: () => { close(); if (run) run(); } }));
    box.append(el("div", { class: "gap-actions" }, buttons.filter(Boolean).map(act)));
    if (!d.open) d.showModal();
    const first = box.querySelector(".gap-matches button, .gap-actions .solid, .gap-actions .btn"); if (first) first.focus({ preventScroll: true });
  }

  const requestLink = (raw) => { const s = raw.toUpperCase().slice(0, 15); return `${CFG.repoUrl}/issues/new?template=ticker-request.yml&title=${encodeURIComponent("[Ticker] " + s)}&ticker=${encodeURIComponent(s)}`; };
  const ownFile = () => $("file-input").click();

  /* How many letters have to change to turn one word into the other. */
  function distance(a, c) {
    let row = Array.from({ length: c.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= c.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === c[j - 1] ? 0 : 1)); row = next; }
    return row[c.length];
  }
  /* The assets on file whose ticker or name looks most like what was typed. */
  function closest(raw, first) {
    const q = raw.toLowerCase().replace(/^\^/, ""), max = q.length < 5 ? 1 : 2, out = (first || []).slice(0, 3);
    if (q.length > 1) A.universe().map((a) => {
      const s = a.symbol.toLowerCase().replace(/^\^/, ""), words = a.name.toLowerCase().split(/[^\p{L}\d]+/u).filter((w) => w.length > 3 && w[0] === q[0]), bare = s.split(/[.=-]/)[0];
      return [Math.min(...[s, bare].filter((x) => x[0] === q[0]).map((x) => distance(q, x)), ...(q.length > 3 ? words.map((w) => distance(q, w) + 0.5) : []), 99), a];
    }).filter((x) => x[0] <= max + 0.5).sort((x, y) => x[0] - y[0]).forEach(([, a]) => { if (out.length < 4 && !out.includes(a)) out.push(a); });
    return out;
  }
  const matches = (list) => (list.length ? el("div", { class: "gap-matches" }, [el("p", { text: T("Did you mean one of these?") }), ...list.map((a) => el("button", { type: "button", class: "btn", onclick: () => { close(); A.addAsset(a.symbol); } }, [el("strong", { text: a.symbol }), el("span", { text: a.name })]))]) : null);

  /* A ticker or a name typed in the search box that is not on file. */
  function unknown(raw, found) {
    raw = raw.trim().slice(0, 40); const n = A.universe().length, code = raw.toUpperCase(), ticker = TICKER.test(code), list = closest(raw, found);
    open(T("No data for “{ticker}”", { ticker: ticker ? code : raw }),
      [T("This page has the prices of {n} assets from Yahoo Finance, and this one is not among them.", { n })],
      [matches(list), el("p", { class: "gap-how" }, ticker
        ? I.rich("If it exists on Yahoo Finance it can be added, for free: send a request, a bot checks the ticker and adds it in a few minutes. You need a GitHub account. Check the exact ticker on {link} first: shares in Milan end in .MI, in Paris in .PA, in Frankfurt in .DE.", { link: el("a", { href: "https://finance.yahoo.com/lookup/?s=" + encodeURIComponent(code), target: "_blank", rel: "noopener", text: "Yahoo Finance" }) })
        : I.rich("Look for its ticker on {link}, then type the ticker here: shares in Milan end in .MI, in Paris in .PA, in Frankfurt in .DE.", { link: el("a", { href: "https://finance.yahoo.com/lookup/?s=" + encodeURIComponent(raw), target: "_blank", rel: "noopener", text: "Yahoo Finance" }) }))],
      [ticker && [T("Ask to add {ticker}", { ticker: code }), requestLink(code), !list.length], [T("Use my own prices (CSV)"), ownFile], [T("Close"), null]]);
  }

  const requests = (list) => list.filter((s) => TICKER.test(s)).slice(0, 3).map((s, i) => [T("Ask to add {ticker}", { ticker: s }), requestLink(s), i === 0]);
  const names = (list) => b(list.slice(0, 12).join(", "));
  /* Tickers in a shared link. */
  function fromLink(list) { open(T("Part of this link has no data"), [I.rich("Not on file: {list}. The page opened without them.", { list: names(list) })], null, [...requests(list), [T("Close"), null]]); }
  /* Tickers in a file of positions. */
  function fromFile(list, some) { open(T("Some positions have no data"), [I.rich(some ? "Not on file: {list}. The other positions were imported." : "Not on file: {list}. No position was imported.", { list: names(list) })], null, [...requests(list), [T("Close"), null]]); }

  /* No prices at all: the page is on simulated ones. */
  function noPrices() { open(T("Live prices are not available"), [T("The prices could not be downloaded, so the page shows simulated ones: do not decide anything on these numbers. Check the connection, or try again in a few minutes.")], null, [[T("Try again"), () => location.reload(), true], [T("Use my own prices (CSV)"), ownFile], [T("Look at the simulated prices"), null]]); }

  /* The refresh button found nobody at the other end. */
  function noRefresh(ago, again) { open(T("No new prices"), [T("The list of prices did not arrive. The page keeps the ones it has, from {ago}. Check the connection, or try again in a few minutes.", { ago })], null, [[T("Try again"), again, true], [T("Close"), null]]); }

  /* One file did not arrive. */
  function failed(symbol, how) {
    if (!A.dataset) A.charts["chart-growth"].clear(T("The prices of {asset} did not arrive", { asset: symbol }));
    const without = A.state.symbols.some((s) => s !== symbol) ? () => A.goWithout(symbol) : null;
    open(T("The prices of {asset} did not arrive", { asset: symbol }), [T("The numbers on the page are not updated until they do. It may be the connection, or a problem that lasts a few minutes.")], null,
      [[T("Try again"), () => A.loadDataset(how), true], without && [T("Go on without {asset}", { asset: symbol }), without], [T("Close"), null]]);
  }

  /* Prices that stopped: more than twelve days without a new one, which no holiday explains. */
  function old(a) {
    const m = L.manifest(); if (!a || !m || m.simulated || !a.last_date) return false;
    return F.daysBetween(a.last_date, m.updated_at.slice(0, 10)) > (a.status === "stale" ? 5 : 12);
  }
  function stale(a) {
    open(T("The prices of {asset} have stopped", { asset: a.symbol }), [I.rich("The last one is from {date}, and Yahoo Finance has sent nothing since. The analysis of the whole mix ends on that day. The asset may be suspended, delisted, or have a new ticker.", { date: b(F.date(a.last_date)) })], null,
      [A.state.symbols.length > 1 && [T("Take {asset} out of the mix", { asset: a.symbol }), () => A.removeAsset(a.symbol), true], [T("Close"), null]]);
  }

  /* Inflation belongs to a currency. */
  function noCurrency() {
    const names = { EUR: "euros", USD: "US dollars", GBP: "pounds", CHF: "Swiss francs", JPY: "yen" };
    open(T("Choose a currency first"), [T("Now each asset is measured in its own currency, so there is no single inflation to use. With one currency for all, the page uses the consumer prices of that country or area.")], null,
      Object.keys(names).map((c, i) => [T("In {currency}", { currency: T(names[c]) }), () => { A.setBase(c).then(() => A.setReal(true)); }, i === 0]));
  }
  function noInflation() { open(T("No inflation data right now"), [T("Consumer prices come from the OECD and did not arrive. The amounts stay in the money of each day.")], null, [[T("Try again"), () => A.setReal(true), true], [T("Close"), null]]); }

  function init(app) {
    A = app; const d = $("gap-dialog");
    $("gap-close").addEventListener("click", close); d.addEventListener("click", (e) => { if (e.target === d) close(); });
  }
  window.PAGaps = { init, unknown, fromLink, fromFile, noPrices, noRefresh, failed, old, stale, noCurrency, noInflation, closest };
})();
