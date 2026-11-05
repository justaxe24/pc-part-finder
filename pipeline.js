/* Recruit pipeline: sellers found by Part Finder, scored by how much supply
   they could bring to Jawa, tracked from first message to onboarded. */

const $ = s => document.querySelector(s);
let P = {};                       // pipeline object keyed by lead key
let templates = [];
const view = { stage: new Set(STAGES.map(s => s.id).filter(s => s !== "passed")), tier: new Set(["Hot", "Warm", "Cold"]), plat: null };
const busy = new Set();           // lead keys being looked up right now

(async function init() {
  templates = await getTemplates();
  P = await getPipeline();
  render();
  chrome.storage.onChanged.addListener(async ch => { if (ch.pipeline) { P = ch.pipeline.newValue || {}; render(); } });

  $("#addForm").onsubmit = async e => {
    e.preventDefault();
    const url = $("#addUrl").value.trim();
    if (!/^https?:\/\//.test(url)) { toast("Paste a full listing URL starting with https://"); return; }
    $("#addUrl").value = "";
    const key = await addListingToPipeline({ url, title: "Looking up listing...", price: null }, {});
    runEnrich([key]);
  };
  $("#enrichBtn").onclick = () => runEnrich(Object.values(P).filter(l => l.enrichState !== "done").map(l => l.key));
  $("#csvBtn").onclick = exportCsv;
  $("#tplBtn").onclick = openTemplates;
  $("#fText").oninput = renderLeads;
  $("#fDue").onchange = renderLeads;

  // context menu "add seller" lands here with ?add=<url>
  const add = new URLSearchParams(location.search).get("add");
  if (add) {
    history.replaceState(null, "", "pipeline.html");
    const key = await addListingToPipeline({ url: add, title: "Looking up listing...", price: null }, {});
    runEnrich([key]);
  }
})();

async function runEnrich(keys) {
  keys = keys.filter(k => !busy.has(k));
  if (!keys.length) { toast("Nothing to look up"); return; }
  toast(`Looking up ${keys.length} seller${keys.length > 1 ? "s" : ""}...`);
  for (const k of keys) {
    busy.add(k); renderLeads();
    try { await enrichLead(k); } finally { busy.delete(k); }
    P = await getPipeline(); render();
  }
}

function update(key, patch) {
  return withLock(async () => {
    const p = await getPipeline();
    const l = p[key]; if (!l) return;
    if (patch.stage && patch.stage !== l.stage) (l.history ||= []).push({ at: Date.now(), stage: patch.stage });
    Object.assign(l, patch);
    Object.assign(l, scoreLead(l));
    p[key] = l; await savePipeline(p);
  });
}

// ------------------------------------------------------------ render
function render() { renderKpis(); renderFunnel(); renderFilters(); renderLeads(); }

function renderKpis() {
  const leads = Object.values(P);
  const by = id => leads.filter(l => l.stage === id).length;
  const reached = leads.filter(l => (l.history || []).some(h => h.stage !== "new")).length;
  const replied = leads.filter(l => (l.history || []).some(h => h.stage === "replied" || h.stage === "onboarded")).length;
  const hot = leads.filter(l => l.tier === "Hot" && l.stage !== "passed").length;
  const invOnboarded = leads.filter(l => l.stage === "onboarded").reduce((a, l) => a + (l.inventory?.pcCount || l.listings.length), 0);
  const invOpen = leads.filter(l => !["passed", "onboarded"].includes(l.stage)).reduce((a, l) => a + (l.inventory?.pcCount || l.listings.length), 0);
  const due = leads.filter(isDue).length;
  const k = [
    { n: leads.length, l: "sellers in pipeline", s: `${hot} hot, ${by("new")} not contacted yet` },
    { n: reached, l: "messaged", s: due ? `${due} follow up${due > 1 ? "s" : ""} due` : "no follow ups due", hl: due > 0 },
    { n: reached ? Math.round(100 * replied / reached) + "%" : "n/a", l: "reply rate", s: `${replied} of ${reached} replied` },
    { n: by("onboarded"), l: "onboarded to Jawa", s: reached ? `${Math.round(100 * by("onboarded") / reached)}% of messaged` : "" , hl: by("onboarded") > 0 },
    { n: invOpen, l: "PC items in open pipeline", s: "supply these sellers list today" },
    { n: invOnboarded, l: "PC items brought to Jawa", s: "listed by onboarded sellers", hl: invOnboarded > 0 },
  ];
  $("#kpis").innerHTML = k.map(x => `<div class="kpi ${x.hl ? "hl" : ""}"><div class="n">${esc(x.n)}</div><div class="l">${esc(x.l)}</div><div class="s">${esc(x.s)}</div></div>`).join("");
}

function renderFunnel() {
  const leads = Object.values(P);
  const total = leads.length || 1;
  $("#funnel").innerHTML = STAGES.map(s => {
    const n = leads.filter(l => l.stage === s.id).length;
    if (!n) return "";
    return `<div style="flex:${n};background:${s.color}" data-stage="${s.id}" title="${s.label}: ${n}"><span>${esc(s.label)} ${n}</span></div>`;
  }).join("") || `<div style="flex:1;background:transparent;color:var(--mute)"><span>Pipeline is empty</span></div>`;
  $("#funnel").onclick = e => {
    const d = e.target.closest("[data-stage]"); if (!d) return;
    view.stage = new Set([d.dataset.stage]); renderFilters(); renderLeads();
  };
}

function renderFilters() {
  const leads = Object.values(P);
  const tog = (on, v, label, color) => `<button class="tog ${on ? "on" : ""}" data-v="${esc(v)}" ${color ? `style="--c:${color}"` : ""}>${esc(label)}</button>`;
  $("#fStage").innerHTML = STAGES.map(s => tog(view.stage.has(s.id), s.id, `${s.label} ${leads.filter(l => l.stage === s.id).length}`, s.color)).join("");
  $("#fTier").innerHTML = ["Hot", "Warm", "Cold"].map(t => tog(view.tier.has(t), t, `${t} ${leads.filter(l => l.tier === t).length}`, t === "Hot" ? "#00e08a" : t === "Warm" ? "#d29922" : "#8b949e")).join("");
  const plats = [...new Set(leads.map(l => platformName(l.seller.platform || hostOf(l.listings[0]?.url))))];
  view.plat ||= new Set(plats); plats.forEach(p => { if (!view.seenPlat?.has(p)) { view.plat.add(p); (view.seenPlat ||= new Set()).add(p); } });
  $("#fPlat").innerHTML = plats.map(p => tog(view.plat.has(p), p, p, "#58a6ff")).join("");
  const bind = (sel, set) => $(sel).onclick = e => { const b = e.target.closest(".tog"); if (!b) return; set.has(b.dataset.v) ? set.delete(b.dataset.v) : set.add(b.dataset.v); renderFilters(); renderLeads(); };
  bind("#fStage", view.stage); bind("#fTier", view.tier); bind("#fPlat", view.plat);
}

function isDue(l) {
  if (!l.followUp || ["onboarded", "passed"].includes(l.stage)) return false;
  return new Date(l.followUp + "T23:59:59") <= new Date();
}

function renderLeads() {
  const txt = $("#fText").value.trim().toLowerCase();
  const dueOnly = $("#fDue").checked;
  const leads = Object.values(P).filter(l =>
    view.stage.has(l.stage) && view.tier.has(l.tier || "Cold") &&
    (!view.plat || view.plat.has(platformName(l.seller.platform || hostOf(l.listings[0]?.url)))) &&
    (!dueOnly || isDue(l)) &&
    (!txt || JSON.stringify([l.seller.name, l.notes, l.listings.map(x => x.title)]).toLowerCase().includes(txt))
  ).sort((a, b) => (isDue(b) - isDue(a)) || (b.score || 0) - (a.score || 0) || b.createdAt - a.createdAt);

  $("#emptyLeads").hidden = Object.keys(P).length > 0;
  $("#leads").innerHTML = leads.map(leadHtml).join("") ||
    (Object.keys(P).length ? `<p class="note" style="padding:10px">No sellers match these filters.</p>` : "");
}

function leadHtml(l) {
  const s = l.seller || {};
  const plat = platformName(s.platform || hostOf(l.listings[0]?.url));
  const name = s.name || (l.enrichState === "pending" ? "Seller not looked up yet" : "Unknown seller");
  const stage = STAGES.find(x => x.id === l.stage) || STAGES[0];
  const status = busy.has(l.key) ? `<div class="enriching">Looking up seller and inventory...</div>` :
    l.enrichState === "error" ? `<div class="errline">${esc(l.enrichError)} <button class="act" data-a="retry">Retry</button></div>` :
    l.enrichState === "pending" ? `<div class="errline">Not looked up yet <button class="act" data-a="retry">Look up</button></div>` : "";
  const inv = l.inventory;
  const invLine = inv ? `<div class="inv">Inventory scan: ${inv.pcCount} PC items on their page${inv.itemCount ? ` (of ${inv.itemCount} total)` : ""}${inv.pcSamples?.length ? `, e.g. ${esc(inv.pcSamples.slice(0, 2).map(t => t.slice(0, 40)).join("; "))}` : ""}</div>` : "";
  const last = (l.history || []).slice(-1)[0];
  return `<div class="lead" data-key="${esc(l.key)}">
    <div class="tierBox"><b style="color:${l.tier === "Hot" ? "var(--accent2)" : l.tier === "Warm" ? "var(--ok)" : "var(--mute)"}">${l.score || 0}</b>
      <div class="sbar"><i style="width:${l.score || 0}%;background:${l.tier === "Hot" ? "var(--accent)" : l.tier === "Warm" ? "var(--ok)" : "#6e7681"}"></i></div>
      <span class="tier t-${l.tier || "Cold"}">${l.tier || "Cold"}</span></div>
    <div>
      <div class="sname">${s.profileUrl ? `<a href="${esc(s.profileUrl)}" target="_blank" rel="noopener">${esc(name)}</a>` : esc(name)}</div>
      <div class="smeta"><span class="pill p-plat">${esc(plat)}</span>${s.reputation ? esc(s.reputation) + " · " : ""}${s.joined ? esc(s.joined) : ""}${l.listings[0]?.location ? " · " + esc(l.listings[0].location) : ""}</div>
      <div class="why">${(l.why || []).map(w => `<span class="pill p-why">${esc(w)}</span>`).join("") || `<span class="note">No volume signals yet</span>`}</div>
      ${invLine}${status}
    </div>
    <div class="listingsCol"><div class="listings">${l.listings.slice(0, 4).map((x, i) => `<div class="lst">
        ${x.image ? `<img src="${esc(x.image)}" alt="" loading="lazy">` : `<span class="ph"></span>`}
        <div style="min-width:0"><a href="${esc(x.url)}" target="_blank" rel="noopener" title="${esc(x.title)}">${esc(x.title)}</a>
          <span class="kit">${esc(x.site || "")}${x.query ? " · from search " + esc(x.query) : ""} · <a href="#" data-a="kit" data-i="${i}" style="display:inline">Listing kit</a></span></div>
        <span class="lp">${usd(x.price)}</span></div>`).join("")}
      ${l.listings.length > 4 ? `<span class="note">+${l.listings.length - 4} more listings</span>` : ""}</div></div>
    <div class="ctl">
      <div class="row"><select data-a="stage">${STAGES.map(x => `<option value="${x.id}" ${x.id === l.stage ? "selected" : ""}>${x.label}</option>`).join("")}</select></div>
      <div class="row"><button class="btnMain" data-a="msg">Copy message</button><button class="ghost" data-a="open">Open listing</button></div>
      <div class="row"><label class="small" style="display:flex;gap:4px;align-items:center;flex:none">Follow up</label><input type="date" data-a="follow" value="${esc(l.followUp || "")}" class="${isDue(l) ? "due" : ""}"></div>
      <textarea class="notes" data-a="notes" placeholder="Notes">${esc(l.notes || "")}</textarea>
      <div class="smeta"><span class="stageDot" style="background:${stage.color}"></span>${esc(stage.label)}${last ? " since " + new Date(last.at).toLocaleDateString() : ""} · <a href="#" data-a="remove">remove</a></div>
    </div>
  </div>`;
}

// ------------------------------------------------------------ lead actions
document.addEventListener("change", async e => {
  const el = e.target.closest("[data-a]"); const card = e.target.closest(".lead"); if (!el || !card) return;
  const key = card.dataset.key;
  if (el.dataset.a === "stage") {
    const patch = { stage: el.value };
    // messaged: default the follow up to 3 days out
    if (el.value === "contacted" && !P[key].followUp) patch.followUp = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
    if (["onboarded", "passed"].includes(el.value)) patch.followUp = "";
    await update(key, patch);
  }
  if (el.dataset.a === "follow") await update(key, { followUp: el.value });
});
document.addEventListener("input", e => {
  const el = e.target.closest("textarea[data-a=notes]"); const card = e.target.closest(".lead"); if (!el || !card) return;
  clearTimeout(el._t); el._t = setTimeout(() => update(card.dataset.key, { notes: el.value }), 600);
});
document.addEventListener("click", async e => {
  const menu = document.querySelector(".msgMenu");
  if (menu && !e.target.closest(".msgMenu")) menu.remove();
  const el = e.target.closest("[data-a]"); const card = e.target.closest(".lead");
  if (!el || !card || el.tagName === "SELECT" || el.tagName === "TEXTAREA" || el.tagName === "INPUT") return;
  e.preventDefault();
  const key = card.dataset.key, l = P[key]; if (!l) return;
  const a = el.dataset.a;
  if (a === "open") chrome.tabs.create({ url: l.listings[0].url });
  if (a === "kit") chrome.tabs.create({ url: chrome.runtime.getURL("listing.html") + "?url=" + encodeURIComponent(l.listings[+el.dataset.i || 0].url) + "&lead=" + encodeURIComponent(key) });
  if (a === "retry") runEnrich([key]);
  if (a === "remove") await withLock(async () => { const p = await getPipeline(); delete p[key]; await savePipeline(p); });
  if (a === "msg") showMsgMenu(el, l);
});

function suggestTemplate(l) {
  const plat = platformName(l.seller.platform || "");
  if (plat === "Reddit") return "reddit";
  if ((l.inventory?.pcCount || 0) >= 4 || l.listings.length >= 2 || (l.why || []).includes("builds or flips PCs")) return "volume";
  return "local";
}

function showMsgMenu(anchor, l) {
  document.querySelector(".msgMenu")?.remove();
  const best = suggestTemplate(l);
  const m = document.createElement("div");
  m.className = "msgMenu";
  m.innerHTML = templates.map(t => `<button data-t="${esc(t.id)}">${t.id === best ? "★ " : ""}${esc(t.name)}</button>`).join("");
  const r = anchor.getBoundingClientRect();
  Object.assign(m.style, { left: Math.max(8, r.right + scrollX - 260) + "px", top: (r.bottom + scrollY + 4) + "px" });
  document.body.appendChild(m);
  m.onclick = async e => {
    const b = e.target.closest("button[data-t]"); if (!b) return;
    const t = templates.find(x => x.id === b.dataset.t);
    await navigator.clipboard.writeText(fillTemplate(t.body, l));
    m.remove();
    toast("Message copied. Paste it into the seller's chat on " + platformName(l.seller.platform || hostOf(l.listings[0].url)) + ".");
    if (l.stage === "new") {
      const go = confirmInline(anchor, "Mark as messaged?", () => update(l.key, { stage: "contacted", followUp: new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10) }));
    }
  };
}

