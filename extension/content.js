const scope = globalThis;
if (!scope.tweezerController) {
  scope.tweezerController = true;
  let picker;
  let restoring;
  let recording = false;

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

  const cancel = (event) => {
    if (event.key !== "Escape" || !picker) return;
    event.preventDefault();
    cleanup();
    void chrome.runtime.sendMessage({ type: "picker:cancelled" }).catch(() => {});
  };

  const cleanup = () => {
    picker?.destroy();
    picker = void 0;
    removeEventListener("keydown", cancel, true);
  };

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

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message.type === "recording:on") { recording = true; reply({ ok: true }); return; }
    if (message.type === "recording:off") { recording = false; reply({ ok: true }); return; }
    if (message.type === "picker:select") {
      cleanup();
      const marker = document.createElement("div");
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
      Object.assign(badge.style, {
        position: "fixed",
        pointerEvents: "none",
        zIndex: "2147483647",
        background: "#18181b",
        color: "#fafafa",
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
        fontSize: "11px",
        lineHeight: "1.3",
        padding: "3px 7px",
        borderRadius: "6px",
        border: "1px solid rgba(167, 139, 250, 0.55)",
        boxShadow: "0 4px 12px rgba(0, 0, 0, 0.28)",
        whiteSpace: "nowrap",
        display: "none",
      });
      badge.setAttribute("aria-hidden", "true");

      document.documentElement.append(marker, badge);

      const highlight = (event) => {
        if (!(event.target instanceof Element)) return;
        const box = event.target.getBoundingClientRect();
        Object.assign(marker.style, {
          display: "block",
          left: `${box.x}px`,
          top: `${box.y}px`,
          width: `${box.width}px`,
          height: `${box.height}px`,
        });
        badge.textContent = `${formatElementLabel(event.target)} · ${Math.round(box.width)}×${Math.round(box.height)}`;
        badge.style.display = "block";
        const badgeHeight = 24;
        const top = box.y > badgeHeight + 8 ? box.y - badgeHeight - 6 : Math.min(innerHeight - badgeHeight - 6, box.bottom + 6);
        const left = Math.max(6, Math.min(innerWidth - 240, box.x));
        badge.style.top = `${top}px`;
        badge.style.left = `${left}px`;
      };

      const choose = (event) => {
        if (!(event.target instanceof Element)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        const box = event.target.getBoundingClientRect();
        const rawText = (event.target.innerText || event.target.getAttribute("aria-label") || event.target.getAttribute("alt") || "").replace(/\s+/g, " ").trim();
        const selection = {
          tag: event.target.localName,
          selector: buildSelector(event.target),
          text: rawText.slice(0, 140),
          url: location.origin + location.pathname + (location.hash || ""),
          page: location.origin + location.pathname,
          page_title: (document.title || "").slice(0, 120),
          rect: { x: box.x + scrollX, y: box.y + scrollY, height: box.height, width: box.width },
          viewport_rect: { x: box.x, y: box.y, height: box.height, width: box.width },
          viewport: { width: innerWidth, height: innerHeight },
        };
        if (recording) {
          void chrome.runtime.sendMessage({
            type: "recording:action",
            action: { type: "click", tag: event.target.localName, name: selection.selector, page: selection.page },
          }).catch(() => {});
        }
        cleanup();
        void chrome.runtime.sendMessage({ type: "selection", selection }).catch(() => {});
      };

      picker = {
        destroy() {
          marker.remove();
          badge.remove();
          removeEventListener("pointermove", highlight, true);
          removeEventListener("click", choose, true);
        },
      };
      addEventListener("pointermove", highlight, true);
      addEventListener("click", choose, true);
      addEventListener("keydown", cancel, true);
      reply({ ok: true });
    } else if (message.type === "picker:off") {
      cleanup();
      reply({ ok: true });
    } else if (message.type === "capture:prepare") {
      cleanup();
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
      reply({ ok: true });
    }
  });

  addEventListener("input", (event) => {
    if (!recording || !(event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement)) return;
    const field = event.target;
    const name = field.name || field.id || "";
    const sensitive = field instanceof HTMLInputElement && (field.type === "password" || /token|secret|credential|password/i.test(name));
    void chrome.runtime.sendMessage({
      type: "recording:action",
      action: {
        type: "input", tag: field.localName, name, length: field.value.length,
        payload: sensitive ? "[redacted]" : field.value,
      },
    }).catch(() => {});
  }, true);

  addEventListener("pagehide", () => {
    cleanup();
    void chrome.runtime.sendMessage({ type: "page:clear" }).catch(() => {});
  }, { once: true });
}
