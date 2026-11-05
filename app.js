/* PC Part Finder: search orchestrator and results UI.
   Runs inside the extension page, so it can open tabs and inject the
   extractor (extract.js) into each site's search results page. */

const $ = s => document.querySelector(s);
// esc, usd, median, sleep, store, toast come from lib.js
const SITE = Object.fromEntries(SITES.map(s => [s.id, s]));
const EXAMPLES = ["RTX 4070 Super", "RTX 4090", "RTX 5080", "RX 7900 XTX", "Ryzen 7 7800X3D", "RTX 4070 gaming PC"];

const LOAD_TIMEOUT = 15000;   // max wait for a page to load
const SETTLE_MAX = 7000;      // max wait for results to finish rendering
const SITE_MAX = 40000;       // hard cap per site: a stuck site never holds up the run
const EXEC_MAX = 6000;        // hard cap for any single script run inside a page

let settings = { enabled: SITES.map(s => s.id), clCity: "losangeles", concurrency: 5 };
let run = null;               // current search state
let view = { type: new Set(["Part", "PC"]), cond: new Set(), group: new Set(), sort: "score", dir: -1 };

// ------------------------------------------------------------------ init
(async function init() {
  settings = { ...settings, ...(await store.get("settings", {})) };
  settings.enabled = settings.enabled.filter(id => SITE[id]);
  $("#clCity").value = settings.clCity;
  $("#concurrency").value = String(settings.concurrency);
  updateSiteCount();

  $("#examples").innerHTML = EXAMPLES.map(e => `<button class="chipBtn" type="button">${esc(e)}</button>`).join("");
  $("#examples").onclick = e => { if (e.target.matches(".chipBtn")) { $("#q").value = e.target.textContent; startSearch(); } };
  $("#searchForm").onsubmit = e => { e.preventDefault(); startSearch(); };
  $("#stopBtn").onclick = () => {
    if (!run || !run.active) return;
    run.stopped = true; run.stopNow && run.stopNow();
    // sites that never started are marked skipped
    for (const s of run.sites) if (run.status[s.id].state === "queued") { run.status[s.id].state = "skipped"; run.done++; }
    renderStatus(); tickProgress();
  };
  $("#clCity").onchange = () => saveSettings({ clCity: $("#clCity").value.trim().toLowerCase() || "losangeles" });
  $("#concurrency").onchange = () => saveSettings({ concurrency: +$("#concurrency").value });
  $("#sitesBtn").onclick = openSitePicker;
  $("#historyBtn").onclick = openHistory;
  $("#csvBtn").onclick = exportCsv;
  $("#copyBtn").onclick = copySummary;
  document.querySelectorAll(".tab").forEach(b => b.onclick = () => {
    document.querySelectorAll(".tab,.pane").forEach(x => x.classList.remove("on"));
    b.classList.add("on"); $("#" + b.dataset.pane).classList.add("on");
  });
  document.querySelectorAll("th[data-sort]").forEach(th => th.onclick = () => {
    const k = th.dataset.sort;
    view.dir = view.sort === k ? -view.dir : (k === "total" || k === "site" ? 1 : -1);
    view.sort = k; renderRows();
  });
  ["#fHideRisk", "#fHideOdd", "#fMax", "#fText"].forEach(id => $(id).oninput = renderRows);

  const q = new URLSearchParams(location.search).get("q");
  if (q) { $("#q").value = q; startSearch(); }
})();

function saveSettings(patch) { settings = { ...settings, ...patch }; store.set("settings", settings); updateSiteCount(); }
function updateSiteCount() { $("#siteCount").textContent = settings.enabled.length; }

function siteUrl(site, query) {
  const q = encodeURIComponent(query.trim());
  return site.url.replace(/\{q\}/g, q).replace("{city}", encodeURIComponent(settings.clCity || "losangeles"));
}

