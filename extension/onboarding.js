// First-run tour and the help modal. They teach the three steps every user
// must learn without a manual: click the part to fix, describe it, press
// 보내기. Nothing here touches the DOM at import time; mountTour and openHelp
// do all rendering into whatever container the caller passes as `root`.

export const TOUR_VERSION = 1;

const STORAGE_KEY = "tweezer.tourSeen";

// Used when chrome.storage.local is missing (tests, plain browser hosts).
const memoryStore = new Map();

const STEPS = [
  {
    title: "고치고 싶은 곳을 클릭하거나 드래그하세요",
    text: "마우스를 옮기면 보라색 테두리가 나타나요. 클릭하면 담겨요. 드래그하면 끌어낸 영역이 그대로 담겨요.",
    art: "pick",
    label: "페이지에서 보라색 테두리로 고칠 곳을 클릭하는 그림",
  },
  {
    title: "말로 하거나 글로 적어 주세요",
    text: "마이크 버튼을 누르고 말하면 글이 써져요. 글로 써도 돼요.",
    art: "voice",
    label: "마이크 버튼을 누르고 말로 의견을 남기는 그림",
  },
  {
    title: "보내기만 누르면 끝!",
    text: "담은 내용을 확인하고 보내면 관리자가 확인해요.",
    art: "send",
    label: "보내기 버튼과 초록색 확인 표시가 있는 그림",
  },
];

const FAQ = [
  { q: "아이콘이 안 보여요", a: "주소창 오른쪽의 퍼즐 조각을 누르고 Tweezer 옆의 📌를 눌러 주세요." },
  { q: "로그인이 풀렸어요", a: "다시 로그인하면 하던 작업을 이어갈 수 있어요." },
  { q: "보냈는지 어떻게 알아요?", a: "패널 아래 '내가 보낸 문의'에서 상태를 볼 수 있어요." },
];

// --- Seen-mark storage (never throws) ---------------------------------------------------------

function resolveStorage(storage) {
  if (storage) return storage;
  if (globalThis.chrome?.storage?.local) return globalThis.chrome.storage.local;
  return {
    get: async (key) => ({ [key]: memoryStore.get(key) }),
    set: async (values) => {
      for (const [name, value] of Object.entries(values)) memoryStore.set(name, value);
    },
  };
}

export async function shouldShowTour({ storage, key = STORAGE_KEY } = {}) {
  try {
    const stored = await resolveStorage(storage).get(key);
    const seen = stored?.[key];
    // Anything unreadable counts as unseen, so first-time users never miss the tour.
    return !(typeof seen === "number" && Number.isFinite(seen) && seen >= TOUR_VERSION);
  } catch {
    return true;
  }
}

export async function markTourSeen({ storage, key = STORAGE_KEY } = {}) {
  try {
    await resolveStorage(storage).set({ [key]: TOUR_VERSION });
  } catch {
    // Losing the mark only replays the tour once more; nothing to recover.
  }
}

// --- Illustrations ----------------------------------------------------------------------------

// Shared pointer arrow, placed with a transform in each scene.
const CURSOR = '<path d="M0 0v21l5-4.2 3.2 7.8 3.9-1.6-3.2-7.6 6.2-.9z" fill="#222321" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/>';

// Flat scenes in the panel palette; the var(--ob-*) colors come from onboarding.css
// and follow light/dark mode like the rest of the panel.
const ART = {
  pick: `
    <rect x="38" y="8" width="164" height="134" rx="10" fill="var(--ob-paper)" stroke="var(--ob-line)" stroke-width="2"/>
    <rect x="56" y="26" width="66" height="9" rx="4.5" fill="var(--ob-line)"/>
    <rect x="56" y="48" width="128" height="8" rx="4" fill="var(--ob-soft)"/>
    <rect x="56" y="62" width="102" height="8" rx="4" fill="var(--ob-soft)"/>
    <rect x="56" y="88" width="104" height="30" rx="7" fill="#7c3aed" fill-opacity="0.14" stroke="#7c3aed" stroke-width="3"/>
    <rect x="66" y="99" width="56" height="8" rx="4" fill="#7c3aed" fill-opacity="0.55"/>
    <g transform="translate(150 102)">${CURSOR}</g>`,
  voice: `
    <rect x="28" y="20" width="184" height="112" rx="12" fill="var(--ob-paper)" stroke="var(--ob-line)" stroke-width="2"/>
    <rect x="44" y="36" width="102" height="44" rx="10" fill="var(--ob-soft)"/>
    <path d="M60 80l9 10 9-10z" fill="var(--ob-soft)"/>
    <rect x="56" y="48" width="78" height="7" rx="3.5" fill="var(--ob-line)"/>
    <rect x="56" y="61" width="54" height="7" rx="3.5" fill="var(--ob-line)"/>
    <path d="M156 58a9 9 0 0 1 0 18M164 50a16 16 0 0 1 0 32" fill="none" stroke="#7c3aed" stroke-width="3" stroke-linecap="round"/>
    <circle cx="172" cy="100" r="23" fill="#7c3aed"/>
    <rect x="167" y="87" width="10" height="18" rx="5" fill="#fff"/>
    <path d="M162 98a10 10 0 0 0 20 0" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/>
    <path d="M172 108v6" stroke="#fff" stroke-width="3" stroke-linecap="round"/>`,
  send: `
    <rect x="36" y="50" width="126" height="48" rx="12" fill="#7c3aed"/>
    <text x="99" y="81" text-anchor="middle" fill="#fff" font-size="21" font-weight="700">보내기</text>
    <circle cx="186" cy="74" r="26" fill="#22c55e"/>
    <path d="M174 74l9 9 15-16" fill="none" stroke="#fff" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>
    <rect x="52" y="112" width="84" height="8" rx="4" fill="var(--ob-soft)"/>
    <rect x="52" y="126" width="58" height="8" rx="4" fill="var(--ob-soft)"/>
    <g transform="translate(150 88)">${CURSOR}</g>`,
};

