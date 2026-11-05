// Toolbar button and "parts" address bar keyword open PC Part Finder.
// Right click menu on any page: build a listing kit, or add the seller to the pipeline.
const page = p => chrome.runtime.getURL(p);

async function openApp(query) {
  const APP = page("app.html");
  const url = query ? `${APP}?q=${encodeURIComponent(query)}` : APP;
  const [existing] = await chrome.tabs.query({ url: APP + "*" });
  if (existing && !query) {
    await chrome.tabs.update(existing.id, { active: true });
    await chrome.windows.update(existing.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url });
  }
}

chrome.action.onClicked.addListener(() => openApp());
chrome.omnibox.onInputEntered.addListener(text => openApp(text.trim()));
chrome.omnibox.setDefaultSuggestion({ description: "Search 50 sites for %s with PC Part Finder" });

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: "jawa-kit", title: "PC Part Finder: build listing kit", contexts: ["page", "link"] });
    chrome.contextMenus.create({ id: "jawa-recruit", title: "PC Part Finder: add seller to recruit pipeline", contexts: ["page", "link"] });
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const target = info.linkUrl || info.pageUrl || (tab && tab.url);
  if (!target || !/^https?:/.test(target)) return;
  if (info.menuItemId === "jawa-kit") chrome.tabs.create({ url: page("listing.html") + "?url=" + encodeURIComponent(target) });
  if (info.menuItemId === "jawa-recruit") chrome.tabs.create({ url: page("pipeline.html") + "?add=" + encodeURIComponent(target) });
});