// ------------------------------------------------------------------ search
async function startSearch() {
  const query = $("#q").value.trim();
  if (!query || run?.active) return;
  const sites = SITES.filter(s => settings.enabled.includes(s.id));
  if (!sites.length) { toast("Turn on at least one site first"); return; }

  run = { query, active: true, stopped: false, started: Date.now(), done: 0, items: [],
    status: Object.fromEntries(sites.map(s => [s.id, { state: "queued", count: 0, note: "" }])), sites };
  history.replaceState(null, "", "?q=" + encodeURIComponent(query));
  document.title = `${query} | PC Part Finder`;
  $("#empty").hidden = true;
  ["#statusWrap", "#progressWrap", "#kpis", "#resultsWrap"].forEach(id => $(id).hidden = false);
  $("#goBtn").disabled = true; $("#stopBtn").hidden = false;
  $("#csvBtn").disabled = $("#copyBtn").disabled = true;
  renderStatus(); renderAll(); tickProgress();

  const appTab = await chrome.tabs.getCurrent();
  let worker;
  try {
    worker = await chrome.windows.create({ url: "about:blank", focused: false, width: 1280, height: 900, type: "normal" });
    // keep the user on the results page
    if (appTab) chrome.windows.update(appTab.windowId, { focused: true }).catch(() => {});
  } catch (e) {
    toast("Could not open the helper window: " + e.message);
    finish(); return;
  }
  run.workerId = worker.id;
  const blank = worker.tabs?.[0]?.id;

  const queue = [...sites];
  run.stopSignal = new Promise(r => { run.stopNow = r; });
  const lane = async () => {
    while (queue.length && !run.stopped) {
      const site = queue.shift();
      await searchSite(site, query, worker.id);
      run.done++; tickProgress();
    }
  };
  const timer = setInterval(tickProgress, 500);
  await Promise.all(Array.from({ length: Math.min(settings.concurrency, sites.length) }, lane));
  clearInterval(timer);
  if (blank) chrome.tabs.remove(blank).catch(() => {});
  chrome.windows.remove(worker.id).catch(() => {});
  finish();
}

async function searchSite(site, query, windowId) {
  const st = run.status[site.id];
  st.state = "loading"; renderStatus();
  const t0 = Date.now();
  const ctx = { tab: null, cancelled: false };
  let timer;
  const cap = new Promise(r => { timer = setTimeout(() => r("timeout"), SITE_MAX); });
  try {
    const out = await Promise.race([searchSiteWork(site, query, windowId, ctx), cap, run.stopSignal.then(() => "stopped")]);
    if (out === "timeout") {
      ctx.cancelled = true;
      // keep whatever the page shows right now instead of losing the site
      const partial = ctx.tab ? await exec(ctx.tab, jawaExtract, [query, site.hints || null]).catch(() => null) : null;
      if (partial && partial.results && partial.results.length) {
        st.state = partial.status; st.count = partial.results.length; st.note = "Slow site: took what had loaded";
        addItems(site, partial.results);
      } else { st.state = "timeout"; st.note = "Site took too long. Click to open it yourself."; }
    } else if (out === "stopped") {
      ctx.cancelled = true; st.state = "skipped"; st.note = "Stopped";
    } else {
      st.state = out.status; st.note = out.note || ""; st.count = out.results.length;
      addItems(site, out.results);
    }
  } catch (e) {
    st.state = /timeout/i.test(e.message) ? "timeout" : "error";
    st.note = e.message.slice(0, 140);
  } finally {
    clearTimeout(timer);
    st.ms = Date.now() - t0;
    if (ctx.tab) chrome.tabs.remove(ctx.tab).catch(() => {});
    renderStatus(); scheduleRender();
  }
}

async function searchSiteWork(site, query, windowId, ctx) {
  const tab = await chrome.tabs.create({ windowId, url: siteUrl(site, query), active: false });
  ctx.tab = tab.id;
  await waitForLoad(tab.id, LOAD_TIMEOUT);
  if (ctx.cancelled) return { status: "skipped", results: [] };
  let res = await settleAndExtract(tab.id, query, site.hints, SETTLE_MAX / 2, ctx);
  // Slow or lazy pages: show the tab in the helper window and try once more.
  const p = res.probe || {};
  const unfinished = (res.status === "empty" && (p.len < 2000 || p.prices >= 5)) ||
                     (res.status === "ok" && res.results.length < 3 && p.prices > 10);
  if (!run.stopped && !ctx.cancelled && unfinished) {
    const again = await withVisibleTab(tab.id, () => settleAndExtract(tab.id, query, site.hints, SETTLE_MAX, ctx));
    if (again && (again.results.length > res.results.length || again.status === "blocked")) res = again;
  }
  return res;
}

function waitForLoad(tabId, timeout) {
  return new Promise(resolve => {
    let done = false;
    const finish = () => { if (done) return; done = true; chrome.tabs.onUpdated.removeListener(onUpd); clearTimeout(to); resolve(); };
    const onUpd = (id, info) => { if (id === tabId && info.status === "complete") finish(); };
    chrome.tabs.onUpdated.addListener(onUpd);
    chrome.tabs.get(tabId).then(t => { if (t.status === "complete" && t.url !== "about:blank") finish(); }).catch(finish);
    const to = setTimeout(finish, timeout); // extract whatever rendered
  });
}

async function exec(tabId, func, args = [], max = EXEC_MAX) {
  let t;
  const cap = new Promise((_, rej) => { t = setTimeout(() => rej(new Error("timeout: page script")), max); });
  try {
    const [r] = await Promise.race([chrome.scripting.executeScript({ target: { tabId }, func, args }), cap]);
    return r?.result;
  } finally { clearTimeout(t); }
}

