# PC Part Finder

A Chrome extension built around Jawa's supply problem. Jawa is a marketplace, so its inventory is whatever sellers choose to list. The tool covers the whole loop:

1. **Find** where a part is being sold outside Jawa: one search across 50 marketplaces and retailers, ranked against the eBay sold price, with Jawa's current supply alongside.
2. **Recruit** the sellers behind those listings: one click adds a seller to a pipeline. The extension looks up who they are and scans how much PC gear they list, scores them Hot, Warm or Cold, and tracks them from first message to onboarded.
3. **Convert** their listings: the Listing Kit turns any eBay, Facebook, OfferUp, Reddit or Craigslist listing into a Jawa-ready listing, so saying yes takes a seller five minutes, not an evening.

## Install (2 minutes)

1. Put the `PC Part Finder` folder somewhere you'll keep it, like Documents. Unzip it first if it came as a zip.
2. In Chrome, go to `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked**, click the folder once to highlight it, then click **Select**.
4. Pin it: click the puzzle icon in the toolbar, then the pin next to PC Part Finder.

Updating: replace the folder's files, then click the circular reload arrow on the extension's card in `chrome://extensions`. Your pipeline and search history are kept.

## 1. Find: search 50 sites

* Click the green icon, type a part, and hit **Search all sites**. Or type `parts rtx 4090` in the address bar.
* A helper window opens and runs the searches. Leave it alone; it closes itself when done.
* Sign in to Facebook, OfferUp and Nextdoor once in this Chrome profile. Their results only show when you're signed in.

| Section | What it tells you |
|---|---|
| Site grid | Live status per site: green = listings found, yellow = sign in or bot check needed. Sites with no matches fold away. Click any chip to open that search yourself. |
| Lowest price | Cheapest clean listing (no "for parts", no accessories) and where it is |
| Market price | Median of recent eBay **sold** prices (falls back to the median of live listings) |
| Jawa median today | What this part currently lists for on Jawa.gg |
| Sourcing spread | Jawa median minus the cheapest outside price |
| Deal score | 0 to 100, based on how far the total price (with shipping) sits below market |
| Flags | "risky wording" (for parts, artifacting, bad DisplayPort, untested), "accessory", "multi-model listing" (one listing covering many models, priced at the cheapest), "spec mismatch" (the title's VRAM doesn't fit the model, like a "7900 XTX 20GB" that is really a 7900 XT) and "odd price" (more than half off market, or more than 40% off for Google and Bing Shopping) are hidden by default. Cards that only link back to a search page, like Amazon's "related searches" tiles, are dropped. |

Every used or local listing has two buttons: **+ Recruit** and **Listing kit**.

## 2. Recruit: the seller pipeline

Open it from **Recruit pipeline** in the top bar, or paste any listing URL into the pipeline page.

When you add a seller, the extension:

* reads the listing to find the seller (name, profile, reputation such as eBay feedback or r/hardwareswap trades, join date, location)
* scans their profile or "other items" page and counts how much PC gear they list
* merges listings from the same seller, so a flipper found in three searches shows up once, with all three listings

**Recruit score (0 to 100):** PC inventory on their page (up to 40), several listings in your searches (up to 20), reputation (up to 15), builder or flipper language like "custom builds" or "stress tested" (15), full PCs for sale (10), $1,500+ listed (10), local (5). Hot is 60 or more, Warm is 30 or more.

**Working the pipeline:**

* **Stages:** To contact → Messaged → Replied → Onboarded (or Not a fit). Moving to Messaged sets a follow up for 3 days out, and due follow ups float to the top.
* **Copy message:** pick a template (local seller, volume seller or builder, r/hardwareswap trader). The best fit is starred, and it fills in their name, item, platform and inventory count. Paste it into the seller's chat yourself. Nothing is sent automatically.
* **Message templates:** edit them to your voice. Variables: `{first} {name} {item} {price} {platform} {items} {count}`.
* **Metrics:** sellers in pipeline, messaged, reply rate, onboarded, PC items in the open pipeline, and PC items brought to Jawa.
* **Export CSV** for a spreadsheet or CRM.

## 3. Convert: the Listing Kit

Click **Listing kit** on any search result or pipeline listing, paste a URL into the kit page, or right click any listing page and choose **PC Part Finder: build listing kit**.

The kit gives you:

