/* Shared helpers for the extension pages: storage, page reading, and the
   recruit pipeline data model. Loaded by app.html, pipeline.html, listing.html. */

const JAWA = {
  feePct: 12,             // 3% payment processing + 9% platform fee (jawa.gg/fees, sellers joining after 9/12/23)
  payoutDays: 2,          // paid 2 days after the buyer receives the item
  sellUrl: "https://www.jawa.gg/sell/new",
  startSellingUrl: "https://www.jawa.gg/start-selling",
};

const STAGES = [
  { id: "new", label: "To contact", color: "#8b949e" },
  { id: "contacted", label: "Messaged", color: "#58a6ff" },
  { id: "replied", label: "Replied", color: "#d29922" },
  { id: "onboarded", label: "Onboarded", color: "#2ea043" },
  { id: "passed", label: "Not a fit", color: "#6e7681" },
];

const PLATFORM_NAMES = {
  "facebook.com": "Facebook", "ebay.com": "eBay", "offerup.com": "OfferUp", "mercari.com": "Mercari",
  "reddit.com": "Reddit", "craigslist.org": "Craigslist", "swappa.com": "Swappa", "jawa.gg": "Jawa",
  "nextdoor.com": "Nextdoor",
};
function platformName(host) {
  host = (host || "").replace(/^www\./, "");
  for (const k in PLATFORM_NAMES) if (host.endsWith(k)) return PLATFORM_NAMES[k];
  return host.split(".").slice(-2, -1)[0] || host;
}

const store = {
  async get(k, d) { try { const r = await chrome.storage.local.get(k); return r[k] ?? d; } catch { return d; } },
  async set(k, v) { try { await chrome.storage.local.set({ [k]: v }); } catch (e) { console.warn(e); } },
};

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const usd = v => v == null || isNaN(v) ? "n/a" : "$" + Math.round(v).toLocaleString();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const median = a => { const s = a.filter(x => x != null && !isNaN(x)).sort((x, y) => x - y); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// ------------------------------------------------------------ page reading
// Open a URL in a background tab, wait for it, run fn (a self contained
// page function), close the tab. Optional allFrames runner for iframes.
async function readPage(url, fn, { frames = null, settle = 1800, timeout = 20000 } = {}) {
  const tab = await chrome.tabs.create({ url, active: false });
  try {
    await new Promise(resolve => {
      let done = false;
      const fin = () => { if (!done) { done = true; chrome.tabs.onUpdated.removeListener(l); clearTimeout(t); resolve(); } };
      const l = (id, info) => { if (id === tab.id && info.status === "complete") fin(); };
      chrome.tabs.onUpdated.addListener(l);
      const t = setTimeout(fin, timeout);
    });
    await sleep(settle);
    const [main] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: fn });
    let frameResults = [];
    if (frames) {
      try {
        const res = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: frames });
        frameResults = res.map(r => r.result).filter(Boolean);
      } catch { /* frames are optional */ }
    }
    return { result: main?.result, frames: frameResults };
  } finally {
    chrome.tabs.remove(tab.id).catch(() => {});
  }
}