// Scroll from the extension side. Waiting here (not inside the page) keeps
// working at full speed even though Chrome slows timers in background tabs.
async function scrollTab(tabId, ctx) {
  const h = await exec(tabId, () => Math.max(document.body.scrollHeight, document.documentElement.scrollHeight)).catch(() => 0);
  for (let y = 900; y < Math.min(h || 0, 8000) && !ctx?.cancelled; y += 900) {
    await exec(tabId, yy => window.scrollTo(0, yy), [y]).catch(() => {});
    await sleep(120);
  }
  await exec(tabId, () => window.scrollTo(0, 0)).catch(() => {});
}

// Wait until the page's price count stops changing, then extract.
async function settleAndExtract(tabId, query, hints, maxWait, ctx) {
  await scrollTab(tabId, ctx);
  let prev = null, p = null, stable = 0;
  const end = Date.now() + maxWait;
  while (Date.now() < end && !run.stopped && !ctx?.cancelled) {
    p = await exec(tabId, jawaProbe).catch(() => null);
    if (p?.bot) return { status: "blocked", results: [], probe: p, note: "Bot check shown. Open the site, pass it once, then rerun." };
    if (p && prev) {
      const same = p.prices === prev.prices && Math.abs(p.len - prev.len) < 200;
      // done when prices stop changing, or a full page has rendered with no prices
      if (same && (p.prices > 0 || (p.len >= 1500 && p.ready === "complete"))) { if (++stable >= 1) break; }
      else stable = 0;
    }
    prev = p;
    await sleep(700);
  }
  const res = await exec(tabId, jawaExtract, [query, hints || null]).catch(e => ({ status: "error", results: [], note: e.message }));
  return { ...(res || { status: "error", results: [], note: "No response from page" }), probe: p || {} };
}

// Only one tab can be the visible tab of the helper window at a time.
let visLock = Promise.resolve();
function withVisibleTab(tabId, fn) {
  const next = visLock.then(async () => {
    let t;
    const cap = new Promise(r => { t = setTimeout(() => r(null), SETTLE_MAX + 4000); });
    try {
      await chrome.tabs.update(tabId, { active: true });
      await sleep(400);
      return await Promise.race([fn(), cap]);
    } catch { return null; }
    finally { clearTimeout(t); }
  });
  visLock = next.catch(() => {});
  return next;
}

function finish() {
  if (!run) return;
  run.active = false; run.ended = Date.now();
  $("#goBtn").disabled = false; $("#stopBtn").hidden = true;
  $("#csvBtn").disabled = $("#copyBtn").disabled = !run.items.length;
  tickProgress(); renderStatus(); renderAll(); saveHistory();
}

function tickProgress() {
  if (!run) return;
  const n = run.sites.length, sec = Math.round(((run.ended || Date.now()) - run.started) / 1000);
  $("#pfill").style.width = (100 * run.done / n) + "%";
  const withStock = Object.values(run.status).filter(s => s.count > 0).length;
  $("#ptext").textContent = run.active
    ? `${run.stopped ? "Stopping..." : "Searching"} ${run.done} / ${n} sites · ${run.items.length} listings · ${sec}s`
    : `Done: ${n} sites in ${sec}s · ${withStock} had matches · ${run.items.length} listings`;
}