// --- Small DOM helpers ------------------------------------------------------------------------

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function art(kind, label) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 240 150");
  svg.setAttribute("class", "ob-art");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", label);
  svg.innerHTML = ART[kind];
  return svg;
}

// Keep Tab (and Shift+Tab) cycling inside the open dialog.
function trapTab(container, event) {
  if (event.key !== "Tab") return;
  const focusable = [...container.querySelectorAll("button")].filter((node) => !node.disabled);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

// --- Tour -------------------------------------------------------------------------------------

export function mountTour(root, { onDone = () => {} } = {}) {
  if (!root?.appendChild) return { close() {} };

  let index = 0;
  let settled = false;
  let open = true;

  const overlay = el("div", "ob-overlay");
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", "Tweezer 사용 방법");

  const skip = el("button", "ob-skip", "건너뛰기");
  skip.type = "button";

  const card = el("div", "ob-card");
  const slides = STEPS.map((step, at) => {
    const slide = el("div", "ob-slide");
    slide.append(art(step.art, step.label), el("h2", "ob-title", step.title), el("p", "ob-text", step.text));
    slide.hidden = at !== 0;
    return slide;
  });
  const dots = el("div", "ob-dots");
  dots.setAttribute("aria-hidden", "true");
  const dotNodes = STEPS.map(() => el("span", "ob-dot"));
  dots.append(...dotNodes);

  const next = el("button", "ob-primary", "다음");
  next.type = "button";
  card.append(...slides, dots, next);

  const wrap = el("div", "ob-wrap");
  wrap.append(skip, card);
  overlay.append(wrap);

  function show(at) {
    index = at;
    slides.forEach((slide, i) => { slide.hidden = i !== at; });
    dotNodes.forEach((dot, i) => dot.classList.toggle("is-active", i === at));
    next.textContent = at === STEPS.length - 1 ? "시작하기" : "다음";
    // Returning focus to the primary button keeps the keyboard flow on one key.
    next.focus({ preventScroll: true });
  }

  // Skipped and finished both count as "done"; a bare close() does not.
  function settle() {
    if (settled) return;
    settled = true;
    onDone();
  }

  function close() {
    if (!open) return;
    open = false;
    overlay.remove();
    document.removeEventListener("keydown", onKey);
  }

  function onKey(event) {
    trapTab(overlay, event);
    if (event.key === "Escape") {
      event.preventDefault();
      settle();
      close();
    }
  }

  skip.addEventListener("click", () => { settle(); close(); });
  next.addEventListener("click", () => {
    if (index === STEPS.length - 1) {
      settle();
      close();
    } else {
      show(index + 1);
    }
  });
  document.addEventListener("keydown", onKey);

  root.append(overlay);
  next.focus({ preventScroll: true });
  return { close };
}

// --- Help -------------------------------------------------------------------------------------

export function openHelp(root, { helpContact = "", onClose = () => {} } = {}) {
  if (!root?.appendChild) return { close() {} };

  let settled = false;
  let open = true;

  const scrim = el("div", "ob-scrim");
  scrim.setAttribute("role", "dialog");
  scrim.setAttribute("aria-modal", "true");
  scrim.setAttribute("aria-label", "도움말");

  const modal = el("div", "ob-modal");
  modal.append(el("h2", "ob-title", "도움말"));

  const steps = el("ol", "ob-steps");
  STEPS.forEach((step, at) => {
    const li = el("li", "ob-step");
    const body = el("div", "ob-step-body");
    body.append(el("p", "ob-step-title", step.title), el("p", "ob-step-text", step.text));
    li.append(el("span", "ob-step-num", String(at + 1)), art(step.art, step.label), body);
    steps.append(li);
  });
  modal.append(steps);

  const faq = el("section", "ob-faq");
  faq.append(el("h3", "ob-faq-title", "자주 묻는 질문"));
  for (const { q, a } of FAQ) {
    const item = el("div", "ob-faq-item");
    item.append(el("p", "ob-faq-q", q), el("p", "ob-faq-a", a));
    faq.append(item);
  }
  modal.append(faq);

  if (helpContact) {
    const contact = el("div", "ob-contact");
    contact.append(el("strong", "ob-contact-label", "혼자 하기 어려우면 전화 주세요"));
    contact.append(el("span", "ob-contact-number", helpContact));
    modal.append(contact);
  }

  const closeBtn = el("button", "ob-primary ob-wide", "닫기");
  closeBtn.type = "button";
  modal.append(closeBtn);
  scrim.append(modal);

  function settle() {
    if (settled) return;
    settled = true;
    onClose();
  }

  function close() {
    if (!open) return;
    open = false;
    scrim.remove();
    document.removeEventListener("keydown", onKey);
  }

  // Only a user close (button or Escape) reports back; an outside close() stays quiet,
  // matching the tour's onDone contract.
  function userClose() {
    settle();
    close();
  }

  function onKey(event) {
    trapTab(scrim, event);
    if (event.key === "Escape") {
      event.preventDefault();
      userClose();
    }
  }

  closeBtn.addEventListener("click", userClose);
  document.addEventListener("keydown", onKey);

  root.append(scrim);
  closeBtn.focus({ preventScroll: true });
  return { close };
}
