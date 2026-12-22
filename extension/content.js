const scope = globalThis;
if (!scope.tweezerController) {
  scope.tweezerController = true;
  let hover = null;
  let restoring;
  let picking = false;
  let recording = false;
  // Typed values are only reported when the panel explicitly asked for them; the default is off.
  let includeValues = false;
  // True between payload:pick and the panel's reply: screenshots must stay free of Tweezer UI.
  let pickPending = false;
  // A drag on the page in progress; the rectangle it draws becomes a pick of its own.
  let drag = null;
  let dragBox = null;
  let regionPickedAt = 0;
  const DRAG_MIN = 8; // px in both directions; anything less is a click on what is under the pointer
  let popover = null;
  let banner = null;
  let toast = null;
  let toastTimer = 0;
  let sequence = 0;
  // Quick phrase chips shown in the comment box; the panel provides them on pick:start.
  let phrases = [];
  const pins = new Map();

  const escapeIdent = (value) => {
    if (typeof CSS !== "undefined" && typeof CSS.escape === "function") return CSS.escape(value);
    return String(value).replace(/[^a-zA-Z0-9_-]/g, "\\$&");
  };

  const buildSelector = (element) => {
    if (!(element instanceof Element)) return "";
    if (element.id) return `#${escapeIdent(element.id)}`;
    const testId = element.getAttribute("data-testid") || element.getAttribute("data-test-id");
    if (testId) return `${element.localName}[data-testid="${escapeIdent(testId)}"]`;
    const parts = [];
    let current = element;
    while (current && current.nodeType === 1 && current !== document.body && current !== document.documentElement && parts.length < 4) {
      let segment = current.localName;
      if (current.id) {
        parts.unshift(`#${escapeIdent(current.id)}`);
        break;
      }
      const classes = Array.from(current.classList)
        .filter((name) => name && !name.startsWith("tweezer-") && name.length <= 32)
        .slice(0, 2);
      if (classes.length) segment += "." + classes.map(escapeIdent).join(".");
      const parent = current.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter((child) => child.localName === current.localName);
        if (siblings.length > 1) {
          segment += `:nth-of-type(${siblings.indexOf(current) + 1})`;
        }
      }
      parts.unshift(segment);
      current = parent;
    }
    return parts.join(" > ");
  };

  const formatElementLabel = (element) => {
    let label = element.localName;
    if (element.id) label += `#${element.id}`;
    else if (element.classList.length) label += `.${Array.from(element.classList).slice(0, 2).join(".")}`;
    return label.slice(0, 48);
  };

  // ---- What a pick says about its element and where it sits on the page ----

  // Text as one line, cut to a length that still tells the reader where to look.
  const clipText = (value, limit) => {
    const text = String(value ?? "").replace(/\s+/g, " ").trim();
    return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
  };
  const attributeText = (element, name) => clipText(element.getAttribute(name), 160);

  // The role assistive technology announces: the declared one, or the tag's own.
  const IMPLICIT_ROLES = {
    a: "link", area: "link", button: "button", dialog: "dialog", form: "form", img: "img", main: "main",
    nav: "navigation", aside: "complementary", search: "search", tab: "tab", tabpanel: "tabpanel",
    table: "table", ul: "list", ol: "list", li: "listitem", textarea: "textbox", output: "status",
    progress: "progressbar", meter: "meter", option: "option", fieldset: "group", summary: "button",
  };
  const INPUT_ROLES = {
    button: "button", submit: "button", reset: "button", image: "button", checkbox: "checkbox", radio: "radio",
    range: "slider", search: "searchbox", number: "spinbutton", email: "textbox", tel: "textbox", text: "textbox", url: "textbox",
  };
  const roleOf = (element) => {
    if (/^h[1-6]$/.test(element.localName)) return "heading";
    const declared = element.getAttribute("role");
    if (declared) return clipText(declared.split(/\s+/)[0], 40);
    const tag = element.localName;
    if (tag === "input") {
      const role = INPUT_ROLES[(element.getAttribute("type") || "text").toLowerCase()] || "";
      return role === "textbox" && element.hasAttribute("list") ? "combobox" : role;
    }
    if (tag === "select") return element.multiple || Number(element.getAttribute("size")) > 1 ? "listbox" : "combobox";
    if ((tag === "a" || tag === "area") && !element.hasAttribute("href")) return "";
    return IMPLICIT_ROLES[tag] || "";
  };

  // A simplified accessible name — what a label, an aria attribute, a tooltip or a
  // placeholder calls the element — with where that name came from. What the element
  // shows is `text` already, and a typed value is never read.
  const namedBy = (element) => {
    const by = element.getAttribute("aria-labelledby");
    if (by) {
      const label = clipText(by.split(/\s+/).map((id) => document.getElementById(id)?.textContent || "").join(" "), 160);
      if (label) return { label, source: "aria-labelledby" };
    }
    const declared = attributeText(element, "aria-label");
    if (declared) return { label: declared, source: "aria-label" };
    const tag = element.localName;
    if (tag === "fieldset" || ["input", "select", "textarea", "output", "meter", "progress"].includes(tag)) {
      const label = clipText(Array.from(tag === "fieldset" ? element.querySelectorAll(":scope > legend") : element.labels || [])
        .map((node) => node.textContent).join(" "), 160);
      if (label) return { label, source: tag === "fieldset" ? "legend" : "label" };
    }
    if (tag === "img" || (tag === "input" && element.getAttribute("type")?.toLowerCase() === "image")) {
      const alt = attributeText(element, "alt");
      if (alt) return { label: alt, source: "alt" };
    }
    const title = attributeText(element, "title");
    if (title) return { label: title, source: "title" };
    const placeholder = attributeText(element, "placeholder");
    if (placeholder) return { label: placeholder, source: "placeholder" };
    return null;
  };

  // Attributes a test or a build names an element by, looked for in this order.
  const TEST_ID_ATTRIBUTES = ["data-testid", "data-test-id", "data-test", "data-qa", "data-cy", "data-automation-id", "data-id"];

  // An XPath literal, quoted so a quote in an id cannot end it early.
  const xpathLiteral = (value) => !value.includes("'") ? `'${value}'`
    : !value.includes('"') ? `"${value}"`
      : `concat('${value.split("'").join("', \"'\", '")}')`;

  // An XPath that stops at the nearest ancestor with an id: short, and it stays
  // true whatever changes elsewhere on the page. It is written to be pasted as it
  // is: an id is one on the page, so the path is found from anywhere; with no id
  // on the way up, it starts at the root.
  const xpathOf = (element) => {
    const steps = [];
    for (let node = element; node && node.nodeType === 1 && node !== document.documentElement; node = node.parentElement) {
      if (node.id) {
        steps.unshift(`${node.localName}[@id=${xpathLiteral(node.id)}]`);
        return `//${steps.join("/")}`;
      }
      const siblings = node.parentElement ? Array.from(node.parentElement.children).filter((child) => child.localName === node.localName) : [];
      steps.unshift(siblings.length > 1 ? `${node.localName}[${siblings.indexOf(node) + 1}]` : node.localName);
      // Too long to be of use whole: its end is kept, and the dots say where it was cut.
      if (steps.join("/").length > 360) return `/…/${steps.join("/")}`;
    }
    return steps.length ? `/${steps.join("/")}` : "";
  };

  // The nearest ancestors a person can find on the page, nearest first: each by what names it.
  const ancestorPath = (element) => {
    const path = [];
    for (let node = element.parentElement; node && node.nodeType === 1 && node !== document.body && path.length < 5; node = node.parentElement) {
      const test = TEST_ID_ATTRIBUTES.find((attribute) => node.getAttribute(attribute)?.trim());
      const described = node.id ? `${node.localName}#${clipText(node.id, 60)}`
        : test ? `${node.localName}[${test}="${clipText(node.getAttribute(test), 40)}"]`
          : node.hasAttribute("name") ? `${node.localName}[name="${clipText(node.getAttribute("name"), 40)}"]`
            : "";
      if (described) path.push(described);
    }
    return path;
  };

  // Where the element sits by the headings a reader sees above it: the nearest
  // one, then the bigger ones above that.
  const headingTrail = (element) => {
    const before = Array.from(document.querySelectorAll("h1,h2,h3,h4,h5,h6,[role=heading]"))
      .filter((heading) => heading.getClientRects().length && (heading.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING));
    const trail = [];
    let rank = Infinity;
    for (const heading of before.slice().reverse()) {
      const level = /^h([1-6])$/.exec(heading.localName);
      const at = level ? Number(level[1]) : Number(heading.getAttribute("aria-level")) || 2;
      const text = clipText(heading.textContent, 80);
      if (at >= rank || !text) continue;
      rank = at;
      trail.unshift(text);
      if (trail.length === 3 || at === 1) break;
    }
    return trail;
  };

  // The nearest parts of the page layout around the element, nearest first: each by role, and by name when it has one.
  const LANDMARK_ROLES = new Set(["main", "navigation", "complementary", "dialog", "alertdialog", "region", "search", "form", "tablist", "tree", "grid"]);
  const landmarkOf = (element) => {
    const found = [];
    for (let node = element; node && node.nodeType === 1 && node !== document.body && found.length < 2; node = node.parentElement) {
      const named = node.hasAttribute("aria-label") || node.hasAttribute("aria-labelledby");
      const role = roleOf(node) || (node.localName === "section" && named ? "region" : "");
      if (!LANDMARK_ROLES.has(role)) continue;
      const name = namedBy(node)?.label;
      found.push(name ? `${role}: ${name}` : role);
    }
    return found.join(" › ");
  };

  // The list row or item the element belongs to: which of many "취소" buttons this is.
  // What the row itself offers to click is left out, as it is not a description of the row.
  const ITEM_ANCESTORS = "tr, [role=row], li, [role=listitem], article, [role=article]";
  const ITEM_NOISE = "button, a, [role=button], script, style, [hidden], [aria-hidden=true]";
  // A cell, and anything laid out on its own, is a part of its own: read as one text, a row runs its columns together.
  const ITEM_CELLS = "th, td, [role=cell], [role=gridcell], [role=columnheader], [role=rowheader]";
  const ON_THE_LINE = new Set(["inline", "inline-block", "inline-flex", "inline-grid", "inline-table", "contents", "none"]);
  const itemOf = (element) => {
    const item = element.closest(ITEM_ANCESTORS);
    if (!item || item === element) return "";
    const parts = [];
    let words = "";
    const part = () => { parts.push(clipText(words)); words = ""; };
    const read = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType === 3) words += child.nodeValue;
        else if (child.nodeType === 1 && !child.matches(ITEM_NOISE)) {
          const apart = child.matches(ITEM_CELLS) || !ON_THE_LINE.has(getComputedStyle(child).display);
          if (apart) part();
          read(child);
          if (apart) part();
        }
      }
    };
    read(item);
    part();
    return clipText(parts.filter(Boolean).join(" · "), 160);
  };

  const statesOf = (element) => {
    const aria = (name) => element.getAttribute(`aria-${name}`);
    const states = [];
    if (element.disabled || aria("disabled") === "true") states.push("disabled");
    if (element.checked || aria("checked") === "true") states.push("checked");
    if (element.selected || aria("selected") === "true") states.push("selected");
    if (aria("expanded") !== null) states.push(aria("expanded") === "true" ? "expanded" : "collapsed");
    if (aria("pressed") === "true") states.push("pressed");
    if (element.required || aria("required") === "true") states.push("required");
    if (element.readOnly || aria("readonly") === "true") states.push("readonly");
    if (aria("invalid") === "true") states.push("invalid");
    if (element === document.activeElement) states.push("focused");
    return states;
  };

  // What a field accepts, as the page declares it; never what was typed into it.
  const RULE_ATTRIBUTES = ["maxlength", "minlength", "min", "max", "step", "pattern", "accept", "autocomplete", "inputmode"];
  const rulesOf = (element) => RULE_ATTRIBUTES
    .filter((name) => element.hasAttribute(name) && element.getAttribute(name) !== "off")
    .map((name) => `${name}=${clipText(element.getAttribute(name), 40)}`);

  // Everything known about the picked element and its place, as short facts;
  // a fact that is missing is left out.
  const describeElement = (element, selector) => {
    const out = {};
    const fact = (key, value) => { if (value) out[key] = value; };
    fact("id", clipText(element.id, 120));
    fact("name", attributeText(element, "name"));
    if (["input", "button"].includes(element.localName)) fact("type", attributeText(element, "type"));
    fact("role", roleOf(element));
    const named = namedBy(element);
    if (named) {
      fact("label", named.label);
      out.label_source = named.source;
    }
    if (named?.source !== "placeholder") fact("placeholder", attributeText(element, "placeholder"));
    if (["a", "area"].includes(element.localName)) fact("href", clipText(element.href, 500));
    const form = element.form || element.closest("form");
    fact("form", clipText([form?.id, form?.getAttribute("name")].filter(Boolean).join(" · "), 120));
    const testIds = Object.fromEntries(TEST_ID_ATTRIBUTES
      .filter((attribute) => element.getAttribute(attribute)?.trim())
      .map((attribute) => [attribute, clipText(element.getAttribute(attribute), 120)]));
    if (Object.keys(testIds).length) out.test_id = testIds;
    fact("xpath", xpathOf(element));
    const path = ancestorPath(element);
    if (path.length) out.path = path;
    Object.assign(out, whereOnPage(element));
    fact("item", itemOf(element));
    const classes = Array.from(element.classList).filter((name) => !name.startsWith("tweezer-")).slice(0, 6).map((name) => clipText(name, 40));
    if (classes.length) out.classes = classes;
    const states = statesOf(element);
    if (states.length) out.states = states;
    const rules = rulesOf(element);
    if (rules.length) out.rules = rules;
    if (selector) {
      try {
        const found = document.querySelectorAll(selector);
        out.matches = { count: found.length, index: Array.prototype.indexOf.call(found, element) + 1 };
      } catch {
        // A selector this page's engine refuses still names the element for a reader; only its uniqueness is unknown.
      }
    }
    return out;
  };

  // The part of the page around a point or an element: its section by headings and its layout region.
  const whereOnPage = (element) => {
    if (!(element instanceof Element)) return {};
    const section = headingTrail(element);
    const landmark = landmarkOf(element);
    return { ...(section.length ? { section } : {}), ...(landmark ? { landmark } : {}) };
  };

  // Where a rectangle sits in the document: in pixels, as a share of it, and after how much scrolling.
  const placeOf = (rect) => {
    const width = rootWidth();
    const height = rootHeight();
    const share = (value, whole) => whole > 0 ? Math.round(Math.min(Math.max(value / whole, 0), 1) * 1000) / 10 : 0;
    return {
      scroll: { x: Math.round(scrollX), y: Math.round(scrollY) },
      document: { width, height },
      relative: { x: share(rect.x + rect.width / 2, width), y: share(rect.y + rect.height / 2, height) },
      dpr: Math.round((devicePixelRatio || 1) * 100) / 100,
    };
  };

  const send = (message, callback) => {
    try {
      const pending = chrome.runtime.sendMessage(message, callback);
      if (pending?.catch) pending.catch(() => {});
    } catch {
      // The panel was closed; there is nobody to notify.
    }
  };

  // After the extension is updated or reloaded, this copy of the script stays in the page but can no longer reach the panel. Left alone it would keep taking the person's clicks and hold its picture of an earlier pick over the page, so the first event it sees makes it take everything down and stay quiet; the copy the panel injects next then has the page to itself.
  let retired = false;
  const detached = () => {
    if (retired) return true;
    if (chrome.runtime?.id) return false;
    retired = true;
    picking = false;
    recording = false;
    closePopover();
    stopHover();
    removeBanner();
    removeToast();
    for (const id of [...pins.keys()]) removePin(id);
    // The pin layer is found through the page, so an empty one goes and the next copy starts clean.
    const layer = document.querySelector(":root > [data-tweezer-pins]");
    if (layer && !layer.childElementCount) layer.remove();
    removeEventListener("input", onRecordingInput, true);
    removeEventListener("scroll", scheduleRelayout, true);
    removeEventListener("resize", scheduleRelayout);
    return true;
  };

  // The microphone permission is the extension's, not this page's, and Chrome
  // shows no prompt for it here: the panel answers "denied", and the next mic
  // click asks the service worker for the permission tab instead. The message
  // name mirrors mic-permission.js; this classic script cannot import it.
  const MIC_RESULT = "tweezer:mic-result";
  const MIC_NEEDS_ALLOW = "처음에 한 번 마이크를 허용해야 해요. 마이크 버튼을 다시 누르면 허용 창이 열려요.";
  const MIC_OPENING = "새 탭이 열려요. 거기서 '허용'을 눌러 주세요.";
  const MIC_GRANTED = "마이크를 쓸 수 있어요. 마이크 버튼을 누르고 말해 주세요.";
  const MIC_STILL_DENIED = "마이크가 아직 막혀 있어요. 컴퓨터의 마이크 설정을 확인한 뒤 다시 눌러 주세요.";
  const MIC_UNAVAILABLE = "마이크를 시작하지 못했어요. 마이크를 연결한 뒤 다시 눌러 주세요.";
  // The panel holds the microphone, so this page cannot show real levels; moving
  // bars next to the words still say "you are being heard".
  const LISTENING_MARKUP = '<span class="bars" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>말씀하세요… ■ 버튼으로 끄세요';

  const nestedScrollAreas = () => Array.from(document.querySelectorAll("body *")).filter((element) => {
    if (element === document.scrollingElement) return false;
    if (element.clientWidth < 1 || element.clientHeight < 1) return false;
    const bounds = element.getBoundingClientRect();
    if (bounds.bottom <= 0 || bounds.right <= 0 || bounds.top >= innerHeight || bounds.left >= innerWidth) return false;
    const style = getComputedStyle(element);
    return element.scrollHeight > element.clientHeight + 2 && /auto|scroll/.test(style.overflowY)
      || element.scrollWidth > element.clientWidth + 2 && /auto|scroll/.test(style.overflowX);
  });

  const rootWidth = () => Math.max(document.documentElement.scrollWidth, document.body?.scrollWidth || 0);
  const rootHeight = () => Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight || 0);

  const clip = (target) => {
    const bounds = target.getBoundingClientRect();
    return {
      left: bounds.left + target.clientLeft,
      top: bounds.top + target.clientTop,
      width: target.clientWidth,
      height: target.clientHeight,
    };
  };

  const metrics = () => {
    const target = restoring?.target;
    return {
      width: innerWidth,
      height: innerHeight,
      x: target?.scrollLeft ?? scrollX,
      y: target?.scrollTop ?? scrollY,
      page_width: target?.clientWidth ?? rootWidth(),
      page_height: target?.scrollHeight ?? rootHeight(),
      clip: target && target.isConnected ? clip(target) : void 0,
      nested_scroll: nestedScrollAreas().some((area) => area !== target),
    };
  };

  // Everything Tweezer draws into the page carries this attribute, so the picker can ignore its own UI.
  const isOwnUi = (node) => node instanceof Element && node.closest("[data-tweezer-ui]") !== null;

  const pinLayer = () => {
    let layer = document.querySelector(":root > [data-tweezer-pins]");
    if (!layer) {
      layer = document.createElement("div");
      layer.setAttribute("data-tweezer-ui", "");
      layer.setAttribute("data-tweezer-pins", "");
      layer.setAttribute("aria-hidden", "true");
      Object.assign(layer.style, { position: "absolute", top: "0", left: "0", width: "0", height: "0", pointerEvents: "none", zIndex: "2147483645" });
      document.documentElement.append(layer);
    }
    return layer;
  };

  // A pin follows its element, or the rectangle a drag drew when there is no element.
  const pinBox = (entry) => {
    if (entry.target) {
      const box = entry.target.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    }
    const rect = entry.rect;
    return { x: rect.x - scrollX, y: rect.y - scrollY, width: rect.width, height: rect.height };
  };

  const placePin = (entry) => {
    const box = pinBox(entry);
    const x = box.x + scrollX;
    const y = box.y + scrollY;
    Object.assign(entry.outline.style, { transform: `translate(${x}px, ${y}px)`, width: `${box.width}px`, height: `${box.height}px` });
    Object.assign(entry.pin.style, { transform: `translate(${x - 11}px, ${y - 11}px)` });
  };

  const removePin = (id) => {
    const entry = pins.get(id);
    if (!entry) return;
    pins.delete(id);
    entry.outline.remove();
    entry.pin.remove();
  };

  const relayout = () => {
    for (const [id, entry] of pins) {
      if (entry.target && !entry.target.isConnected) removePin(id);
      else placePin(entry);
    }
  };

  // Bring the pin layer back after it was hidden for a screenshot or a pick whose reply may never come.
  const restorePins = () => {
    pickPending = false;
    pinLayer().style.display = "";
    relayout();
  };

  // `target` is the picked element; a dragged region has none and keeps its page rectangle instead.
  const addPin = (id, target, index, rect = null) => {
    const layer = pinLayer();
    const outline = document.createElement("div");
    Object.assign(outline.style, {
      position: "absolute", top: "0", left: "0", boxSizing: "border-box",
      border: "2px solid #7c3aed", background: "rgba(124, 58, 237, 0.14)", borderRadius: "4px",
      pointerEvents: "none", transition: "transform 60ms ease-out",
    });
    const pin = document.createElement("div");
    pin.setAttribute("data-tweezer-pin", id);
    // Keyboard users must be able to reopen the comment box without the mouse.
    pin.setAttribute("role", "button");
    pin.setAttribute("tabindex", "0");
    pin.textContent = String(index);
    pin.setAttribute("aria-label", `${index}번 항목, 설명 고치기`);
    Object.assign(pin.style, {
      position: "absolute", top: "0", left: "0", width: "22px", height: "22px", boxSizing: "border-box",
      borderRadius: "999px", background: "#7c3aed", color: "#ffffff", textAlign: "center",
      font: "700 12px/22px system-ui, -apple-system, sans-serif", boxShadow: "0 2px 8px rgba(0, 0, 0, 0.35)",
      cursor: "pointer", pointerEvents: "auto",
    });
    pin.addEventListener("keydown", (event) => {
      if (!picking || (event.key !== "Enter" && event.key !== " ")) return;
      // Keep the key from scrolling the page or firing its shortcuts; open the box in edit mode.
      event.preventDefault();
      event.stopPropagation();
      openPopover(id, "edit");
    });
    layer.append(outline, pin);
    const entry = { target, rect, outline, pin, comment: "" };
    pins.set(id, entry);
    placePin(entry);
    return entry;
  };

  // A comment box anchored above the picked element. It lives in a shadow root so page styles cannot reach it.
  const closePopover = () => {
    if (!popover) return;
    const current = popover;
    popover = void 0;
    // Stop panel-side speech recognition so it does not keep running unseen.
    if (current.listening) send({ type: "voice:stop", id: current.id });
    removeEventListener("scroll", current.follow, true);
    removeEventListener("resize", current.follow);
    current.host.remove();
  };

  const openPopover = (id, mode) => {
    closePopover();
    const entry = pins.get(id);
    if (!entry) return;
    const host = document.createElement("div");
    host.setAttribute("data-tweezer-ui", "");
    Object.assign(host.style, { position: "fixed", top: "0", left: "0", width: "0", height: "0", zIndex: "2147483647" });
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `
      <style>
        :host { all: initial; }
        .pop { position: fixed; box-sizing: border-box; width: min(340px, calc(100vw - 16px)); padding: 10px; background: #18181b; color: #fafafa;
          border: 1px solid rgba(167, 139, 250, 0.55); border-radius: 10px; box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
          font: 13px/1.45 system-ui, -apple-system, sans-serif; }
        .label { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; color: #c4b5fd; font: 600 13px/1.3 system-ui, -apple-system, sans-serif; }
        .label span:last-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .num { flex: none; width: 22px; height: 22px; border-radius: 999px; background: #7c3aed; color: #fff; font: 700 12px/22px system-ui, sans-serif; text-align: center; }
        textarea { display: block; box-sizing: border-box; width: 100%; min-height: 72px; resize: vertical; padding: 9px 10px; background: #0f0f12;
          color: #fafafa; border: 1px solid #3f3f46; border-radius: 7px; font: 15px/1.5 system-ui, -apple-system, sans-serif; }
        textarea:focus { outline: 2px solid #7c3aed; outline-offset: -1px; }
        .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
        .chips:empty { display: none; }
        .chip { appearance: none; box-sizing: border-box; min-height: 40px; padding: 8px 12px; background: #27272a; color: #e4e4e7;
          border: 1px solid #3f3f46; border-radius: 999px; font: 500 13px/1.2 system-ui, sans-serif; cursor: pointer; }
        .chip:focus-visible { outline: 2px solid #7c3aed; }
        .row { display: flex; align-items: center; gap: 6px; margin-top: 8px; }
        .hint { flex: 1; color: #a1a1aa; font-size: 11.5px; }
        button { appearance: none; border: 0; box-sizing: border-box; border-radius: 7px; padding: 8px 12px; min-height: 44px;
          font: 600 14px/1.2 system-ui, sans-serif; cursor: pointer; }
        button:focus-visible { outline: 2px solid #a78bfa; }
        .cancel { background: #27272a; color: #e4e4e7; }
        .save { background: #7c3aed; color: #fff; }
        .mic { flex: none; width: 44px; height: 44px; padding: 0; border-radius: 999px; background: #27272a; color: #c4b5fd;
          display: inline-flex; align-items: center; justify-content: center; }
        .mic.listening { background: #7c3aed; color: #fff; animation: tweezer-pulse 1.2s ease-in-out infinite; }
        /* While listening the button is the stop button: a square replaces the microphone. */
        .mic.listening svg { display: none; }
        .mic.listening::before { content: ""; width: 14px; height: 14px; border-radius: 3px; background: currentColor; }
        @keyframes tweezer-pulse {
          0%, 100% { box-shadow: 0 0 0 0 rgba(124, 58, 237, 0.55); }
          50% { box-shadow: 0 0 0 9px rgba(124, 58, 237, 0); }
        }
        .status { min-height: 18px; margin-top: 6px; color: #fbbf24; font-size: 12.5px; }
        .status:empty { display: none; }
        .bars { display: inline-flex; align-items: center; gap: 2px; height: 11px; margin-right: 6px; vertical-align: -1px; }
        .bars i { width: 3px; height: 100%; border-radius: 2px; background: #c4b5fd; animation: tweezer-bar 0.9s ease-in-out infinite; }
        .bars i:nth-child(2) { animation-delay: 0.15s; }
        .bars i:nth-child(3) { animation-delay: 0.3s; }
        .bars i:nth-child(4) { animation-delay: 0.45s; }
        .bars i:nth-child(5) { animation-delay: 0.6s; }
        @keyframes tweezer-bar { 0%, 100% { transform: scaleY(0.3); } 50% { transform: scaleY(1); } }
        @media (prefers-reduced-motion: reduce) { .bars i { animation: none; transform: scaleY(0.6); } }
      </style>
      <div class="pop" role="dialog" aria-label="고른 곳 설명">
        <div class="label"><span class="num"></span><span class="name"></span></div>
        <textarea rows="3" placeholder="이 곳에 남길 설명 (없어도 담을 수 있어요)"></textarea>
        <div class="chips"></div>
        <div class="row">
          <span class="hint">Enter 담기 · Shift+Enter 줄바꿈 · Esc 제외</span>
          <button type="button" class="cancel"></button>
          <button type="button" class="save"></button>
          <button type="button" class="mic" aria-label="말로 설명하기">
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M12 14c1.66 0 2.99-1.34 2.99-3L15 5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3zm5.3-3c0 3-2.54 5.1-5.3 5.1S6.7 14 6.7 11H5c0 3.41 2.72 6.23 6 6.72V21h2v-3.28c3.28-.48 6-3.3 6-6.72h-1.7z"/></svg>
          </button>
        </div>
        <div class="status" role="status" aria-live="polite"></div>
      </div>`;
    const pop = root.querySelector(".pop");
    const field = root.querySelector("textarea");
    const mic = root.querySelector(".mic");
    const statusLine = root.querySelector(".status");
    let listening = false;
    let needsAllow = false; // the panel said the microphone is not granted yet
    const setListening = (on) => {
      listening = on;
      mic.classList.toggle("listening", on);
      mic.setAttribute("aria-label", on ? "받아쓰기 끝내기" : "말로 설명하기");
      // Static markup constant, never user text.
      statusLine.innerHTML = on ? LISTENING_MARKUP : "";
    };
    const commit = () => {
      entry.comment = field.value.trim();
      send({ type: "payload:comment", id, comment: entry.comment });
      closePopover();
    };
    const exclude = () => {
      removePin(id);
      send({ type: "payload:cancel", id });
      closePopover();
    };
    root.querySelector(".num").textContent = entry.pin.textContent;
    root.querySelector(".name").textContent = `${entry.pin.textContent}번 · ${entry.target ? formatElementLabel(entry.target) : "드래그해서 고른 영역"}`;
    root.querySelector(".save").textContent = mode === "edit" ? "저장" : "담기";
    root.querySelector(".cancel").textContent = "제외";
    root.querySelector(".save").addEventListener("click", commit);
    root.querySelector(".cancel").addEventListener("click", exclude);
    mic.addEventListener("click", (event) => {
      event.stopPropagation();
      // The panel runs speech recognition and reports back with voice:text / voice:state.
      if (listening) send({ type: "voice:stop", id });
      else if (needsAllow) {
        // One more try would fail the same way; the service worker opens the tab
        // where Chrome does show its microphone prompt.
        send({ type: "tweezer:mic-open" });
        statusLine.textContent = MIC_OPENING;
      } else send({ type: "voice:start", id });
    });
    // Tapping a chip types the phrase for the user; the textarea keeps focus.
    const chipWrap = root.querySelector(".chips");
    for (const phrase of phrases) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "chip";
      chip.textContent = phrase;
      chip.addEventListener("click", (event) => {
        event.stopPropagation();
        const current = field.value;
        field.value = !current || current.endsWith(" ") ? current + phrase : `${current} ${phrase}`;
        field.dispatchEvent(new Event("input", { bubbles: true }));
        field.focus();
      });
      chipWrap.append(chip);
    }
    field.value = entry.comment;
    field.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        commit();
      } else if (event.key === "Escape") {
        event.preventDefault();
        exclude();
      }
    });
    // Keep typed keys and clicks away from the page's own shortcuts and handlers.
    for (const type of ["keydown", "pointerdown", "mousedown", "mouseup", "click", "keyup", "keypress", "input"]) {
      root.addEventListener(type, (event) => event.stopPropagation());
    }
    const follow = () => {
      const box = pinBox(entry);
      const width = pop.offsetWidth;
      const height = pop.offsetHeight;
      const left = Math.max(8, Math.min(box.x + box.width / 2 - width / 2, innerWidth - width - 8));
      // The guide banner sits above; the box must slide below it instead of hiding under it.
      const floor = banner ? banner.box.getBoundingClientRect().bottom + 10 : 8;
      const above = box.y - height - 10;
      const top = above >= floor ? above : Math.max(floor, Math.min(box.y + box.height + 10, innerHeight - height - 8));
      Object.assign(pop.style, { left: `${left}px`, top: `${top}px` });
    };
    addEventListener("scroll", follow, true);
    addEventListener("resize", follow);
    document.documentElement.append(host);
    popover = {
      host,
      follow,
      id,
      get listening() { return listening; },
      applyVoiceText(text) {
        // The panel sends the full accumulated text, so replace instead of appending.
        field.value = text;
        field.dispatchEvent(new Event("input", { bubbles: true }));
      },
      applyVoiceState(state, message) {
        if (state === "listening") return setListening(true);
        if (state === "idle") return setListening(false);
        if (state === "denied" || state === "error") {
          setListening(false);
          needsAllow = state === "denied";
          statusLine.textContent = state === "denied"
            ? MIC_NEEDS_ALLOW
            : (message || "말을 알아듣지 못했어요. 다시 시도해 주세요.");
        }
      },
      applyMicResult(state) {
        // The service worker relays the permission tab's answer to every page.
        needsAllow = state === "denied";
        statusLine.textContent = state === "granted" ? MIC_GRANTED
          : state === "denied" ? MIC_STILL_DENIED : MIC_UNAVAILABLE;
      },
    };
    follow();
    field.focus();
  };

  // Fixed guide shown while picking; safe to call again on every startHover.
  const removeBanner = () => {
    if (!banner) return;
    banner.host.remove();
    banner = void 0;
  };

  const showBanner = () => {
    if (banner?.host.isConnected) return;
    removeBanner();
    const host = document.createElement("div");
    host.setAttribute("data-tweezer-ui", "");
    Object.assign(host.style, { position: "fixed", top: "0", left: "0", width: "0", height: "0", zIndex: "2147483647" });
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `
      <style>
        :host { all: initial; }
        .banner { position: fixed; top: 10px; left: 50%; transform: translateX(-50%); box-sizing: border-box; max-width: calc(100vw - 24px);
          display: flex; align-items: center; gap: 10px; padding: 10px 12px 10px 16px; background: #18181b; color: #fafafa;
          border: 1px solid rgba(167, 139, 250, 0.55); border-radius: 12px; box-shadow: 0 10px 26px rgba(0, 0, 0, 0.4);
          font: 400 13px/1.4 system-ui, -apple-system, sans-serif; }
        .texts { display: flex; flex-direction: column; gap: 2px; }
        .main { font-size: 17px; font-weight: 700; color: #ffffff; white-space: nowrap; }
        .sub { font-size: 12.5px; color: #c4b5fd; }
        .close { flex: none; appearance: none; border: 0; width: 40px; height: 40px; padding: 0; border-radius: 999px; background: #27272a; color: #e4e4e7;
          font: 700 16px/1 system-ui, sans-serif; cursor: pointer; }
        .close:focus-visible { outline: 2px solid #7c3aed; }
      </style>
      <div class="banner" role="region" aria-label="고르기 안내">
        <div class="texts">
          <div class="main">클릭으로 고르거나 드래그로 영역 그리기</div>
          <div class="sub">다 고르면 오른쪽 패널에서 '다 골랐어요'를 눌러 주세요 · Esc 키로 끄기</div>
        </div>
        <button type="button" class="close" aria-label="고르기 끄기">✕</button>
      </div>`;
    root.querySelector(".close").addEventListener("click", (event) => {
      event.stopPropagation();
      finishPick();
    });
    // The ✕ may keep focus after a click; Escape there must still end picking.
    root.querySelector(".close").addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      finishPick();
    });
    for (const type of ["pointerdown", "mousedown", "mouseup", "click", "keyup", "keypress", "input"]) {
      root.addEventListener(type, (event) => event.stopPropagation());
    }
    document.documentElement.append(host);
    banner = { host, box: root.querySelector(".banner") };
  };

  // Small confirmation at the bottom; pointer-events are off everywhere so it never blocks clicks.
  const removeToast = () => {
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = 0;
    }
    if (!toast) return;
    toast.host.remove();
    toast = void 0;
  };

  const showToast = (index) => {
    removeToast();
    const host = document.createElement("div");
    host.setAttribute("data-tweezer-ui", "");
    Object.assign(host.style, { position: "fixed", top: "0", left: "0", width: "0", height: "0", zIndex: "2147483646", pointerEvents: "none" });
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `
      <style>
        :host { all: initial; }
        .toast { position: fixed; bottom: 26px; left: 50%; transform: translateX(-50%); pointer-events: none; box-sizing: border-box;
          max-width: calc(100vw - 24px); padding: 10px 16px; background: #18181b; color: #fafafa; text-align: center;
          border: 1px solid rgba(167, 139, 250, 0.55); border-radius: 999px; box-shadow: 0 10px 26px rgba(0, 0, 0, 0.4);
          font: 600 14px/1.4 system-ui, -apple-system, sans-serif; }
      </style>
      <div class="toast" role="status" aria-live="polite"></div>`;
    root.querySelector(".toast").textContent = index > 1
      ? `${index}번째로 담았어요. 계속 고르거나 오른쪽 패널에서 보내 주세요.`
      : "담았어요! 계속 고르거나 오른쪽 패널에서 보내 주세요.";
    document.documentElement.append(host);
    toast = { host };
    toastTimer = setTimeout(removeToast, 2500);
  };

  const stopHover = () => {
    hover?.destroy();
    hover = void 0;
    removeEventListener("keydown", cancel, true);
  };

  // The rectangle between where the drag began and the pointer now, kept inside the viewport.
  const dragRect = (start, event) => {
    const x = Math.max(0, Math.min(start.x, event.clientX));
    const y = Math.max(0, Math.min(start.y, event.clientY));
    return {
      x,
      y,
      width: Math.min(innerWidth, Math.max(start.x, event.clientX)) - x,
      height: Math.min(innerHeight, Math.max(start.y, event.clientY)) - y,
    };
  };

  // What the drag draws on the page; hidden again the moment the drag ends.
  const drawDragBox = (box) => {
    if (!dragBox) {
      dragBox = document.createElement("div");
      dragBox.setAttribute("data-tweezer-ui", "");
      dragBox.setAttribute("aria-hidden", "true");
      Object.assign(dragBox.style, {
        position: "fixed", zIndex: "2147483646", pointerEvents: "none", boxSizing: "border-box",
        border: "2px solid #7c3aed", background: "rgba(124, 58, 237, 0.22)", borderRadius: "4px",
      });
      document.documentElement.append(dragBox);
    }
    Object.assign(dragBox.style, {
      display: "block", left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px`,
    });
  };
  const hideDragBox = () => {
    if (dragBox) dragBox.style.display = "none";
  };

  const startHover = () => {
    stopHover();
    const marker = document.createElement("div");
    marker.setAttribute("data-tweezer-ui", "");
    Object.assign(marker.style, {
      position: "fixed",
      pointerEvents: "none",
      zIndex: "2147483646",
      border: "2px solid #7c3aed",
      background: "rgba(124, 58, 237, 0.12)",
      boxShadow: "0 0 0 1px rgba(255, 255, 255, 0.7)",
      borderRadius: "4px",
      boxSizing: "border-box",
      display: "none",
      transition: "all 40ms ease-out",
    });
    marker.setAttribute("aria-hidden", "true");

    const badge = document.createElement("div");
    badge.setAttribute("data-tweezer-ui", "");
    Object.assign(badge.style, {
      position: "fixed",
      pointerEvents: "none",
      zIndex: "2147483647",
      background: "#18181b",
      color: "#fafafa",
      fontFamily: "system-ui, -apple-system, sans-serif",
      fontSize: "14px",
      fontWeight: "600",
      lineHeight: "1.3",
      padding: "5px 10px",
      borderRadius: "7px",
      border: "1px solid rgba(167, 139, 250, 0.55)",
      boxShadow: "0 4px 12px rgba(0, 0, 0, 0.28)",
      whiteSpace: "nowrap",
      display: "none",
    });
    badge.setAttribute("aria-hidden", "true");

    document.documentElement.append(marker, badge);

    const hide = () => {
      marker.style.display = "none";
      badge.style.display = "none";
    };

    const highlight = (event) => {
      if (detached()) return;
      // While a pick's screenshot is in flight, or a drag is being drawn, nothing of ours may appear.
      if (pickPending || drag) return hide();
      if (isOwnUi(event.target) || !(event.target instanceof Element)) return hide();
      const box = event.target.getBoundingClientRect();
      Object.assign(marker.style, {
        display: "block",
        left: `${box.x}px`,
        top: `${box.y}px`,
        width: `${box.width}px`,
        height: `${box.height}px`,
      });
      // Korean first for first-time users; the technical selector stays but comes second.
      badge.textContent = `클릭해서 고르기 · ${formatElementLabel(event.target)} · ${Math.round(box.width)}×${Math.round(box.height)}`;
      badge.style.display = "block";
      const badgeHeight = badge.offsetHeight;
      const top = box.y > badgeHeight + 8 ? box.y - badgeHeight - 6 : Math.min(innerHeight - badgeHeight - 6, box.bottom + 6);
      const left = Math.max(6, Math.min(box.x, innerWidth - badge.offsetWidth - 6));
      badge.style.top = `${top}px`;
      badge.style.left = `${left}px`;
    };

    // Both pick kinds end the same way: the page goes quiet for the screenshot,
    // then the panel answers with the new item's number.
    const sendPick = (selection, { target = null, rect = null } = {}) => {
      closePopover();
      hide();
      pinLayer().style.display = "none";
      pickPending = true;
      sequence += 1;
      const id = `${Date.now().toString(36)}${sequence}`;
      send({ type: "payload:pick", id, selection }, (reply) => {
        // Restore pins for both outcomes so a missing reply never leaves the page bare.
        restorePins();
        if (!reply?.ok) return;
        addPin(id, target, reply.index, rect);
        // Picking may have ended while the panel was busy; pins stay, but no picker UI returns.
        if (!picking) return;
        openPopover(id, "new");
        showToast(reply.index);
      });
    };

    // A dragged rectangle: no element, selector or id, only the place on the page.
    const pickRegion = (box) => {
      const rect = { x: box.x + scrollX, y: box.y + scrollY, height: box.height, width: box.width };
      // The section is read from what lies at the rectangle's center.
      const center = document.elementsFromPoint(box.x + box.width / 2, box.y + box.height / 2)
        .find((node) => node instanceof Element && !isOwnUi(node) && node !== document.documentElement && node !== document.body);
      const selection = {
        tag: "region",
        text: "",
        url: location.origin + location.pathname + (location.hash || ""),
        page: location.origin + location.pathname,
        page_title: (document.title || "").slice(0, 120),
        rect,
        viewport_rect: { x: box.x, y: box.y, height: box.height, width: box.width },
        viewport: { width: innerWidth, height: innerHeight },
        ...placeOf(rect),
        ...whereOnPage(center),
      };
      if (recording) {
        send({ type: "recording:action", action: { type: "drag", tag: "region", name: "", page: selection.page } });
      }
      // The browser still fires a click after the drag; it belongs to this region, not to a new pick.
      regionPickedAt = Date.now();
      sendPick(selection, { rect: selection.rect });
    };

    const choose = (event) => {
      if (detached()) return;
      if (event.button !== 0 || !(event.target instanceof Element)) return;
      if (isOwnUi(event.target)) {
        // Clicking a numbered pin reopens that item's comment.
        const pin = event.target.closest("[data-tweezer-pin]");
        if (pin) openPopover(pin.getAttribute("data-tweezer-pin"), "edit");
        return;
      }
      // A screenshot is being taken for the previous pick; stay hidden and ignore clicks until the reply.
      if (pickPending) return;
      if (Date.now() - regionPickedAt < 400) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      const target = event.target;
      const box = target.getBoundingClientRect();
      const rawText = (target.innerText || target.getAttribute("aria-label") || target.getAttribute("alt") || "").replace(/\s+/g, " ").trim();
      const selector = buildSelector(target);
      const rect = { x: box.x + scrollX, y: box.y + scrollY, height: box.height, width: box.width };
      const selection = {
        tag: target.localName,
        selector,
        text: rawText.slice(0, 140),
        url: location.origin + location.pathname + (location.hash || ""),
        page: location.origin + location.pathname,
        page_title: (document.title || "").slice(0, 120),
        rect,
        viewport_rect: { x: box.x, y: box.y, height: box.height, width: box.width },
        viewport: { width: innerWidth, height: innerHeight },
        ...describeElement(target, selector),
        ...placeOf(rect),
      };
      if (recording) {
        send({ type: "recording:action", action: { type: "click", tag: target.localName, name: selection.selector, page: selection.page } });
      }
      sendPick(selection, { target });
    };

    // Press, move and release on the page: a movement of a few pixels or more
    // draws a region; anything less stays a click on what is under the pointer.
    const down = (event) => {
      if (detached()) return;
      if (event.button !== 0 || event.pointerType === "touch") return;
      if (!(event.target instanceof Element) || isOwnUi(event.target) || pickPending) return;
      // No text selection or native drag may start underneath the rectangle.
      event.preventDefault();
      drag = { x: event.clientX, y: event.clientY };
    };
    const move = (event) => {
      if (detached()) return;
      if (!drag) return;
      const box = dragRect(drag, event);
      if (box.width >= DRAG_MIN && box.height >= DRAG_MIN) drawDragBox(box);
    };
    const up = (event) => {
      if (detached()) return;
      const start = drag;
      drag = null;
      if (!start) return;
      hideDragBox();
      const box = dragRect(start, event);
      if (box.width >= DRAG_MIN && box.height >= DRAG_MIN) pickRegion(box);
    };
    const cancelDrag = () => {
      if (detached()) return;
      drag = null;
      hideDragBox();
    };

    hover = {
      destroy() {
        marker.remove();
        badge.remove();
        drag = null;
        dragBox?.remove();
        dragBox = null;
        removeEventListener("pointermove", highlight, true);
        removeEventListener("pointerdown", down, true);
        removeEventListener("pointermove", move, true);
        removeEventListener("pointerup", up, true);
        removeEventListener("pointercancel", cancelDrag, true);
        removeEventListener("click", choose, true);
      },
    };
    addEventListener("pointermove", highlight, true);
    addEventListener("pointerdown", down, true);
    addEventListener("pointermove", move, true);
    addEventListener("pointerup", up, true);
    addEventListener("pointercancel", cancelDrag, true);
    addEventListener("click", choose, true);
    addEventListener("keydown", cancel, true);
  };

  // Esc and the banner's ✕ both end picking the same way.
  function finishPick() {
    closePopover();
    stopHover();
    removeBanner();
    removeToast();
    restorePins();
    picking = false;
    send({ type: "pick:stopped" });
  }

  function cancel(event) {
    if (detached()) return;
    if (event.key !== "Escape" || !hover || popover) return;
    event.preventDefault();
    finishPick();
  }

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message.type === "recording:on") {
      recording = true;
      includeValues = message.includeValues === true;
      reply({ ok: true });
      return;
    }
    if (message.type === "recording:off") { recording = false; includeValues = false; reply({ ok: true }); return; }
    if (message.type === "pick:start") {
      picking = true;
      // Panel-provided quick phrases for the comment box; an absent list keeps the previous ones.
      if (Array.isArray(message.phrases)) phrases = message.phrases.map((item) => String(item).trim()).filter(Boolean).slice(0, 12);
      startHover();
      showBanner();
      reply({ ok: true });
    } else if (message.type === "pick:stop") {
      picking = false;
      stopHover();
      closePopover();
      removeBanner();
      removeToast();
      restorePins();
      reply({ ok: true });
    } else if (message.type === "voice:text") {
      // Speech results belong to the open comment box only; stale ids are ignored.
      if (popover && popover.id === message.id) popover.applyVoiceText(String(message.text ?? ""));
    } else if (message.type === "voice:state") {
      if (popover && popover.id === message.id) popover.applyVoiceState(message.state, message.message);
    } else if (message.type === MIC_RESULT) {
      if (popover) popover.applyMicResult(String(message.state ?? ""));
    } else if (message.type === "payload:renumber") {
      // Pins missing from the list belong to removed items.
      for (const id of [...pins.keys()]) if (!message.ids.includes(id)) removePin(id);
      message.ids.forEach((id, index) => {
        const entry = pins.get(id);
        if (!entry) return;
        entry.pin.textContent = String(index + 1);
        entry.pin.setAttribute("aria-label", `${index + 1}번 항목, 설명 고치기`);
      });
      // The layer may still be hidden from a pick whose reply never arrived.
      restorePins();
      reply({ ok: true });
    } else if (message.type === "payload:clear") {
      for (const id of [...pins.keys()]) removePin(id);
      restorePins();
      reply({ ok: true });
    } else if (message.type === "capture:prepare") {
      stopHover();
      closePopover();
      removeBanner();
      removeToast();
      pinLayer().style.display = "none";
      const areas = nestedScrollAreas();
      let target;
      if (rootHeight() <= innerHeight && rootWidth() <= innerWidth) {
        const dominant = areas.filter((area) => {
          const at = clip(area);
          return at.width >= innerWidth / 2 && at.height >= innerHeight / 2 && area.scrollWidth <= at.width && at.left >= 0 && at.top >= 0 && at.left + at.width <= innerWidth && at.top + at.height <= innerHeight;
        });
        if (dominant.length === 1) target = dominant[0];
      }
      const style = (target || document.documentElement).style;
      restoring = { x: target?.scrollLeft ?? scrollX, y: target?.scrollTop ?? scrollY, behavior: style.scrollBehavior, target };
      style.scrollBehavior = "auto";
      reply(metrics());
    } else if (message.type === "capture:scroll") {
      const position = { left: message.x, top: message.y, behavior: "instant" };
      if (restoring?.target) restoring.target.scrollTo(position);
      else scrollTo(position);
      requestAnimationFrame(() => requestAnimationFrame(() => reply(metrics())));
      return true;
    } else if (message.type === "capture:restore") {
      if (restoring) {
        const position = { left: restoring.x, top: restoring.y, behavior: "instant" };
        if (restoring.target) restoring.target.scrollTo(position);
        else scrollTo(position);
        (restoring.target || document.documentElement).style.scrollBehavior = restoring.behavior;
        restoring = void 0;
      }
      restorePins();
      if (picking) {
        startHover();
        showBanner();
      }
      reply({ ok: true });
    }
  });

  const onRecordingInput = (event) => {
    if (detached()) return;
    if (!recording || !(event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement)) return;
    const field = event.target;
    const name = field.name || field.id || "";
    const sensitive = field instanceof HTMLInputElement && (field.type === "password" || /token|secret|credential|password/i.test(name));
    // Values leave the page only when includeValues is on; field shape (tag, name, length) always flows.
    const action = { type: "input", tag: field.localName, name, length: field.value.length };
    if (includeValues) action.payload = sensitive ? "[redacted]" : field.value;
    send({ type: "recording:action", action });
  };

  let relayoutFrame = 0;
  const scheduleRelayout = () => {
    if (detached()) return;
    cancelAnimationFrame(relayoutFrame);
    relayoutFrame = requestAnimationFrame(relayout);
  };
  addEventListener("input", onRecordingInput, true);
  addEventListener("scroll", scheduleRelayout, true);
  addEventListener("resize", scheduleRelayout);

  addEventListener("pagehide", () => {
    stopHover();
    closePopover();
    removeBanner();
    removeToast();
    void chrome.runtime.sendMessage({ type: "page:clear" }).catch(() => {});
  }, { once: true });
}