// ------------------------------------------------------------------ enrichment
const RX = {
  laptop: /\b(laptop|notebook|macbook|chromebook)\b/i,
  pc: /\b(gaming (pc|computer|desktop|rig)|desktop( computer| pc)?|tower|pre-?built|workstation|full (pc|build|system)|custom (pc|build)|computer system|pc build|complete (pc|build|system))\b/i,
  gpuWords: /\b(graphics card|video card|gpu only)\b/i,
  // "Desktop Computer PC GPU" with no CPU or RAM named is a card, not a PC
  cardOnly: t => /\bgpu\b/i.test(t) && !/\b(ryzen|intel|core ?i[3579]|i[3579]-?\d{4,5}|cpu|processor|ddr[45]|\d+\s?gb (ram|memory)|ssd|nvme)\b/i.test(t),
  // VRAM each GPU actually ships with; a title naming other sizes is mislabeled
  // (an "RX 7900 XTX 20GB" is really a 7900 XT)
  vram: [[/\b7900\s?xtx\b/i, [24]], [/\b7900\s?xt\b/i, [20]], [/\b7900\s?gre\b/i, [16]], [/\b7800\s?xt\b/i, [16]], [/\b7700\s?xt\b/i, [12]],
    [/\b9070\s?xt\b/i, [16]], [/\b5090\b/, [32]], [/\b5080\b/, [16]], [/\b5070\s?ti\b/i, [16]], [/\b5070\b/, [12]],
    [/\b4090\b/, [24]], [/\b4080\b/, [16]], [/\b4070\s?ti\s?super\b/i, [16]], [/\b4070\s?ti\b/i, [12]], [/\b4070\b/, [12]],
    [/\b4060\s?ti\b/i, [8, 16]], [/\b3090\b/, [24]], [/\b3080\s?ti\b/i, [12]], [/\b3080\b/, [10, 12]]],
  vramMismatch(query, t) {
    const rule = this.vram.find(([re]) => re.test(query));
    if (!rule) return false;
    const sizes = (t.match(/\b(\d{1,2})\s?gb\b/gi) || []).map(s => parseInt(s, 10)).filter(n => n >= 6 && n <= 32);
    return sizes.length > 0 && !sizes.some(n => rule[1].includes(n));
  },
  accessory: /\b(water ?block|backplate|bracket|riser|cable|replacement fan|fan replacement|thermal pads?|box only|empty box|shroud|sticker|keychain|support stand|sag|holder|mount|heatsink only|cooler only|anti-?sag)\b/i,
  // listings that cover many models ("2700X 3700X 5700X 5800X") price the cheapest variant
  multiModel: t => {
    const cpus = new Set((t.match(/\b\d{4}(x3d|xt|x|ge|g|kf|k|f)\b/gi) || []).map(s => s.toLowerCase()));
    const gpus = new Set((t.match(/\b(rtx|gtx|rx)\s?\d{3,4}\b/gi) || []).map(s => s.toLowerCase().replace(/\s/g, "")));
    return cpus.size >= 3 || gpus.size >= 3 || /\b(choose|select|pick) (your|a|model|option)|\bmultiple (models|options)\b/i.test(t);
  },
  risk: /\b(for parts|not working|broken|as[- ]is|untested|artifact(s|ing)?|no display|damaged|read desc(ription)?|repair|faulty|dead|defective|bad (dp|displayport|hdmi|port|fan|vram|memory)|no (video|output|post))\b/i,
  refurb: /\b(refurb(ished)?|renewed|restored|recertified)\b/i,
  openbox: /\bopen[- ]?box\b/i,
  used: /\b(used|pre-?owned|preowned|like new|lightly used)\b/i,
  sealed: /\b(brand new|sealed|new in box|nib|bnib)\b/i,
};
const BASE_COND = { local: "Used", used: "Used", retail: "New", builder: "New", outlet: "Open box", deals: "New", comp: "Used" };

function addItems(site, results) {
  for (const r of results) {
    const t = r.title || "";
    if (site.group !== "comp" && site.group !== "deals" && isSearchPageUrl(r.url)) continue;   // not a real listing
    const type = RX.laptop.test(t) ? "Laptop" : (RX.pc.test(t) && !RX.gpuWords.test(t) && !RX.cardOnly(t)) ? "PC" : "Part";
    let cond = BASE_COND[site.group] || "Used";
    if (RX.refurb.test(t) || /refurb|renewed/.test(site.id)) cond = "Refurb";
    else if (RX.openbox.test(t)) cond = "Open box";
    else if (RX.used.test(t)) cond = "Used";
    else if (RX.sealed.test(t) && cond === "Used") cond = "New";
    run.items.push({
      id: site.id + ":" + run.items.length, site: site.id, siteName: site.name, group: site.group,
      title: t, url: r.url, price: r.price, shipping: r.shipping,
      total: r.price == null ? null : r.price + (r.shipping || 0),
      location: r.location || "", type, cond,
      risk: RX.risk.test(t), accessory: RX.accessory.test(t), multi: RX.multiModel(t), comp: site.group === "comp",
      mismatch: type === "Part" && RX.vramMismatch(run.query, t),
    });
  }
}

// Market price: eBay sold median per type when available, else median of
// all live listings of that type. Deal score = how far below market.
function computeMarket() {
  const out = {};
  for (const type of ["Part", "PC", "Laptop"]) {
    const clean = run.items.filter(i => i.type === type && i.total != null && !i.risk && !i.accessory && !i.multi && !i.mismatch);
    const sold = clean.filter(i => i.site === "ebay_sold").map(i => i.total);
    const live = clean.filter(i => !i.comp).map(i => i.total);
    const jawa = clean.filter(i => i.site === "jawa").map(i => i.total);
    let ref = sold.length >= 3 ? median(sold) : median(live);
    out[type] = { ref, source: sold.length >= 3 ? `eBay sold median of ${sold.length}` : `median of ${live.length} live listings`,
      soldMedian: median(sold), soldN: sold.length, liveMedian: median(live), jawaMedian: median(jawa),
      jawaMin: jawa.length ? Math.min(...jawa) : null, jawaN: jawa.length };
  }
  for (const i of run.items) {
    const m = out[i.type]?.ref;
    // Shopping aggregators (Google, Bing) surface stale, sponsored and mislabeled prices,
    // so they need to be closer to market to count as real
    // anything over half off market is almost always a mislabeled or bait listing;
    // it stays visible when "Hide accessories and odd prices" is unchecked
    const floor = i.group === "deals" ? 0.6 : 0.5;
    i.odd = i.accessory || i.multi || i.mismatch || (m && i.total != null && i.total < m * floor);
    if (m && i.total != null) {
      i.vsMarket = (i.total - m) / m;
      i.score = i.comp ? 0 : Math.max(0, Math.min(100, Math.round(-i.vsMarket * 250)));
    } else { i.vsMarket = null; i.score = 0; }
    if (i.risk || i.odd) i.score = Math.round(i.score * 0.3);
  }
  run.market = out;
}

