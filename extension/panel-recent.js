// "내가 보낸 문의": the last five cards with a link to each one.
const STORAGE_KEY = "tweezer.recentCards";
const MAX_ENTRIES = 5;

export function createRecentCards({ section, list }) {
  async function read() {
    try {
      const stored = await chrome.storage?.local?.get(STORAGE_KEY);
      const value = stored?.[STORAGE_KEY];
      return Array.isArray(value) ? value : [];
    } catch {
      return [];
    }
  }

  async function render() {
    const entries = await read();
    if (!entries.length) {
      section.hidden = true;
      list.replaceChildren();
      return;
    }
    section.hidden = false;
    list.replaceChildren(...entries.slice(0, MAX_ENTRIES).map((entry) => {
      const li = document.createElement("li");
      li.className = "flex items-center justify-between gap-2 rounded-md border border-base-300/70 px-2.5 py-1.5";
      const label = document.createElement("span");
      label.className = "truncate";
      label.textContent = entry.title || entry.cardUid;
      const link = document.createElement("a");
      link.className = "link link-primary shrink-0";
      link.href = entry.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "열기 ↗";
      li.append(label, link);
      return li;
    }));
  }

  async function push(entry) {
    const prev = await read();
    const next = [entry, ...prev.filter((item) => item.cardUid !== entry.cardUid)].slice(0, MAX_ENTRIES);
    try {
      await chrome.storage?.local?.set({ [STORAGE_KEY]: next });
    } catch { /* the in-memory list still renders */ }
    await render();
  }

  async function clear() {
    try {
      await chrome.storage?.local?.remove(STORAGE_KEY);
    } catch { /* best effort */ }
    await render();
  }

  return { render, push, clear };
}