// small inline confirm (no browser dialogs)
function confirmInline(anchor, text, onYes) {
  const box = document.createElement("div");
  box.className = "msgMenu";
  box.innerHTML = `<div class="small" style="padding:6px 10px">${esc(text)}</div><button data-y>Yes, mark messaged</button><button data-n>Not yet</button>`;
  const r = anchor.getBoundingClientRect();
  Object.assign(box.style, { left: Math.max(8, r.right + scrollX - 260) + "px", top: (r.bottom + scrollY + 4) + "px" });
  setTimeout(() => document.body.appendChild(box), 0);
  box.onclick = e => { if (e.target.closest("[data-y]")) onYes(); box.remove(); };
}

// ------------------------------------------------------------ templates & export
function openTemplates() {
  $("#tplBody").innerHTML = templates.map((t, i) => `<div class="tplItem"><input class="mini" data-i="${i}" data-f="name" value="${esc(t.name)}"><textarea data-i="${i}" data-f="body">${esc(t.body)}</textarea></div>`).join("");
  $("#tplReset").onclick = () => { templates = JSON.parse(JSON.stringify(DEFAULT_TEMPLATES)); openTemplates(); };
  $("#tplDlg").onclose = async () => {
    document.querySelectorAll("#tplBody [data-i]").forEach(el => { templates[+el.dataset.i][el.dataset.f] = el.value; });
    await store.set("templates", templates); toast("Templates saved");
  };
  if (!$("#tplDlg").open) $("#tplDlg").showModal();
}

function exportCsv() {
  const rows = Object.values(P).sort((a, b) => (b.score || 0) - (a.score || 0));
  const cols = ["score", "tier", "stage", "seller", "platform", "profile", "reputation", "joined", "pc_items_listed", "listings", "first_listing", "first_listing_price", "first_listing_url", "follow_up", "notes", "why"];
  const q = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [cols.join(",")].concat(rows.map(l => [l.score, l.tier, (STAGES.find(s => s.id === l.stage) || {}).label, l.seller.name, platformName(l.seller.platform || ""),
    l.seller.profileUrl, l.seller.reputation, l.seller.joined, l.inventory?.pcCount, l.listings.length, l.listings[0]?.title, l.listings[0]?.price,
    l.listings[0]?.url, l.followUp, l.notes, (l.why || []).join("; ")].map(q).join(",")));
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" })), download: "pc-part-finder-pipeline.csv" });
  a.click(); URL.revokeObjectURL(a.href);
}