// ------------------------------------------------------------------ render
let renderPending = false;
function scheduleRender() { if (!renderPending) { renderPending = true; setTimeout(() => { renderPending = false; renderAll(); }, 400); } }
function renderAll() { if (!run) return; computeMarket(); renderKpis(); renderFilters(); renderRows(); renderBySite(); }

const STATE_LABEL = { queued: "queued", loading: "searching", ok: "", noprice: "no prices", empty: "none", login: "sign in", blocked: "bot check", error: "error", timeout: "too slow", skipped: "skipped" };
function renderStatus() {
  const groups = Object.keys(GROUPS);
  let sites = run.sites.slice().sort((a, b) => groups.indexOf(a.group) - groups.indexOf(b.group));
  // after the run, fold "no match" sites into one toggle so hits stand out
  const quiet = s => run.status[s.id].state === "empty";
  const nQuiet = run.active ? 0 : sites.filter(quiet).length;
  if (nQuiet && !view.showQuiet) sites = sites.filter(s => !quiet(s));
  const fold = nQuiet ? `<div class="st s-empty fold" data-fold="1" title="Sites that loaded fine but had no matching listings">
      <span class="dot"></span><span class="nm">${view.showQuiet ? "Hide" : "Show"} ${nQuiet} sites with no matches</span><span class="ct">${view.showQuiet ? "−" : "+"}</span></div>` : "";
  $("#statusGrid").innerHTML = fold + sites.map(s => {
    const st = run.status[s.id];
    const right = st.state === "ok" || st.state === "noprice" ? st.count : STATE_LABEL[st.state];
    const tip = `${s.name} · ${GROUPS[s.group].label}${st.note ? " · " + st.note : ""}${st.ms ? ` · ${(st.ms / 1000).toFixed(1)}s` : ""}\nClick to open this search`;
    return `<div class="st s-${st.state}" style="--g:${GROUPS[s.group].color}" data-site="${s.id}" title="${esc(tip)}">
      <span class="dot"></span><span class="nm">${esc(s.name)}</span><span class="ct">${esc(right)}</span></div>`;
  }).join("");
  $("#statusGrid").onclick = e => {
    const el = e.target.closest(".st"); if (!el) return;
    if (el.dataset.fold) { view.showQuiet = !view.showQuiet; renderStatus(); return; }
    chrome.tabs.create({ url: siteUrl(SITE[el.dataset.site], run.query) });
  };
}

function renderKpis() {
  const live = run.items.filter(i => !i.comp && i.total != null && !i.risk && !i.odd);
  const parts = live.filter(i => i.type === "Part"), pcs = live.filter(i => i.type === "PC");
  const mainType = pcs.length > parts.length ? "PC" : "Part";
  const pool = mainType === "PC" ? pcs : parts;
  const m = run.market[mainType] || {};
  const best = pool.slice().sort((a, b) => a.total - b.total)[0];
  const sitesWith = Object.values(run.status).filter(s => s.count > 0).length;
  const spread = m.jawaMedian && best ? m.jawaMedian - best.total : null;
  const k = [
    { n: run.items.filter(i => !i.comp).length, l: "listings found", s: `${sitesWith} of ${run.sites.length} sites had matches` },
    { n: best ? usd(best.total) : "n/a", l: `lowest ${mainType === "PC" ? "PC" : "part"} price`, s: best ? best.siteName + (best.location ? " · " + best.location : "") : "", hl: true },
    { n: usd(m.ref), l: "market price", s: m.ref ? m.source : "not enough data" },
    { n: usd(m.soldMedian), l: "eBay sold median", s: m.soldN ? `${m.soldN} recent sales` : "eBay sold not searched or empty" },
    { n: m.jawaN ? usd(m.jawaMedian) : "none listed", l: "Jawa median today", s: m.jawaN ? `${m.jawaN} listings, lowest ${usd(m.jawaMin)}` : "Jawa has no supply for this" },
    { n: spread != null ? usd(spread) : "n/a", l: "sourcing spread", s: spread != null ? "Jawa median minus lowest outside price" : "needs Jawa listings to compare", hl: spread > 0 },
  ];
  $("#kpis").innerHTML = k.map(x => `<div class="kpi ${x.hl ? "hl" : ""}"><div class="n">${esc(x.n)}</div><div class="l">${esc(x.l)}</div><div class="s" title="${esc(x.s)}">${esc(x.s)}</div></div>`).join("");
}

