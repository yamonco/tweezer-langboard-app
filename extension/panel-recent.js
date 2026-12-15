// "내가 보낸 문의": the last five cards, each with a plain-language status
// chip. States seen while polling stay in memory so older rows keep theirs.
import { friendlyCardState } from "./friendly.js";

const STORAGE_KEY = "tweezer.recentCards";
const MAX_ENTRIES = 5;
const WAITING = Object.freeze({ label: "접수됐어요", tone: "waiting" });

const chipClass = (tone) => (tone === "done" ? "badge-success" : tone === "working" ? "badge-info" : "badge-warning");

export function createRecentCards({ section, list }) {
  const states = new Map();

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
      const chip = document.createElement("span");
      const state = states.get(entry.cardUid) ?? WAITING;
      chip.className = `badge badge-sm shrink-0 ${chipClass(state.tone)}`;
      chip.textContent = state.label;
      const link = document.createElement("a");
      link.className = "link link-primary shrink-0";
      link.href = entry.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "열기 ↗";
      li.append(label, chip, link);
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
    states.clear();
    await render();
  }

  // Remember a polled card's state and return it for the status line.
  function noteState(cardUid, card) {
    const state = friendlyCardState(card);
    states.set(cardUid, state);
    return state;
  }

  return { render, push, clear, noteState };
}
