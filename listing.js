/* PC Part Finder listing kit: read any listing page and turn it into a Jawa-ready
   listing (title, category, condition, specs, description, price, photos). */

const $ = s => document.querySelector(s);
const CATS = ["Graphics card", "CPU", "Gaming PC", "Motherboard", "Memory", "Storage", "Power supply", "Monitor", "Console / handheld", "Other"];
const CONDS = ["New", "Open box", "Used, like new", "Used, good", "Used, fair", "For parts"];
const ACRONYMS = /^(RTX|GTX|RX|XT|XTX|GRE|TI|OC|SFF|GB|TB|GDDR\d+X?|DDR\d|NVME|SSD|HDD|PSU|AIO|RGB|ARGB|ATX|ITX|MATX|USB|HDMI|DP|PCIE|CPU|GPU|AMD|MSI|ASUS|EVGA|PNY|XFX|ZOTAC|ROG|TUF|NZXT|LED|WIFI|BT|PC|LGA|AM\d|FE|DLSS|W)$/i;

let item = null;
let photos = [];          // [{url, on}]
const params = new URLSearchParams(location.search);

(async function init() {
  $("#urlForm").onsubmit = e => {
    e.preventDefault();
    const u = $("#srcUrl").value.trim();
    if (!/^https?:\/\//.test(u)) { toast("Paste a full listing URL starting with https://"); return; }
    location.search = "?url=" + encodeURIComponent(u);
  };
  const url = params.get("url");
  if (!url) { $("#err").hidden = false; $("#err").innerHTML = `<h2>Turn any listing into a Jawa listing</h2><p>Paste a listing URL above, click <b>Listing kit</b> on a search result or in your recruit pipeline, or right click any listing page and choose <b>Build listing kit</b>.</p>`; return; }
  $("#srcUrl").value = url;
  $("#loading").hidden = false;
  try {
    item = await readListing(url);
  } catch (e) {
    $("#loading").hidden = true; $("#err").hidden = false;
    $("#err").innerHTML = `<h2>Couldn't read that listing</h2><p>${esc(e.message)}</p><p><a href="${esc(url)}" target="_blank" rel="noopener">Open the listing</a> to check it is still live and you are signed in, then reload this page.</p>`;
    return;
  }
  $("#loading").hidden = true; $("#kit").hidden = false;
  await build();
})();

// ------------------------------------------------------------ build kit
async function build() {
  document.title = "Listing kit: " + shortItem(item.title);
  // category & condition
  $("#kCat").innerHTML = CATS.map(c => `<option ${c === item.category ? "selected" : ""}>${c}</option>`).join("");
  if (!CATS.includes(item.category)) $("#kCat").value = "Other";
  $("#kCond").innerHTML = CONDS.map(c => `<option>${c}</option>`).join("");
  $("#kCond").value = mapCondition(item.condition, item.title + " " + item.description);

  // specs
  renderSpecs();
  $("#kTitle").value = jawaTitle();
  $("#titleNote").textContent = item.title !== $("#kTitle").value ? `Original: ${item.title}` : "";

  // description
  $("#kDesc").value = jawaDescription();

  // price
  $("#kPrice").value = item.price ? Math.round(item.price) : "";
  $("#kPrice").oninput = () => { updatePayout(); renderPriceContext(); };
  await renderPriceContext();
  updatePayout();

  // photos
  photos = (item.images || []).map(u => ({ url: u, on: true }));
  renderPhotos();
  $("#dlPhotos").onclick = downloadPhotos;

  // source
  const s = item.seller || {};
  $("#source").innerHTML = `
    <div class="sline"><a href="${esc(item.url)}" target="_blank" rel="noopener">${esc(item.title)}</a></div>
    <div class="sline note">${esc(platformName(item.host))} · asking ${usd(item.price)} · ${esc(item.condition || "")}${item.location ? " · " + esc(item.location) : ""}</div>
    <div class="sline">Seller: ${s.profileUrl ? `<a href="${esc(s.profileUrl)}" target="_blank" rel="noopener">${esc(s.name || s.id)}</a>` : esc(s.name || "unknown")}
      ${s.reputation ? `<span class="pill p-why">${esc(s.reputation)}</span>` : ""}${s.joined ? `<span class="pill p-why">${esc(s.joined)}</span>` : ""}</div>`;

  // copy & actions
  document.querySelectorAll("[data-copy]").forEach(b => b.onclick = () => copy(b.dataset.copy === "title" ? $("#kTitle").value : $("#kDesc").value, b.dataset.copy === "title" ? "Title copied" : "Description copied"));
  $("#copyAll").onclick = () => copy(fullListing(), "Full listing copied. Paste it into Jawa's listing form.");
  $("#addLead").onclick = addLead;
  $("#kCat").onchange = () => { renderSpecs(); $("#kTitle").value = jawaTitle(); $("#kDesc").value = jawaDescription(); };
  $("#kCond").onchange = () => { $("#kDesc").value = jawaDescription(); };
}

function mapCondition(c, text) {
  const t = ((c || "") + " " + (text || "")).toLowerCase();
  if (/for parts|not working|defective|bad (dp|hdmi|port|fan)|no display|artifact/.test(t)) return "For parts";
  if (/\bnew\b/.test((c || "").toLowerCase()) && !/like new|used/.test((c || "").toLowerCase())) return "New";
  if (/open box/.test(t)) return "Open box";
  if (/like new|mint|excellent/.test(t)) return "Used, like new";
  if (/fair|scratch|wear/.test(t)) return "Used, fair";
  return "Used, good";
}

const SPEC_LABELS = { gpu: "Graphics card", vram: "VRAM", cpu: "Processor", ram: "Memory", storage: "Storage", motherboard: "Motherboard", psu: "Power supply" };
function renderSpecs() {
  const cat = $("#kCat")?.value || item.category;
  const keys = cat === "Gaming PC" ? ["cpu", "gpu", "ram", "storage", "motherboard", "psu"] :
    cat === "Graphics card" ? ["gpu", "vram"] : cat === "CPU" ? ["cpu"] : Object.keys(SPEC_LABELS).filter(k => item.specs[k]);
  $("#specs").innerHTML = keys.map(k => `<div class="spec"><div class="k">${SPEC_LABELS[k]}</div>
    <input data-spec="${k}" value="${esc(tidy(item.specs[k] || ""))}" placeholder="add"></div>`).join("") || `<p class="note">No specs detected. Add them in the description.</p>`;
  document.querySelectorAll("[data-spec]").forEach(i => i.oninput = () => {
    item.specs[i.dataset.spec] = i.value;
    $("#kDesc").value = jawaDescription();
    if (cat === "Gaming PC") $("#kTitle").value = jawaTitle();
  });
}

// "RTX 4070 SUPER" style for model tokens; Title Case for shouty words
function tidy(s) {
  return String(s || "").replace(/\s+/g, " ").trim().split(" ").map(w => {
    const bare = w.replace(/[^\w]/g, "");
    if (/^nvme$/i.test(bare)) return w.replace(/nvme/i, "NVMe");
    if (ACRONYMS.test(bare) || /\d/.test(w)) return w.toUpperCase().replace(/SUPER/, "Super").replace(/^TI$/, "Ti").replace(/NVME/, "NVMe");
    if (/^(super)$/i.test(bare)) return "Super";
    if (w === w.toUpperCase() && w.length > 2) return w[0] + w.slice(1).toLowerCase();
    return w;
  }).join(" ");
}

function jawaTitle() {
  const cat = $("#kCat")?.value || item.category;
  const sp = item.specs;
  if (cat === "Gaming PC" && (sp.cpu || sp.gpu)) {
    return ["Gaming PC", sp.cpu, sp.gpu, sp.ram, sp.storage].filter(Boolean).map(tidy).join(" | ").slice(0, 110);
  }
  let t = item.title || "";
  t = t.replace(/[*!~@#^=_]+/g, " ")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, " ")
    .replace(/\b(obo|firm|local( pickup)?( only)?|pick ?up only|free ship(ping)?|fast ship(ping)?|ships? (fast|free|today)|l@@k|look|wow|must see|great deal|cheap|price drop|resell|no lowballs?|no trades)\b/gi, " ")
    .replace(/\s*[-|,/]\s*$/g, "").replace(/\(\s*\)/g, "").replace(/\s+/g, " ").trim();
  const letters = t.replace(/[^A-Za-z]/g, "");
  const upper = letters.replace(/[^A-Z]/g, "");
  if (letters.length && upper.length / letters.length > 0.6) t = tidy(t);
  return t.slice(0, 110);
}

// remove phone numbers, emails and off-platform payment / contact asks
function scrub(text) {
  const removed = [];
  let t = String(text || "");
  const rules = [
    [/\b(\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g, "phone number"],
    [/[\w.+-]+@[\w-]+\.[\w.]+/g, "email"],
    [/[^.\n]*\b(venmo|zelle|cash ?app|paypal f&f|friends and family|cash only)\b[^.\n]*[.\n]?/gi, "off-platform payment"],
    [/[^.\n]*\b(text me|call me|dm me|message me|hmu|pm me)\b[^.\n]*[.\n]?/gi, "contact request"],
    [/[^.\n]*\b(local pick ?up only|pick ?up only|no shipping|no lowball\w*|no trades|serious buyers only)\b[^.\n]*[.\n]?/gi, "local only / haggling note"],
  ];
  for (const [re, label] of rules) if (re.test(t)) { removed.push(label); t = t.replace(re, " "); }
  t = t.replace(/[ \t]+/g, " ").replace(/\n\s*\n\s*\n+/g, "\n\n").trim();
  return { text: t, removed };
}

function jawaDescription() {
  const cat = $("#kCat")?.value || item.category;
  const cond = $("#kCond")?.value || "";
  const specLines = Object.entries(SPEC_LABELS).filter(([k]) => item.specs[k]).map(([k, l]) => `• ${l}: ${tidy(item.specs[k])}`);
  const { text, removed } = scrub(item.description);
  scrub.last = removed;
  const condNote = cond === "For parts" ? "Sold for parts or repair. See the notes below for what's wrong." :
    cond === "New" ? "New, unused." : cond === "Open box" ? "Open box, unused or barely used." : `Condition: ${cond}. Fully working.`;
  const parts = [
    $("#kTitle")?.value || jawaTitle(),
    "",
    condNote,
    specLines.length ? "\n" + (cat === "Gaming PC" ? "Specs" : "Details") + "\n" + specLines.join("\n") : "",
    text ? "\nAbout this item\n" + text.slice(0, 1600) : "",
    "\nShips with a Jawa prepaid label and is covered by Jawa Buyer Protection.",
  ];
  return parts.filter(p => p !== "").join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function updatePayout() {
  const p = parseFloat($("#kPrice").value);
  $("#payout").textContent = p ? usd(p * (1 - JAWA.feePct / 100)) : "n/a";
}

// market context from Part Finder search history for the same model
async function renderPriceContext() {
  const model = shortItem(item.title);
  const hist = await store.get("history", []);
  const norm = s => (s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const key = norm(model);
  const isPC = ($("#kCat")?.value || item.category) === "Gaming PC";
  const matches = hist.flatMap(h => h.items || []).filter(i =>
    i.total != null && !i.risk && !i.odd && norm(shortItem(i.title)) === key && (i.type === "PC") === isPC);
  const sold = median(matches.filter(i => i.site === "ebay_sold").map(i => i.total));
  const jawa = median(matches.filter(i => i.site === "jawa").map(i => i.total));
  const live = median(matches.filter(i => !i.comp).map(i => i.total));
  const price = parseFloat($("#kPrice").value) || item.price;
  const rows = [
    ["Seller's current asking price", item.price],
    ["eBay sold median", sold],
    ["Live listings median", live],
    ["Jawa median today", jawa],
  ].filter(r => r[1] != null);
  const vals = rows.map(r => r[1]).concat(price || []).filter(Boolean);
  const lo = Math.min(...vals) * 0.9, hi = Math.max(...vals) * 1.05;
  const pos = v => `${Math.max(0, Math.min(100, 100 * (v - lo) / (hi - lo || 1)))}%`;
  const colors = ["#e6edf3", "#8b949e", "#58a6ff", "#00e08a"];
  $("#priceCtx").innerHTML = (matches.length ? `
    <div class="pcbar">${rows.map((r, i) => `<i style="left:${pos(r[1])};background:${colors[i]}" title="${esc(r[0])}: ${usd(r[1])}"></i>`).join("")}
      ${price ? `<i style="left:${pos(price)};background:#2ea043;width:4px" title="Your price"></i>` : ""}</div>` : "") +
    rows.map((r, i) => `<div class="pc"><span><span class="stageDot" style="background:${colors[i]}"></span>${esc(r[0])}</span><b>${usd(r[1])}</b></div>`).join("") +
    (matches.length ? [
        sold && price ? `<div class="note">${price <= sold ? "Priced at or under recent eBay sales: should move quickly." : `${Math.round(100 * (price - sold) / sold)}% above recent eBay sales.`}</div>` : "",
        jawa && price ? `<div class="note">${price <= jawa ? `${Math.round(100 * (jawa - price) / jawa)}% under what similar items list for on Jawa today: a strong listing.` : `${Math.round(100 * (price - jawa) / jawa)}% above Jawa's typical price for this. Compare specs before pitching, or suggest a lower price.`}</div>` : "",
      ].join("")
      : `<div class="note">No market data for ${esc(model)} yet. <a href="app.html?q=${encodeURIComponent(model)}" target="_blank">Search it in Part Finder</a> to see eBay sold prices and what Jawa has listed.</div>`);
}

function renderPhotos() {
  $("#photoCount").textContent = photos.length ? `${photos.filter(p => p.on).length} of ${photos.length} selected` : "none found";
  $("#photos").innerHTML = photos.map((p, i) => `<label class="${p.on ? "on" : ""}"><input type="checkbox" data-i="${i}" ${p.on ? "checked" : ""}><img src="${esc(p.url)}" alt="" loading="lazy" referrerpolicy="no-referrer"></label>`).join("") ||
    `<p class="note">No photos found on the page. Ask the seller for photos.</p>`;
  $("#photos").onchange = e => { const i = e.target.dataset.i; if (i == null) return; photos[+i].on = e.target.checked; renderPhotos(); };
}

async function downloadPhotos() {
  const sel = photos.filter(p => p.on);
  if (!sel.length) { toast("Select at least one photo"); return; }
  const slug = shortItem(item.title).replace(/[^\w]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "listing";
  let n = 0;
  for (const [i, p] of sel.entries()) {
    const ext = (p.url.match(/\.(jpe?g|png|webp)(\?|$)/i) || [, "jpg"])[1];
    try { await chrome.downloads.download({ url: p.url, filename: `PC Part Finder kits/${slug}/photo-${i + 1}.${ext}`, conflictAction: "uniquify" }); n++; }
    catch (e) { console.warn(e); }
  }
  toast(`${n} photo${n === 1 ? "" : "s"} saved to Downloads/PC Part Finder kits/${slug}`);
}

function fullListing() {
  return [
    `Title: ${$("#kTitle").value}`,
    `Category: ${$("#kCat").value}`,
    `Condition: ${$("#kCond").value}`,
    `Price: $${$("#kPrice").value}`,
    "",
    $("#kDesc").value,
  ].join("\n");
}

async function copy(text, msg) {
  await navigator.clipboard.writeText(text);
  const removed = scrub.last || [];
  toast(msg + (removed.length ? ` (removed: ${removed.join(", ")})` : ""), 3500);
}

async function addLead() {
  const key = await addListingToPipeline({ url: item.url, title: item.title, price: item.price, location: item.location,
    category: item.category, description: (item.description || "").slice(0, 1500) },
    { seller: item.seller && item.seller.name ? { ...item.seller } : null, local: /,\s?CA$/.test(item.location || "") });
  await withLock(async () => {
    const p = await getPipeline();
    if (p[key]) { p[key].listings[0].image = photos[0]?.url || ""; p[key].enrichState = item.seller?.name ? "partial" : "pending"; await savePipeline(p); }
  });
  $("#addLead").textContent = "Added. Scanning their inventory...";
  enrichLead(key).then(() => { $("#addLead").textContent = "In pipeline: open it"; $("#addLead").onclick = () => location.href = "pipeline.html"; });
}