function renderFilters() {
  const count = (k, v) => run.items.filter(i => i[k] === v && !i.comp).length;
  const types = ["Part", "PC", "Laptop"].filter(t => count("type", t));
  const conds = ["New", "Used", "Refurb", "Open box"].filter(c => count("cond", c));
  const groups = Object.keys(GROUPS).filter(g => run.items.some(i => i.group === g));
  // new values default to on; values the user switched off stay off
  view.seen ||= new Set();
  conds.forEach(c => { if (!view.seen.has("c:" + c)) { view.cond.add(c); view.seen.add("c:" + c); } });
  groups.forEach(g => { if (!view.seen.has("g:" + g)) { view.group.add(g); view.seen.add("g:" + g); } });
  const tog = (set, val, label, color) => `<button class="tog ${set.has(val) ? "on" : ""}" data-v="${esc(val)}" ${color ? `style="--c:${color}"` : ""}>${esc(label)}</button>`;
  $("#fType").innerHTML = types.map(t => tog(view.type, t, `${t} ${count("type", t)}`)).join("");
  $("#fCond").innerHTML = conds.map(c => tog(view.cond, c, `${c} ${count("cond", c)}`)).join("");
  $("#fGroup").innerHTML = groups.map(g => tog(view.group, g, GROUPS[g].label, GROUPS[g].color)).join("");
  const bind = (sel, set) => $(sel).onclick = e => {
    const b = e.target.closest(".tog"); if (!b) return;
    set.has(b.dataset.v) ? set.delete(b.dataset.v) : set.add(b.dataset.v);
    renderFilters(); renderRows();
  };
  bind("#fType", view.type); bind("#fCond", view.cond); bind("#fGroup", view.group);
}

function filtered() {
  const max = parseFloat($("#fMax").value), txt = $("#fText").value.trim().toLowerCase();
  return run.items.filter(i =>
    view.type.has(i.type) && view.cond.has(i.cond) && view.group.has(i.group) &&
    !($("#fHideRisk").checked && i.risk) && !($("#fHideOdd").checked && i.odd) &&
    !(max && i.total != null && i.total > max) &&
    (!txt || (i.title + " " + i.siteName + " " + i.location).toLowerCase().includes(txt)));
}

// listings already sent to the recruit pipeline (by URL without query)
let recruited = new Set();
async function loadRecruited() {
  const p = await getPipeline();
  const n = Object.keys(p).length; const pc = document.getElementById("pipeCount"); if (pc) pc.textContent = n ? n : "";
  recruited = new Set(Object.values(p).flatMap(l => l.listings.map(x => (x.url || "").split("?")[0])));
}
loadRecruited();
chrome.storage.onChanged.addListener(ch => { if (ch.pipeline) loadRecruited().then(() => run && renderRows()); });

document.addEventListener("click", async e => {
  const b = e.target.closest("button.act"); if (!b || !run) return;
  const item = run.items.find(x => x.id === b.dataset.id); if (!item) return;
  if (b.dataset.act === "kit") {
    chrome.tabs.create({ url: chrome.runtime.getURL("listing.html") + "?url=" + encodeURIComponent(item.url) });
    return;
  }
  if (b.classList.contains("done")) { chrome.tabs.create({ url: chrome.runtime.getURL("pipeline.html") }); return; }
  b.disabled = true; b.textContent = "Adding...";
  const key = await addListingToPipeline({ ...item, category: item.type === "PC" ? "Gaming PC" : "" },
    { query: run.query, local: !!item.location || item.group === "local" });
  recruited.add(item.url.split("?")[0]);
  b.textContent = "Finding seller..."; renderRows();
  toast("Added to recruit pipeline. Looking up the seller in the background.");
  enrichLead(key).then(() => toast("Seller details saved to your pipeline."));
});

