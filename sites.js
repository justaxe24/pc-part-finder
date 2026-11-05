// The sites PC Part Finder searches. {q} is the URL encoded query.
// group: where the inventory comes from
//   local   peer to peer / local pickup, best margins
//   used    online used & refurb marketplaces
//   retail  new stock from retailers
//   outlet  open box, refurb, liquidation and surplus
//   builder prebuilt PC makers (useful for "RTX 4070 Super PC" searches)
//   deals   deal and price aggregators
//   comp    price checks only, not inventory (eBay sold, Jawa itself)
// login: true means the site only shows results when you are signed in.
// hints (optional): { card, title, link } CSS selectors if the general reader
//   ever misses a site's listings after a redesign.
const SITES = [
  // Local & peer to peer
  { id: "fbm", name: "Facebook Marketplace", group: "local", login: true, url: "https://www.facebook.com/marketplace/search/?query={q}" },
  { id: "offerup", name: "OfferUp", group: "local", url: "https://offerup.com/search?q={q}" },
  { id: "craigslist", name: "Craigslist", group: "local", url: "https://{city}.craigslist.org/search/sss?query={q}&sort=date" },
  { id: "nextdoor", name: "Nextdoor", group: "local", login: true, url: "https://nextdoor.com/search/for_sale_and_free/?query={q}" },
  { id: "hws", name: "r/hardwareswap", group: "local", url: "https://www.reddit.com/r/hardwareswap/search/?q={q}&restrict_sr=1&sort=new" },

  // Online used & refurb marketplaces
  { id: "ebay_used", name: "eBay (used)", group: "used", url: "https://www.ebay.com/sch/i.html?_nkw={q}&LH_ItemCondition=3000&_sop=15" },
  { id: "ebay_refurb", name: "eBay (refurbished)", group: "used", url: "https://www.ebay.com/sch/i.html?_nkw={q}&LH_ItemCondition=2000%7C2010%7C2020%7C2030&_sop=15" },
  { id: "ebay_auction", name: "eBay (auctions ending)", group: "used", url: "https://www.ebay.com/sch/i.html?_nkw={q}&LH_Auction=1&_sop=1" },
  { id: "mercari", name: "Mercari", group: "used", url: "https://www.mercari.com/search/?keyword={q}" },
  { id: "swappa", name: "Swappa", group: "used", url: "https://swappa.com/search?q={q}" },
  { id: "backmarket", name: "Back Market", group: "used", url: "https://www.backmarket.com/en-us/search?q={q}" },
  { id: "bonanza", name: "Bonanza", group: "used", url: "https://www.bonanza.com/items/search?q[search_term]={q}" },
  { id: "amazon_renewed", name: "Amazon Renewed", group: "used", url: "https://www.amazon.com/s?k={q}+renewed" },
  { id: "gamestop", name: "GameStop", group: "used", url: "https://www.gamestop.com/search/?q={q}" },

  // Retail new
  { id: "amazon", name: "Amazon", group: "retail", url: "https://www.amazon.com/s?k={q}" },
  { id: "newegg", name: "Newegg", group: "retail", url: "https://www.newegg.com/p/pl?d={q}" },
  { id: "bestbuy", name: "Best Buy", group: "retail", url: "https://www.bestbuy.com/site/searchpage.jsp?st={q}" },
  { id: "microcenter", name: "Micro Center", group: "retail", url: "https://www.microcenter.com/search/search_results.aspx?Ntt={q}" },
  { id: "walmart", name: "Walmart", group: "retail", url: "https://www.walmart.com/search?q={q}" },
  { id: "target", name: "Target", group: "retail", url: "https://www.target.com/s?searchTerm={q}" },
  { id: "bh", name: "B&H Photo", group: "retail", url: "https://www.bhphotovideo.com/c/search?q={q}" },
  { id: "adorama", name: "Adorama", group: "retail", url: "https://www.adorama.com/l/?searchinfo={q}" },
  { id: "antonline", name: "Antonline", group: "retail", url: "https://www.antonline.com/Search?q={q}" },
  { id: "costco", name: "Costco", group: "retail", url: "https://www.costco.com/CatalogSearch?keyword={q}" },
  { id: "samsclub", name: "Sam's Club", group: "retail", url: "https://www.samsclub.com/s/{q}" },
  { id: "officedepot", name: "Office Depot", group: "retail", url: "https://www.officedepot.com/a/search/?q={q}" },
  { id: "staples", name: "Staples", group: "retail", url: "https://www.staples.com/{q}/directory_{q}" },
  { id: "abt", name: "Abt", group: "retail", url: "https://www.abt.com/resources/pages/search.php?keywords={q}" },
  { id: "dell", name: "Dell", group: "retail", url: "https://www.dell.com/en-us/search/{q}" },
  { id: "hp", name: "HP Store", group: "retail", url: "https://www.hp.com/us-en/shop/sitesearch?keyword={q}" },
  { id: "lenovo", name: "Lenovo", group: "retail", url: "https://www.lenovo.com/us/en/search?text={q}" },

  // Open box, refurb, liquidation & surplus
  { id: "amazon_warehouse", name: "Amazon Resale (Warehouse)", group: "outlet", url: "https://www.amazon.com/s?k={q}&i=warehouse-deals" },
  { id: "newegg_refurb", name: "Newegg (refurb & open box)", group: "outlet", url: "https://www.newegg.com/p/pl?d={q}+refurbished" },
  { id: "bestbuy_openbox", name: "Best Buy (open box)", group: "outlet", url: "https://www.bestbuy.com/site/searchpage.jsp?st={q}+open+box" },
  { id: "woot", name: "Woot", group: "outlet", url: "https://www.woot.com/search?query={q}" },
  { id: "shopgoodwill", name: "ShopGoodwill", group: "outlet", url: "https://shopgoodwill.com/categories/listing?st={q}" },
  { id: "govdeals", name: "GovDeals", group: "outlet", url: "https://www.govdeals.com/en/search?kWord={q}" },
  { id: "liquidation", name: "Liquidation.com", group: "outlet", url: "https://www.liquidation.com/auction/search?flag=new&query={q}" },

  // Prebuilt PC builders
  { id: "cyberpower", name: "CyberPowerPC", group: "builder", url: "https://www.cyberpowerpc.com/search/?q={q}" },
  { id: "ibuypower", name: "iBuyPower", group: "builder", url: "https://www.ibuypower.com/search?q={q}" },
  { id: "nzxt", name: "NZXT", group: "builder", url: "https://nzxt.com/search?q={q}" },
  { id: "corsair", name: "Corsair", group: "builder", url: "https://www.corsair.com/us/en/search?q={q}" },
  { id: "msi", name: "MSI Store", group: "builder", url: "https://us-store.msi.com/catalogsearch/result/?q={q}" },

  // Deal & price aggregators
  { id: "gshopping", name: "Google Shopping", group: "deals", url: "https://www.google.com/search?udm=28&q={q}" },
  { id: "bingshop", name: "Bing Shopping", group: "deals", url: "https://www.bing.com/shop?q={q}" },
  { id: "pcpp", name: "PCPartPicker", group: "deals", url: "https://pcpartpicker.com/search/?q={q}" },
  { id: "slickdeals", name: "Slickdeals", group: "deals", url: "https://slickdeals.net/newsearch.php?q={q}&searcharea=deals&searchin=first" },
  { id: "bapcs", name: "r/buildapcsales", group: "deals", url: "https://www.reddit.com/r/buildapcsales/search/?q={q}&restrict_sr=1&sort=new" },

  // Price checks (not inventory)
  { id: "ebay_sold", name: "eBay sold (price check)", group: "comp", url: "https://www.ebay.com/sch/i.html?_nkw={q}&LH_Sold=1&LH_Complete=1&_sop=13" },
  { id: "jawa", name: "Jawa.gg (current supply)", group: "comp", url: "https://www.jawa.gg/shop/search?name={q}&sortBy=relevance" },
];

const GROUPS = {
  local:   { label: "Local & peer to peer", color: "#2ea043" },
  used:    { label: "Used marketplaces", color: "#58a6ff" },
  retail:  { label: "Retail new", color: "#a371f7" },
  outlet:  { label: "Open box, refurb & liquidation", color: "#d29922" },
  builder: { label: "Prebuilt PC makers", color: "#f778ba" },
  deals:   { label: "Deal aggregators", color: "#39c5cf" },
  comp:    { label: "Price checks", color: "#8b949e" },
};

if (typeof module !== "undefined") module.exports = { SITES, GROUPS };