// Read a listing page: title, price, description, photos, seller, specs.
// Search results pages are not listings (they read as "Chat history" etc.)
function isSearchPageUrl(u) {
  try {
    const x = new URL(u);
    if (/\/(dp|gp\/product|itm|item|listing|product|marketplace\/item)\//i.test(x.pathname)) return false;
    return /^\/(s|search|sch\/i\.html|p\/pl|shop\/search|catalogsearch|newsearch\.php|site\/searchpage\.jsp)(\/|$)/i.test(x.pathname) ||
      /[?&](k|q|query|keyword|keywords|searchTerm|st|_nkw|Ntt|kWord)=/i.test(x.search);
  } catch { return false; }
}
async function readListing(url) {
  if (isSearchPageUrl(url)) throw new Error("That link is a search results page, not a single listing. Open the listing itself and use its URL.");
  const { result, frames } = await readPage(url, jawaItem, { frames: jawaFrameText });
  if (!result || !result.ok) throw new Error(result?.reason === "blocked" ? "The site showed a bot check. Open the listing once yourself, then retry." : "Could not read that page.");
  if (result.descFrameUrl || (result.description || "").length < 40) {
    const f = frames.filter(x => /ebaydesc|desc/i.test(x.url) && x.text.length > 20).sort((a, b) => b.text.length - a.text.length)[0];
    if (f) result.description = f.text;
  }
  return result;
}

// Scan a seller's profile / other items page for PC inventory volume.
async function scanSeller(itemsUrl) {
  if (!itemsUrl) return null;
  const { result } = await readPage(itemsUrl, jawaProfileScan, { settle: 2500 });
  return result ? { ...result, scannedAt: Date.now() } : null;
}

// ------------------------------------------------------------ pipeline model
// Strip profile noise some sites put in the same element as the name:
// "Christopher Kei Joined Nov 2019 | (13) offer up reviews" -> "Christopher Kei"
function cleanSellerName(n) {
  return String(n || "").replace(/\s*\b(joined|member since|active|verified)\b.*$/i, "")
    .replace(/\s*[|·•].*$/, "").replace(/\s*\(\d[\d,.]*\).*$/, "").replace(/\s*\d[\d,.]*\s*(reviews?|ratings?|sold)\b.*$/i, "").trim() || String(n || "").trim();
}
async function getPipeline() {
  const p = await store.get("pipeline", {});
  for (const l of Object.values(p)) if (l.seller && l.seller.name) l.seller.name = cleanSellerName(l.seller.name);
  return p;
}
async function savePipeline(p) { await store.set("pipeline", p); }

// One writer at a time so parallel "+ Recruit" clicks never overwrite each other.
let _lock = Promise.resolve();
function withLock(fn) {
  const run = _lock.then(fn, fn);
  _lock = run.catch(() => {});
  return run;
}
// Seller lookups run one after another (each opens background tabs).
let _enrichQueue = Promise.resolve();

const BUILDER_RE = /\b(custom (pc|build|builds|gaming)|gaming pc|i build|we build|builds? available|stress tested|warranty|cable managed|small business|my shop|more builds|commission(ed)? build|pc builder|built by me)\b/i;

function leadKeyFor(seller, listingUrl) {
  if (seller && seller.id && seller.platform && !/craigslist/.test(seller.platform)) return platformName(seller.platform) + ":" + seller.id;
  return "listing:" + (listingUrl || "").split("?")[0];
}

// Recruit score: how much supply this seller could bring to Jawa.
function scoreLead(lead) {
  let s = 0; const why = [];
  const inv = lead.inventory;
  if (inv && inv.pcCount != null) {
    if (inv.pcCount >= 10) { s += 40; why.push(`${inv.pcCount}+ PC items listed`); }
    else if (inv.pcCount >= 4) { s += 25; why.push(`${inv.pcCount} PC items listed`); }
    else if (inv.pcCount >= 2) { s += 12; why.push(`${inv.pcCount} PC items listed`); }
  }
  const n = lead.listings.length;
  if (n >= 2) { s += Math.min(20, 10 * (n - 1)); why.push(`${n} listings in your searches`); }
  const repNum = parseFloat(String(lead.seller.reputation || "").replace(/[^\d.k]/gi, "").replace(/k$/i, "000")) || 0;
  if (repNum >= 50) { s += 15; why.push("strong reputation"); }
  else if (repNum >= 10) { s += 8; why.push("established seller"); }
  const text = lead.listings.map(l => l.title + " " + (l.description || "")).join(" ") + " " + (inv?.pcSamples || []).join(" ");
  if (BUILDER_RE.test(text)) { s += 15; why.push("builds or flips PCs"); }
  if (lead.listings.some(l => l.category === "Gaming PC" || /gaming (pc|computer|desktop)|\bbuild\b/i.test(l.title))) { s += 10; why.push("sells full PCs"); }
  const value = lead.listings.reduce((a, l) => a + (l.price || 0), 0);
  if (value >= 1500) { s += 10; why.push(`${usd(value)} listed`); }
  if (lead.local) { s += 5; why.push("local"); }
  s = Math.min(100, s);
  return { score: s, tier: s >= 60 ? "Hot" : s >= 30 ? "Warm" : "Cold", why };
}

// Add (or merge) a listing into the pipeline. Returns the lead key.
function addListingToPipeline(listing, opts = {}) { return withLock(() => _addListing(listing, opts)); }
async function _addListing(listing, { query = "", seller = null, local = false } = {}) {
  const p = await getPipeline();
  const key = leadKeyFor(seller, listing.url);
  const now = Date.now();
  let lead = p[key];
  // a listing added earlier without seller info may now be known; fold it in
  const pendingKey = "listing:" + (listing.url || "").split("?")[0];
  if (!lead && key !== pendingKey && p[pendingKey]) { lead = p[pendingKey]; delete p[pendingKey]; }
  if (!lead) {
    lead = { key, createdAt: now, stage: "new", notes: "", followUp: "", history: [{ at: now, stage: "new" }],
      seller: seller || { name: "", id: "", platform: hostOf(listing.url) }, listings: [], inventory: null, local, enrichState: seller ? "partial" : "pending" };
  }
  lead.key = key;
  if (seller) lead.seller = { ...lead.seller, ...Object.fromEntries(Object.entries(seller).filter(([, v]) => v)) };
  lead.local = lead.local || local;
  const base = (listing.url || "").split("?")[0];
  const existing = lead.listings.find(l => (l.url || "").split("?")[0] === base);
  const rec = { title: listing.title, url: listing.url, price: listing.price ?? listing.total ?? null, site: listing.siteName || platformName(hostOf(listing.url)),
    location: listing.location || "", category: listing.category || listing.type || "", description: listing.description || "", query, addedAt: now };
  if (existing) Object.assign(existing, Object.fromEntries(Object.entries(rec).filter(([, v]) => v)));
  else lead.listings.push(rec);
  Object.assign(lead, scoreLead(lead));
  p[key] = lead;
  await savePipeline(p);
  return key;
}

function hostOf(u) { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } }

// Look up the seller behind a listing and scan their inventory.
function enrichLead(key, onStep) {
  const job = _enrichQueue.then(() => _enrich(key, onStep || (() => {})));
  _enrichQueue = job.catch(() => {});
  return job;
}

async function _enrich(key, onStep) {
  let lead = (await getPipeline())[key];
  if (!lead) return null;
  const listing = lead.listings[0];
  let item = null, inventory = lead.inventory, error = "";
  try {
    if (!lead.seller.id || lead.enrichState === "pending") {
      onStep("Reading listing...");
      item = await readListing(listing.url);
    }
    const itemsUrl = (item && item.seller && item.seller.itemsUrl) || lead.seller.itemsUrl;
    if (itemsUrl && (!inventory || Date.now() - (inventory.scannedAt || 0) > 864e5)) {
      onStep("Scanning seller inventory...");
      inventory = await scanSeller(itemsUrl).catch(() => null);
    }
  } catch (e) { error = e.message; }

  // apply results atomically, merging into an existing lead for the same seller
  return withLock(async () => {
    const p = await getPipeline();
    let cur = p[key];
    if (!cur) return null;
    const l0 = cur.listings[0];
    if (item) {
      Object.assign(l0, {
        title: item.title || l0.title, price: item.price ?? l0.price,
        description: (item.description || "").slice(0, 1500), category: item.category, condition: item.condition,
        location: item.location || l0.location, image: (item.images || [])[0] || l0.image || "",
      });
      if (item.location && /,\s?CA$/.test(item.location)) cur.local = true;
      if (item.seller && item.seller.name) {
        cur.seller = { ...cur.seller, ...Object.fromEntries(Object.entries(item.seller).filter(([, v]) => v)) };
        cur.seller.name = cleanSellerName(cur.seller.name);
        const newKey = leadKeyFor(cur.seller, l0.url);
        if (newKey !== key) {
          delete p[key];
          const other = p[newKey];
          if (other) {   // same seller already in the pipeline: merge listings into it
            for (const l of cur.listings) if (!other.listings.some(o => (o.url || "").split("?")[0] === (l.url || "").split("?")[0])) other.listings.push(l);
            other.local = other.local || cur.local;
            other.seller = { ...other.seller, ...Object.fromEntries(Object.entries(cur.seller).filter(([, v]) => v)) };
            cur = other;
          }
          cur.key = newKey; key = newKey;
        }
      }
    }
    if (inventory) cur.inventory = inventory;
    cur.enrichState = error ? "error" : "done";
    cur.enrichError = error;
    Object.assign(cur, scoreLead(cur));
    p[key] = cur;
    await savePipeline(p);
    return key;
  });
}