function renderRows() {
  if (!run) return;
  const k = view.sort, d = view.dir;
  const rows = filtered().sort((a, b) => {
    if (k === "site") return d * a.siteName.localeCompare(b.siteName);
    const av = a[k] ?? (d > 0 ? Infinity : -Infinity), bv = b[k] ?? (d > 0 ? Infinity : -Infinity);
    return d * (av - bv) || (a.total ?? 1e9) - (b.total ?? 1e9);
  });
  const col = s => s >= 60 ? "var(--good)" : s >= 25 ? "var(--ok)" : "#6e7681";
  $("#rows").innerHTML = rows.slice(0, 400).map(i => {
    const g = GROUPS[i.group];
    const vs = i.vsMarket == null ? "" : i.comp ? "price check" : (i.vsMarket <= 0 ? `${Math.round(-i.vsMarket * 100)}% below market` : `${Math.round(i.vsMarket * 100)}% above market`);
    return `<tr>
      <td class="score"><b style="color:${col(i.score)}">${i.comp ? "comp" : i.score}</b>
        <div class="sbar"><i style="width:${i.comp ? 0 : i.score}%;background:${col(i.score)}"></i></div><div class="vs">${esc(vs)}</div></td>
      <td class="ttl"><a href="${esc(i.url)}" target="_blank" rel="noopener">${esc(i.title)}</a><div>
        <span class="pill p-${i.type}">${i.type}</span><span class="pill p-cond">${esc(i.cond)}</span>
        ${i.location ? `<span class="pill p-loc">${esc(i.location)}</span>` : ""}
        ${i.risk ? `<span class="pill p-risk">risky wording</span>` : ""}${i.odd ? `<span class="pill p-odd">${i.accessory ? "accessory" : i.multi ? "multi-model listing" : i.mismatch ? "spec mismatch (wrong VRAM for this model)" : "odd price"}</span>` : ""}
      </div></td>
      <td><span class="pill p-site" style="--c:${g.color}">${esc(i.siteName)}</span>
        ${i.comp || i.group === "retail" || i.group === "deals" ? "" : `<div class="acts">
          <button class="act ${recruited.has(i.url.split("?")[0]) ? "done" : ""}" data-act="recruit" data-id="${esc(i.id)}" title="Add this seller to your recruit pipeline">${recruited.has(i.url.split("?")[0]) ? "In pipeline" : "+ Recruit"}</button>
          <button class="act" data-act="kit" data-id="${esc(i.id)}" title="Turn this listing into a Jawa-ready listing">Listing kit</button></div>`}</td>
      <td class="num"><b>${i.total == null ? "see listing" : usd(i.total)}</b>
        ${i.price != null ? `<div class="ship">${i.shipping ? `${usd(i.price)} + ${usd(i.shipping)} ship` : i.shipping === 0 ? "free shipping" : "shipping n/a"}</div>` : ""}</td>
    </tr>`;
  }).join("") || `<tr><td colspan="4" class="note">${run.active ? "Results will appear here as sites finish..." : "No listings match these filters."}</td></tr>`;
  const hidden = run.items.length - rows.length;
  $("#rowNote").textContent = `${rows.length} shown${hidden ? `, ${hidden} hidden by filters` : ""}. Deal score compares total price (with shipping) to the market price; 40% or more below market scores 100.`;
}

function renderBySite() {
  const rows = run.sites.map(s => {
    const items = run.items.filter(i => i.site === s.id && i.total != null && !i.risk && !i.odd);
    return { s, n: run.status[s.id].count, min: items.length ? Math.min(...items.map(i => i.total)) : null, med: median(items.map(i => i.total)), st: run.status[s.id].state };
  }).filter(r => r.n > 0).sort((a, b) => b.n - a.n);
  const maxN = Math.max(1, ...rows.map(r => r.n));
  if (!rows.length) { $("#bySiteBody").innerHTML = `<p class="note">${run.active ? "Sites with listings will appear here." : "No site had matching listings."}</p>`; return; }
  $("#bySiteBody").innerHTML = `<div class="siteRow siteHead"><span>Site</span><span>Listings found</span><span class="num">Lowest</span><span class="num hide-sm">Median</span></div>` +
    rows.map(r => `<div class="siteRow"><span><span class="pill p-site" style="--c:${GROUPS[r.s.group].color}">${esc(r.s.name)}</span></span>
      <span class="bars" title="${r.n} listings · ${esc(r.st)}"><i style="width:${100 * r.n / maxN}%;background:${GROUPS[r.s.group].color}"></i></span>
      <span class="num">${usd(r.min)}</span><span class="num hide-sm">${usd(r.med)}</span></div>`).join("");
}