* **Title** cleaned for Jawa: no "OBO / LOCAL ONLY / L@@K" noise or all caps. Gaming PCs get a spec headline, e.g. `Gaming PC | Ryzen 7 7800X3D | RTX 4070 Super | 32GB DDR5 | 2TB NVMe`.
* **Category, condition and detected specs** (CPU, GPU, VRAM, RAM, storage, motherboard, PSU), all editable. Use them to pick the right product in Jawa's parts database.
* **Description** rebuilt for Jawa. Phone numbers, emails, Venmo / Zelle / cash asks and "local pickup only" notes are removed, since Jawa handles payment and shipping.
* **Price** with the seller payout after Jawa's 12% fees, compared against the seller's ask, the eBay sold median, live listings and Jawa's own median (from your Part Finder searches).
* **Photos** from the listing, with **Download all** into `Downloads/PC Part Finder kits/<item>`.
* **Copy full listing**, **Open Jawa "List an item"**, and **Add this seller to pipeline**.

Use it as a closing tool: send a recruited seller their listing, already rebuilt for Jawa.

## Jawa seller terms used

From jawa.gg (October 2026): 3% payment processing plus a 9% platform fee for sellers who joined after 9/12/23 (12% total), no listing fees, prepaid shipping label emailed when an item sells, payout 2 days after the buyer receives the item, buyer protection on every order. Change `JAWA.feePct` in `lib.js` if the fees change.

## The 50 sites

* **Local and peer to peer:** Facebook Marketplace, OfferUp, Craigslist (city setting), Nextdoor, r/hardwareswap
* **Used marketplaces:** eBay used, eBay refurbished, eBay auctions ending soon, Mercari, Swappa, Back Market, Bonanza, Amazon Renewed, GameStop
* **Retail new:** Amazon, Newegg, Best Buy, Micro Center, Walmart, Target, B&H, Adorama, Antonline, Costco, Sam's Club, Office Depot, Staples, Abt, Dell, HP, Lenovo
* **Open box, refurb and liquidation:** Amazon Resale, Newegg refurb, Best Buy open box, Woot, ShopGoodwill, GovDeals, Liquidation.com
* **Prebuilt PC makers:** CyberPowerPC, iBuyPower, NZXT, Corsair, MSI Store
* **Deal aggregators:** Google Shopping, Bing Shopping, PCPartPicker, Slickdeals, r/buildapcsales
* **Price checks (not inventory):** eBay sold listings, Jawa.gg

## How it works

There are no servers and no API keys. Everything runs in your own Chrome with your own logins. The extension opens normal search and listing pages in the background and reads them the way you would. General purpose readers handle any site layout:

* split prices (`$` `869` `.99`), strike-through prices, monthly payment prices, `+$25 delivery` shipping lines
* slow and lazy loaded pages, bot checks and sign in walls (reported, not silently skipped)
* stuck sites: each site gets 40 seconds at most, then the run moves on (keeping anything that had loaded). **Stop** ends a search right away.
* model precision: `4070` won't match `4070 Ti`, and `4070 Super` won't match a plain `4070`
* seller profiles on eBay, Facebook, OfferUp, Mercari, Reddit, Swappa and Jawa, plus descriptions inside eBay's embedded frame

## Tested

* Live in Chrome: Newegg, eBay and Facebook Marketplace search results; eBay and Facebook listing pages (seller, reputation, price, condition, specs, photos).
* End to end in Chromium against simulated sites: search (50 sites, 17 seconds), recruiting 5 listings at once (merged into 4 sellers, scored correctly), the pipeline (stage changes, follow ups, message copy), and listing kits for a Facebook PC build and an eBay GPU (contact info and payment asks scrubbed).

## Notes

* Sites change their pages. If a site starts showing "none" for searches that clearly have results, give it a `hints` entry in `sites.js` with CSS selectors for its listing card, title and link.
* Be a good citizen: the default speed opens 5 sites at a time, and seller lookups run one at a time. Send outreach messages yourself, at a human pace, and follow each platform's rules on unsolicited messages.
* Everything stays in your browser (chrome.storage). Export CSV to share or back up the pipeline.

## Files

| File | Role |
|---|---|
| `manifest.json` | Extension config (Manifest V3) |
| `background.js` | Toolbar button, `jawa` address bar keyword, right click menu |
| `app.html/.css/.js` | Search page, results dashboard and search orchestrator |
| `pipeline.html/.css/.js` | Recruit pipeline |
| `listing.html/.css/.js` | Listing Kit |
| `lib.js` | Shared: page reading, pipeline data model, scoring, templates, Jawa fees |
| `extract.js` | Reader for search results pages |
| `item.js` | Reader for single listing pages and seller profiles |
| `sites.js` | The 50 sites and their search URLs |