// ------------------------------------------------------------ outreach templates
const DEFAULT_TEMPLATES = [
  { id: "local", name: "Local seller (Facebook, OfferUp, Craigslist)",
    body: `Hi {first}, I saw your {item} listed on {platform}. If it's still available, have you thought about listing it on Jawa.gg too? It's a marketplace just for PC gear, so buyers there are looking for exactly this. Listing is free, Jawa sends a prepaid shipping label when it sells, and you're paid 2 days after delivery, with buyer protection on every order. Happy to help you set up the first listing, it takes about 5 minutes.` },
  { id: "volume", name: "Volume seller or PC builder",
    body: `Hi {first}, I came across your listings on {platform} ({items} right now, including the {item}). Jawa.gg is built for sellers like you: a marketplace of PC buyers, a parts database that fills in specs for you, prepaid shipping labels, and payouts 2 days after delivery. Several builders run their whole shop through it. Would you be open to a quick call about cross-listing your inventory? I can help move your current listings over.` },
  { id: "reddit", name: "r/hardwareswap trader",
    body: `Hey {first}, saw your post with the {item}. Not trying to buy, just a heads up in case it's useful: Jawa.gg is a PC-only marketplace where you can list the same gear with buyer protection, prepaid labels and payouts 2 days after delivery. With your trade history you'd fit right in. Happy to answer any questions.` },
];
async function getTemplates() { return await store.get("templates", DEFAULT_TEMPLATES); }

function fillTemplate(body, lead) {
  const l = lead.listings[0] || {};
  const name = (lead.seller.name || "").trim();
  const BUSINESS = /\b(pcs?|computers?|custom|builds?|tech|shop|store|llc|inc|co|gaming|systems|electronics|repair)\b/i;
  let first = "there";
  if (name && !/poster|unknown/i.test(name)) {
    if (!/\s/.test(name) || BUSINESS.test(name)) first = name;      // username or business: use as is
    else first = name.split(/\s+/)[0];                                // person: first name
  }
  const cnt = lead.inventory?.pcCount || lead.listings.length;
  const item = shortItem(l.title || "listing");
  return body.replace(/\{first\}/g, first).replace(/\{name\}/g, name || "there").replace(/\{item\}/g, item)
    .replace(/\{price\}/g, usd(l.price)).replace(/\{platform\}/g, platformName(lead.seller.platform || hostOf(l.url)))
    .replace(/\{items\}/g, `${cnt} PC item${cnt === 1 ? "" : "s"}`)
    .replace(/\{count\}/g, String(cnt));
}

// "MSI VENTUS 2X NVIDIA RTX 4070 SUPER 12GB GDDR6X *BAD DP*" -> "RTX 4070 Super"
function shortItem(title) {
  const t = title || "";
  const gpu = t.match(/\b(rtx|gtx)\s?\d{4}(\s?ti)?(\s?super)?|\brx\s?\d{3,4}(\s?(xtx|xt|gre))?/i);
  const cpu = t.match(/\bryzen\s?[3579]\s?\d{4}x?3?d?|\bi[3579][\s-]?\d{4,5}k?f?/i);
  const pc = /\b(gaming (pc|computer|desktop)|pc build|custom pc|desktop)\b/i.test(t);
  const norm = s => s.replace(/\s+/g, " ").trim().replace(/\b(rtx|gtx|rx)\b/gi, m => m.toUpperCase()).replace(/\bsuper\b/i, "Super").replace(/\bti\b/i, "Ti").replace(/\bxtx\b/i, "XTX").replace(/\bxt\b/i, "XT");
  if (pc && gpu) return `${norm(gpu[0])} gaming PC`;
  if (gpu) return norm(gpu[0]);
  if (cpu) return cpu[0].replace(/\s+/g, " ").replace(/ryzen/i, "Ryzen");
  return t.replace(/[*!]+/g, "").split(/[,|(]/)[0].trim().slice(0, 50);
}

function toast(msg, ms = 2600) {
  let t = document.getElementById("toast");
  if (!t) { t = Object.assign(document.createElement("div"), { id: "toast", className: "toast" }); document.body.appendChild(t); }
  t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, ms);
}