// ------------------------------------------------------------------ sites picker
function openSitePicker() {
  const on = new Set(settings.enabled);
  $("#sitePicker").innerHTML = Object.entries(GROUPS).map(([g, meta]) => {
    const list = SITES.filter(s => s.group === g);
    const all = list.every(s => on.has(s.id));
    return `<div class="pgroup"><h4><input type="checkbox" data-group="${g}" ${all ? "checked" : ""}>
      <span class="pill p-site" style="--c:${meta.color}">${esc(meta.label)}</span></h4><div class="sitesList">` +
      list.map(s => `<label><input type="checkbox" data-site="${s.id}" ${on.has(s.id) ? "checked" : ""}>${esc(s.name)}${s.login ? ' <span class="note">(sign in)</span>' : ""}</label>`).join("") +
      `</div></div>`;
  }).join("");
  const sync = () => saveSettings({ enabled: Array.from(document.querySelectorAll("#sitePicker [data-site]:checked")).map(x => x.dataset.site) });
  $("#sitePicker").onchange = e => {
    if (e.target.dataset.group) document.querySelectorAll(`#sitePicker [data-site]`).forEach(cb => { if (SITE[cb.dataset.site].group === e.target.dataset.group) cb.checked = e.target.checked; });
    sync();
  };
  $("#allSites").onclick = () => { document.querySelectorAll("#sitePicker input").forEach(c => c.checked = true); sync(); };
  $("#noSites").onclick = () => { document.querySelectorAll("#sitePicker input").forEach(c => c.checked = false); sync(); };
  $("#sitesDlg").showModal();
}

// ------------------------------------------------------------------ history, export
async function saveHistory() {
  if (!run.items.length) return;
  const h = await store.get("history", []);
  const m = run.market.Part?.ref || run.market.PC?.ref;
  const entry = { query: run.query, at: Date.now(), n: run.items.length, market: m,
    lowest: Math.min(...run.items.filter(i => !i.comp && i.total != null && !i.risk && !i.odd).map(i => i.total)),
    items: run.items.slice(0, 600), status: run.status, siteIds: run.sites.map(s => s.id) };
  await store.set("history", [entry, ...h.filter(x => x.query.toLowerCase() !== run.query.toLowerCase())].slice(0, 15));
}

async function openHistory() {
  const h = await store.get("history", []);
  $("#histBody").innerHTML = h.length ? h.map((e, i) => `<div class="hrow"><b>${esc(e.query)}</b>
    <span class="note">${new Date(e.at).toLocaleString()} · ${e.n} listings · low ${usd(e.lowest)}</span>
    <button type="button" class="ghost small" data-i="${i}">Open</button></div>`).join("") : `<p class="note">No searches yet.</p>`;
  $("#histBody").onclick = e => {
    const i = e.target.dataset.i; if (i == null) return;
    const x = h[+i];
    run = { query: x.query, active: false, started: x.at, ended: x.at, done: x.siteIds.length, items: x.items, status: x.status,
      sites: x.siteIds.map(id => SITE[id]).filter(Boolean) };
    $("#q").value = x.query;
    $("#empty").hidden = true;
    ["#statusWrap", "#kpis", "#resultsWrap"].forEach(id => $(id).hidden = false);
    $("#progressWrap").hidden = false;
    $("#ptext").textContent = `Saved search from ${new Date(x.at).toLocaleString()}. Run it again for fresh listings.`;
    $("#pfill").style.width = "100%";
    $("#csvBtn").disabled = $("#copyBtn").disabled = false;
    renderStatus(); renderAll();
    $("#histDlg").close();
  };
  $("#histDlg").showModal();
}

function exportCsv() {
  const cols = ["score", "vsMarket", "siteName", "group", "type", "cond", "title", "price", "shipping", "total", "location", "risk", "odd", "url"];
  const q = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [cols.join(",")].concat(filtered().map(i => cols.map(c => q(c === "vsMarket" && i[c] != null ? (i[c] * 100).toFixed(1) + "%" : i[c])).join(",")));
  const blob = new Blob([lines.join("\n")], { type: "text/csv" });
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `part-finder_${run.query.replace(/\W+/g, "-")}.csv` });
  a.click(); URL.revokeObjectURL(a.href);
}

async function copySummary() {
  const live = run.items.filter(i => !i.comp && i.total != null && !i.risk && !i.odd).sort((a, b) => b.score - a.score || a.total - b.total);
  const m = run.market[live[0]?.type || "Part"] || {};
  const lines = [
    `Part Finder: "${run.query}" (${new Date(run.started).toLocaleDateString()})`,
    `${run.items.filter(i => !i.comp).length} listings across ${Object.values(run.status).filter(s => s.count).length} sites. Market ${usd(m.ref)} (${m.source || "n/a"}). Jawa median ${m.jawaN ? usd(m.jawaMedian) : "none listed"}.`,
    `Top deals:`,
    ...live.slice(0, 5).map((i, n) => `${n + 1}. ${usd(i.total)} at ${i.siteName}${i.location ? " (" + i.location + ")" : ""}: ${i.title.slice(0, 80)} ${i.url}`),
  ];
  await navigator.clipboard.writeText(lines.join("\n"));
  toast("Summary copied");
}

