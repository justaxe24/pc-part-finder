// Injected into a search results page by the extension. Fully self contained,
// because chrome.scripting.executeScript serializes this function by source.
// Returns { status, results:[{title, price, shipping, url, img}], note }
function jawaExtract(query, hints) {
  const norm = s => (s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  const SUFFIX = ["ti super", "ti", "super", "xtx", "xt", "x3d", "gre", "kf", "k", "f", "x", "s"];
  const qn = norm(query);
  const AGG = /(^|\.)(google|bing)\.com$/.test(location.hostname);
  function isSearchUrl(u) {
    try {
      const x = new URL(u, location.href);
      if (x.href.split("#")[0] === location.href.split("#")[0]) return true;
      return /^\/(s|search|sch\/i\.html|p\/pl|shop\/search|catalogsearch|newsearch\.php|site\/searchpage\.jsp)(\/|$)/i.test(x.pathname) ||
        /[?&](k|q|query|keyword|keywords|searchTerm|st|_nkw|Ntt|kWord|d)=/i.test(x.search) && !/\/(dp|gp\/product|itm|p|product|listing|item)\//i.test(x.pathname);
    } catch { return false; }
  }
  const qTokens = qn.split(" ").filter(Boolean);
  const qNums = qTokens.filter(t => /\d{3,}/.test(t));
  const STOP = new Set(["rtx", "gtx", "rx", "nvidia", "amd", "intel", "geforce", "radeon", "core", "ryzen", "the", "and", "gb"]);
  const qWords = qTokens.filter(t => !/\d/.test(t) && !STOP.has(t) && !SUFFIX.includes(t));

  function suffixAfter(text, num) {
    const out = [];
    const re = new RegExp("(^|[^0-9])" + num + "(?![0-9])\\s?([a-z0-9 ]{0,9})", "g");
    let m;
    while ((m = re.exec(text))) {
      const tail = m[2];
      let found = "";
      for (const s of SUFFIX) {
        if (tail === s || tail.startsWith(s + " ")) { found = s; break; }
        if (s.length > 1 && tail.startsWith(s) && !/^[a-z]/.test(tail.slice(s.length))) { found = s; break; }
      }
      out.push(found);
    }
    return out;
  }
  const qSuffix = {};
  qNums.forEach(n => { qSuffix[n] = suffixAfter(qn, n)[0] || ""; });

  function relevant(title) {
    const t = norm(title);
    if (!t) return false;
    for (const n of qNums) {
      const sfx = suffixAfter(t, n);
      if (!sfx.length) return false;
      // "4070" must not match "4070 Ti", and "4070 Ti" must not match "4070"
      const want = qSuffix[n].replace(" ", "");
      const ok = sfx.some(s => {
        const got = s.replace(" ", "");
        return got === want || (want === "super" && got === "s") ||
          (want === "" && got === "f") || (want === "k" && got === "kf");
      });
      if (!ok) return false;
    }
    if (!qWords.length) return true;
    const compact = t.replace(/\s/g, "");
    return qWords.filter(w => compact.includes(w)).length >= Math.ceil(qWords.length / 2);
  }

  const bodyText = ((document.body && document.body.innerText) || "").slice(0, 5000).toLowerCase();
  if (/captcha|verify you are (a )?human|are you a robot|unusual traffic|press (and|&) hold|checking your browser|access to this page has been denied/.test(bodyText)) {
    return { status: "blocked", results: [], note: "Bot check shown. Open the site and pass it once." };
  }

  const PRICE_RE = /^\s*\+?\s*(?:US\s?)?\$\s?(\d{1,3}(?:,\d{3})+|\d{1,6})(?:\.(\d{2}))?/;
  const priceOf = s => {
    const m = (s || "").replace(/\s+/g, " ").match(PRICE_RE);
    return m ? parseFloat(m[1].replace(/,/g, "") + (m[2] ? "." + m[2] : "")) : null;
  };
  const visible = el => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const isStrike = el => {
    for (let e = el, i = 0; e && i < 5; e = e.parentElement, i++) {
      if (/^(S|DEL|STRIKE)$/.test(e.tagName)) return true;
      const cls = (typeof e.className === "string" ? e.className : "").toLowerCase();
      if (/strike|was-?price|original|old-?price|list-?price|msrp|regular-price|compare|price-was|crossed/.test(cls)) return true;
      if (getComputedStyle(e).textDecorationLine.includes("line-through")) return true;
    }
    return false;
  };

  // Price elements: the smallest element whose own visible text is a price.
  // Works when sites split "$", "869" and ".99" into separate tags.
  function priceElements(root) {
    const out = [];
    root.querySelectorAll("span, div, p, strong, b, li, dd, td, ins, s, del").forEach(el => {
      const txt = el.innerText;
      if (!txt || txt.length > 30) return;
      if (priceOf(txt) === null) return;
      // skip if a child already carries the full price
      for (const ch of el.children) if (priceOf(ch.innerText) !== null) return;
      out.push(el);
    });
    return out;
  }

  // A listing card has a product link with real text (or an image link) plus a picture
  function isCard(el) {
    const anchors = el.querySelectorAll("a[href]");
    let textLink = false;
    for (const a of anchors) {
      // a card link often wraps price + title + location; any real text line counts
      const lines = [a.innerText, a.getAttribute("title"), a.getAttribute("aria-label")]
        .flatMap(x => (x || "").split("\n")).map(x => x.trim());
      if (lines.some(l => l.length >= 15 && priceOf(l) === null)) { textLink = true; break; }
    }
    return textLink && !!el.querySelector("img, picture, [style*='background-image']");
  }

  // 1. Find candidate listing cards
  let cards = [];
  if (hints && hints.card) cards = Array.from(document.querySelectorAll(hints.card));
  if (!cards.length) {
    const seen = new Set();
    for (const pe of priceElements(document.body)) {
      if (!visible(pe)) continue;
      let el = pe;
      for (let i = 0; i < 12 && el && el !== document.body; i++) {
        el = el.parentElement;
        if (!el) break;
        const len = (el.innerText || "").length;
        if (len > 2500) break;
        if (len > 8 && isCard(el)) {
          if (!seen.has(el)) { seen.add(el); cards.push(el); }
          break;
        }
      }
    }
    // a card must contain one listing; drop wrappers that contain other cards
    cards = cards.filter(c => !cards.some(o => o !== c && c.contains(o)));
  }

  // 2. Title, price, shipping and link from each card
  const results = [];
  const urls = new Set();
  for (const c of cards) {
    let title = "";
    if (hints && hints.title) {
      const t = c.querySelector(hints.title);
      title = t ? (t.innerText || t.getAttribute("title") || "") : "";
    }
    if (!title) {
      const cands = [];
      c.querySelectorAll("a[href], h1, h2, h3, h4, [role=heading], [title], img[alt]").forEach(e => {
        for (const raw of [e.innerText, e.getAttribute("title"), e.getAttribute("aria-label"), e.getAttribute("alt")]) {
          const t = (raw || "").trim();
          if (t.length >= 10 && t.length <= 300 && priceOf(t) === null) cands.push(t);
        }
      });
      // marketplaces (Facebook, OfferUp) keep the title in a plain span line
      (c.innerText || "").split("\n").forEach(line => {
        const t = line.trim();
        if (t.length >= 10 && t.length <= 300 && priceOf(t) === null) cands.push(t);
      });
      // prefer clean titles over aria labels that bundle price and location
      const good = cands.filter(relevant);
      title = good.find(t => !/\$\d/.test(t)) || good[0] || "";
    }
    title = cleanTitle(title);
    if (!title || !relevant(title)) continue;

    let price = null, shipping = null;
    for (const pe of priceElements(c)) {
      const own = (pe.innerText || "").toLowerCase();
      const amt = priceOf(own);
      // context = the element's own words, or its immediate neighbours when it is a bare number
      let ctx = own;
      if (/^\s*\+?\s*\$[\d,.\s]+$/.test(own)) {
        // neighbours that are prices themselves (e.g. "+$25 delivery") do not label this one
        const sib = n => { const t = (n && (n.textContent || "").trim().toLowerCase().slice(0, 40)) || ""; return t.includes("$") ? "" : t; };
        ctx += " " + sib(pe.previousSibling) + " " + sib(pe.nextSibling) + " " + sib(pe.previousElementSibling) + " " + sib(pe.nextElementSibling);
      }
      if ((/ship|delivery|postage/.test(ctx) || /^\s*\+/.test(own)) && amt < 250) { if (shipping === null) shipping = amt; continue; }
      if (/\/mo\b|\bmo\.|per month|\bsave\b|\boff\b|coupon|credit|rebate/.test(ctx)) continue;
      if (isStrike(pe)) continue;
      if (price === null && amt >= 10) price = amt;
    }
    if (/free (ship|deliver)/i.test(c.innerText || "")) shipping = 0;
    if (price === null) continue;

    const anchors = Array.from(c.querySelectorAll("a[href]"));
    const link = (hints && hints.link && c.querySelector(hints.link)) ||
      anchors.find(a => relevant(a.innerText) || relevant(a.title) || relevant(a.getAttribute("aria-label"))) ||
      anchors.find(a => a.querySelector("img")) || anchors[0] || (c.matches("a[href]") ? c : null);
    const url = link ? link.href : location.href;
    // A card that only links back to a search page (Amazon "related searches",
    // sponsored query tiles) is not a listing, and a title that is just the
    // query repeated back is a search suggestion, not a product.
    // (Google and Bing Shopping link everything through their own search pages)
    if ((!AGG && isSearchUrl(url)) || norm(title) === qn) continue;
    const key = url.split("#")[0].replace(/\?.*$/, "") + "|" + price;
    if (urls.has(key)) continue;
    urls.add(key);
    // location line for marketplaces, e.g. "Los Angeles, CA"
    const locLine = (c.innerText || "").split("\n").map(s => s.trim())
      .find(s => /^[A-Z][A-Za-z .'-]+,\s?[A-Z]{2}$/.test(s)) || "";
    const img = c.querySelector("img");
    results.push({
      title: title.slice(0, 200), price, shipping, url, location: locLine,
      img: img ? (img.currentSrc || img.src || "") : "",
    });
    if (results.length >= 40) break;
  }
  // Sites that list items without a price on the results page (Reddit,
  // some auctions): return matching links so they still show up.
  if (!results.length) {
    const seenHref = new Set();
    document.querySelectorAll("a[href]").forEach(a => {
      if (results.length >= 15) return;
      const t = cleanTitle([a.innerText, a.getAttribute("title"), a.getAttribute("aria-label")]
        .map(x => (x || "").trim()).sort((x, y) => y.length - x.length)[0]);
      if (t.length < 15 || t.length > 300 || !relevant(t)) return;
      const href = a.href.split("#")[0];
      if (seenHref.has(href) || /\/(search|sch|s)\b/.test(new URL(href).pathname) && href.includes("?")) return;
      seenHref.add(href);
      const inline = t.match(/\$\s?(\d{1,3}(?:,\d{3})+|\d{2,6})/);
      results.push({ title: t.slice(0, 200), price: inline ? parseFloat(inline[1].replace(/,/g, "")) : null,
        shipping: null, url: a.href, location: "", img: "" });
    });
    if (results.length) {
      return { status: "noprice", results, note: "Listings found, prices are on the item pages." };
    }
  }

  // only call it a sign in wall when the page really asks for a login
  const loginWall = !results.length && (
    !!document.querySelector('input[type="password"]') ||
    /(^|[./])(login|signin|sign-in|accounts?)[./]|\/(login|signin|sign-in|ap\/signin)\b/i.test(location.host + location.pathname)
  );
  return {
    status: results.length ? "ok" : loginWall ? "login" : "empty",
    results,
    note: loginWall ? "Sign in wall. Log in to this site in Chrome, then rerun." : "",
  };

  function cleanTitle(t) {
    return (t || "").replace(/\s+/g, " ")
      .replace(/^(new listing|sponsored|ad|featured|partner listing)\s*/i, "")
      .replace(/^\$[\d,.]+\s*/, "")
      .replace(/\s*(opens in a new (window|tab)( or tab)?)\s*$/i, "")
      .replace(/,\s*\$[\d,.]+,.*$/, "")
      .replace(/,\s*[A-Z][A-Za-z .'-]+,\s?[A-Z]{2}$/, "")
      .trim();
  }
}

// Quick page probe used while waiting for slow sites to finish rendering.
function jawaProbe() {
  const t = (document.body && document.body.innerText) || "";
  return {
    len: t.length,
    prices: (t.match(/\$\s?\d[\d,]*/g) || []).length,
    ready: document.readyState,
    bot: /captcha|verify you are (a )?human|are you a robot|unusual traffic|press (and|&) hold|checking your browser/i.test(t.slice(0, 5000)),
  };
}

// Scroll through the page so lazy loaded results render, then return to top.
async function jawaScroll() {
  const h = () => Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);
  for (let y = 0; y < Math.min(h(), 9000); y += 900) {
    window.scrollTo(0, y);
    await new Promise(r => setTimeout(r, 180));
  }
  window.scrollTo(0, 0);
  return h();
}
