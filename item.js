// Injected into a single listing page (eBay item, Facebook Marketplace item,
// OfferUp, Mercari, Reddit post, Craigslist post, Swappa, Jawa...).
// Fully self contained: chrome.scripting serializes it by source.
// Returns { ok, title, price, description, condition, images[], seller{}, specs{}, url, host }
function jawaItem() {
  const host = location.hostname.replace(/^www\./, "");
  const txt = el => ((el && (el.innerText || el.textContent)) || "").replace(/\s+/g, " ").trim();
  const meta = n => {
    const m = document.querySelector(`meta[property="${n}"], meta[name="${n}"]`);
    return m ? (m.getAttribute("content") || "").trim() : "";
  };
  const body = (document.body && document.body.innerText) || "";

  if (/captcha|verify you are (a )?human|are you a robot|press (and|&) hold|unusual traffic/i.test(body.slice(0, 4000))) {
    return { ok: false, reason: "blocked", url: location.href, host };
  }

  // ---------- title
  const h1 = document.querySelector("h1");
  let title = txt(h1) || meta("og:title") || document.title;
  title = title.replace(/\s*[|\-–]\s*(eBay|Facebook|OfferUp|Mercari|Craigslist|reddit|Jawa|Swappa).*$/i, "")
    .replace(/^(Marketplace\s*[-–]\s*)/i, "").trim();
  // Reddit: the post title is in shreddit-post or h1
  const sp = document.querySelector("shreddit-post");
  if (host.endsWith("reddit.com") && sp) title = sp.getAttribute("post-title") || title;

  // ---------- price: og/product meta first, then the first prominent $ near the title
  let price = null;
  const metaPrice = meta("product:price:amount") || meta("og:price:amount") ||
    (document.querySelector('[itemprop="price"]') || {}).content;
  if (metaPrice && !isNaN(parseFloat(metaPrice))) price = parseFloat(metaPrice);
  if (price == null) {
    const near = [];
    document.querySelectorAll("span, div, p, strong, h2, h3").forEach(el => {
      const t = (el.innerText || "").trim();
      if (t.length > 25 || !/^\s*(US\s?)?\$\s?\d/.test(t)) return;
      for (const ch of el.children) if (/^\s*(US\s?)?\$\s?\d/.test(ch.innerText || "")) return;
      const r = el.getBoundingClientRect();
      if (!r.width) return;
      const cs = getComputedStyle(el);
      if (cs.textDecorationLine.includes("line-through")) return;
      near.push({ v: parseFloat(t.replace(/[^\d.]/g, "")), top: r.top + scrollY, size: parseFloat(cs.fontSize) });
    });
    // biggest price text in the top part of the page is the asking price
    near.sort((a, b) => (b.size - a.size) || (a.top - b.top));
    const pick = near.find(p => p.top < 1600 && p.v >= 10);
    if (pick) price = pick.v;
  }
  if (price == null) {
    const m = (title + " " + body.slice(0, 3000)).match(/\$\s?(\d{1,3}(?:,\d{3})+|\d{2,5})(?:\.\d{2})?/);
    if (m) price = parseFloat(m[1].replace(/,/g, ""));
  }

  // ---------- description
  const descSel = [
    '[data-testid="x-item-description"]', "#desc_wrapper_ctr", "#viTabs_0_is",  // eBay
    '[data-testid="post-content"]', "shreddit-post [slot='text-body']", '[slot="text-body"]', // Reddit
    "#postingbody",                                                            // Craigslist
    '[data-testid="ItemDetailsDescription"]', '[data-testid="ItemDescription"]', // Mercari / OfferUp
    '[itemprop="description"]', ".description", "#description",
  ];
  let description = "";
  for (const s of descSel) { const el = document.querySelector(s); if (el && txt(el).length > 20) { description = (el.innerText || el.textContent || "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim(); break; } }
  if (!description && host.includes("facebook.com")) {
    // FB: description follows a "Details" or "Seller's description" heading
    const lines = body.split("\n").map(s => s.trim()).filter(Boolean);
    const i = lines.findIndex(l => /^(details|seller's description|description)$/i.test(l));
    if (i >= 0) {
      const out = [];
      for (let k = i + 1; k < Math.min(lines.length, i + 60); k++) {
        const l = lines[k];
        if (/^(seller information|seller details|location is approximate|message seller|send seller a message|today's picks|sponsored|related searches|ad)$/i.test(l) || /location is approximate/i.test(l)) break;
        if (/^condition$/i.test(l)) { k++; continue; }
        out.push(l);
      }
      description = out.join("\n").slice(0, 2500);
    }
  }
  if (!description) description = meta("og:description") || meta("description");
  description = description.replace(/^Item specifics[\s\S]*?(?=\n\n|$)/i, "").slice(0, 3000);
  const descFrame = document.querySelector("iframe#desc_ifr, iframe[src*='ebaydesc']");
  const descFrameUrl = descFrame ? descFrame.src : "";

  // ---------- condition
  let condition = "";
  const cm = body.match(/\bCondition\s*[:\n]\s*([A-Za-z][A-Za-z \-/]{2,40})/i);
  if (cm) condition = cm[1].split(/\n|  /)[0].trim();
  if (!condition) {
    const all = (title + " " + description).toLowerCase();
    condition = /\b(for parts|not working)\b/.test(all) ? "For parts" :
      /\b(open box)\b/.test(all) ? "Open box" :
      /\b(refurb|renewed)\b/.test(all) ? "Refurbished" :
      /\b(brand new|sealed|new in box|bnib|nib)\b/.test(all) ? "New" :
      /\b(like new|mint)\b/.test(all) ? "Used, like new" : "Used";
  }

  // ---------- images: og:image + large images on the page
  const imgs = [];
  const addImg = u => { if (u && /^https?:/.test(u) && !imgs.includes(u) && !/sprite|logo|icon|avatar|profile|emoji|static\/images/i.test(u)) imgs.push(u); };
  addImg(meta("og:image"));
  const imgEls = Array.from(document.querySelectorAll("img")).map(im => ({ im, r: im.getBoundingClientRect() }));
  // main photo + gallery thumbnails sit near the top; related listings come later
  imgEls.filter(x => x.r.width >= 250 && x.r.top + scrollY < 1300).forEach(x => addImg(x.im.currentSrc || x.im.src));
  imgEls.filter(x => x.r.width >= 40 && x.r.width < 250 && x.r.top + scrollY < 1300 && (x.im.naturalWidth >= 300))
    .forEach(x => addImg(x.im.currentSrc || x.im.src));
  // eBay serves 500px thumbs; ask for the large size
  const images = imgs.slice(0, 12).map(u => u.replace(/\/s-l\d+\./, "/s-l1600."));

  // ---------- seller identity
  const PROFILE = [
    { host: "facebook.com", re: /\/marketplace\/profile\/(\d+)/ },
    { host: "ebay.com", re: /\/sch\/([^/?#]+)\/m\.html|\/(?:usr|str)\/([^/?#]+)/ },
    { host: "offerup.com", re: /\/p\/([^/?#]+)/ },
    { host: "mercari.com", re: /\/u\/(\d+)/ },
    { host: "reddit.com", re: /\/(?:user|u)\/([^/?#]+)/ },
    { host: "swappa.com", re: /\/(?:user|profile)\/([^/?#]+)/ },
    { host: "jawa.gg", re: /\/sp\/(\d+)/ },
    { host: "", re: /\/(?:seller|sellers|store|shop|user|users|profile|member|u)\/([^/?#]+)/i },
  ];
  let seller = { name: "", id: "", profileUrl: "", itemsUrl: "", stats: "", platform: host };
  const rules = PROFILE.filter(p => !p.host || host.endsWith(p.host));
  const anchors = Array.from(document.querySelectorAll("a[href]"));
  const GENERIC = /^(seller details|see profile|view profile|profile|message|contact|follow|seller'?s other items.*|visit store|see all|\(?\d+\)?)$/i;
  for (const rule of rules) {
    const hits = [];
    for (const a of anchors) {
      let u; try { u = new URL(a.href); } catch { continue; }
      const h = u.hostname.replace(/^www\./, "");
      if (h !== host && !h.endsWith(host)) continue;
      const m = u.pathname.match(rule.re);
      if (!m) continue;
      const id = decodeURIComponent(m[1] || m[2] || "");
      if (!id || /^(me|settings|login|signup|help|search|marketplace)$/i.test(id)) continue;
      hits.push({ a, u, id });
    }
    if (!hits.length) continue;
    const id = hits[0].id;
    const same = hits.filter(x => x.id === id);
    const names = same.flatMap(x => [txt(x.a), x.a.getAttribute("aria-label") || ""]).map(t => t.trim())
      .filter(t => t.length >= 2 && t.length <= 60 && !GENERIC.test(t));
    const nm = (names[0] || id).replace(/\s*\b(joined|member since)\b.*$/i, "").replace(/\s*[|·•].*$/, "").replace(/\s*\(\d[\d,.]*\).*$/, "").trim() || id;
    const box = same[0].a.closest("[class*=seller], [class*=Seller], section, aside") || same[0].a.parentElement;
    let profileUrl = same[0].u.origin + same[0].u.pathname;
    let itemsUrl = "";
    if (host.endsWith("ebay.com")) { profileUrl = `https://www.ebay.com/usr/${encodeURIComponent(id)}`; itemsUrl = `https://www.ebay.com/sch/${encodeURIComponent(id)}/m.html`; }
    if (host.endsWith("facebook.com") || host.endsWith("jawa.gg") || host.endsWith("mercari.com") || host.endsWith("offerup.com")) itemsUrl = profileUrl;
    if (host.endsWith("reddit.com")) itemsUrl = `https://www.reddit.com/user/${encodeURIComponent(id)}/submitted/`;
    seller = { name: nm.replace(/^u\//, "").slice(0, 80), id, profileUrl, itemsUrl,
      stats: box ? txt(box).replace(nm, "").slice(0, 200) : "", platform: host };
    break;
  }
  if (host.endsWith("reddit.com") && sp && sp.getAttribute("author")) {
    const a = sp.getAttribute("author");
    seller = { name: a, id: a, profileUrl: `https://www.reddit.com/user/${a}`, itemsUrl: `https://www.reddit.com/user/${a}/submitted/`, stats: "", platform: host };
  }
  if (host.endsWith("craigslist.org") && !seller.name) {
    seller = { name: "Craigslist poster", id: location.pathname, profileUrl: "", stats: "Anonymous: reply through the listing", platform: host };
  }
  // pull common reputation numbers out of the seller block
  const repSrc = seller.stats + " " + body.slice(0, 8000);
  const rep = repSrc.match(/\((\d[\d,.]*k?)\)\s*([\d.]+%\s*positive)/i) ||
    repSrc.match(/trades?:\s*\d+/i) ||
    repSrc.match(/(\d[\d,.]*k?)\s*(items? sold|sold|feedback|ratings?|reviews?|trades?)/i);
  if (rep) seller.reputation = rep[0].replace(/\s+/g, " ");
  const joined = body.match(/(joined|member since)\s+(\w+\s+)?(in\s+)?([A-Z][a-z]+\.?\s+)?\d{4}/i);
  if (joined) seller.joined = joined[0];

  // ---------- specs
  const all = title + "\n" + description;
  const pick = (re) => { const m = all.match(re); return m ? m[0].replace(/\s+/g, " ").trim() : ""; };
  const specs = {
    gpu: pick(/\b(?:(?:nvidia|geforce)\s+)?(?:rtx|gtx)\s?\d{4}(?:\s?ti)?(?:\s?super)?\b|\b(?:amd\s+)?(?:radeon\s+)?rx\s?\d{3,4}(?:\s?(?:xtx|xt|gre))?\b|\barc\s?[ab]\d{3}\b/i),
    cpu: pick(/\b(?:ryzen\s?[3579]\s?\d{4}x?3?d?|core\s?(?:ultra\s?)?[3579]\s?\d{3,5}[a-z]*|i[3579][\s-]?\d{4,5}[a-z]*)\b/i),
    ram: pick(/\b\d{1,3}\s?gb\s?(?:of\s)?(?:ddr[345]|ram|memory)\b/i),
    storage: pick(/\b\d+(?:\.\d+)?\s?(?:tb|gb)\s?(?:nvme|ssd|m\.2|hdd)\b/i),
    psu: pick(/\b\d{3,4}\s?w(?:att)?\b(?:\s?(?:gold|platinum|bronze|titanium))?/i),
    motherboard: pick(/\b[abhxz]\d{3}[a-z]?(?:-[a-z]+)?\s?(?:motherboard|mobo|board)?\b(?=.*(?:motherboard|mobo|board|wifi|plus|pro|tomahawk|aorus|tuf|rog|prime))/i),
    vram: pick(/\b\d{1,2}\s?gb\s?(?:gddr\d+x?|vram)\b/i),
  };
  const isPC = /\b(gaming (pc|computer|desktop|rig)|desktop|tower|pre-?built|full (pc|build|system)|custom (pc|build)|complete (pc|build|system))\b/i.test(title) ||
    (specs.gpu && specs.cpu && (specs.ram || specs.storage));
  const category = isPC ? "Gaming PC" : specs.gpu ? "Graphics card" : specs.cpu ? "CPU" :
    /\b(motherboard|mobo)\b/i.test(title) ? "Motherboard" : /\b(ram|ddr[45])\b/i.test(title) ? "Memory" :
    /\b(ssd|nvme|hdd)\b/i.test(title) ? "Storage" : /\b(monitor)\b/i.test(title) ? "Monitor" :
    /\b(ps5|xbox|switch|steam deck)\b/i.test(title) ? "Console / handheld" : "Other";

  const location_ = (body.match(/\b(?:Listed|Posted)?[^\n]{0,30}\bin\s+([A-Z][A-Za-z .'-]+,\s?[A-Z]{2})\b/) || [])[1] ||
    (body.match(/\n([A-Z][A-Za-z .'-]+,\s?[A-Z]{2})\n/) || [])[1] || "";

  return { ok: !!title, url: location.href, host, title: title.slice(0, 200), price, description, descFrameUrl, condition,
    images, seller, specs, category, location: location_ };
}

// Read text from an embedded description frame (eBay puts descriptions in an iframe).
function jawaFrameText() {
  const t = (document.body && document.body.innerText) || "";
  return { url: location.href, text: t.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, 4000) };
}

// Scan a seller's profile / "other items" page: how much PC inventory do they list?
function jawaProfileScan() {
  const body = (document.body && document.body.innerText) || "";
  const PC = /\b(rtx|gtx|radeon|rx\s?\d{3,4}|geforce|ryzen|core i[3579]|i[3579]-\d{4,5}|gaming pc|gaming computer|graphics card|gpu|motherboard|ddr[45]|nvme|ssd|psu|power supply|aio|cpu cooler|steam deck|ps5|xbox)\b/i;
  const titles = new Set();
  document.querySelectorAll("a[href]").forEach(a => {
    const t = (a.innerText || a.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
    if (t.length >= 15 && t.length <= 200 && !/^\$/.test(t)) titles.add(t);
  });
  const list = Array.from(titles);
  const pcTitles = list.filter(t => PC.test(t));
  const totalMatch = body.match(/(\d[\d,]*)\s+(results|items|listings)\b/i);
  return {
    pcCount: pcTitles.length,
    pcSamples: pcTitles.slice(0, 6),
    itemCount: totalMatch ? parseInt(totalMatch[1].replace(/,/g, "")) : null,
    pcShare: list.length ? Math.round(100 * pcTitles.length / list.length) : 0,
  };
}
