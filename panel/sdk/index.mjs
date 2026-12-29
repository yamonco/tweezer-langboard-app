// packages/protocol/internal.mjs
var PANEL_LEGACY_OPERATIONS = Object.freeze(["signals.list", "resources.list", "interactions.list", "interactions.open", "runtimes.open"]);
var PANEL_PROTOCOL_VERSION = 1;
var PANEL_OPERATIONS = Object.freeze(["signals.list", "resources.list", "resources.open", "interactions.list", "interactions.open", "runtimes.open", "connections.read", "cards.listowned", "cards.openowned"]);
var encoder = new TextEncoder();
var MAX_STATE_BYTES = 16 * 1024;
var MAX_RESPONSE_BYTES = 128 * 1024;
var READY_TIMEOUT_MS = 1e4;
var MAX_REQUESTS = 2;
var REQUEST_ERRORS = ["Invalid panel request", "Unsupported panel operation", "Panel requests unavailable", "Too many panel requests", "Panel request failed", "Panel request timeout"];
function connectionReadRequest(params) {
  if (!params || typeof params !== "object" || Array.isArray(params) || !onlyFields(params, ["connection_uid", "read_key", "input"]) || typeof params.connection_uid !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(params.connection_uid) || typeof params.read_key !== "string" || !/^[a-z][a-z0-9_.-]{0,63}$/.test(params.read_key)) {
    throw new TypeError("Invalid connection read request");
  }
  snapshot(params.input);
  return params;
}
function connectionReadResult(result) {
  if (!result || typeof result !== "object" || Array.isArray(result)) throw new TypeError("Invalid connection read result");
  if (result.ok === true && onlyFields(result, ["ok", "data"])) return result;
  const error = result.error;
  if (result.ok !== false || !onlyFields(result, ["ok", "error"]) || !error || typeof error !== "object" || Array.isArray(error) || Object.keys(error).some((key) => !["code", "status", "request_id"].includes(key)) || !["invalid_request", "forbidden", "stale_binding", "unavailable", "upstream_error"].includes(error.code) || Object.hasOwn(error, "status") && (!Number.isInteger(error.status) || error.status < 100 || error.status > 599) || Object.hasOwn(error, "request_id") && (typeof error.request_id !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(error.request_id))) {
    throw new TypeError("Invalid connection read result");
  }
  return result;
}
var requestId = (id) => Number.isSafeInteger(id) && id > 0;
var onlyFields = (value, fields) => Object.keys(value).length === fields.length && fields.every((field) => Object.hasOwn(value, field));
var cardUid = (value) => typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
var cursor = (value) => value === null || typeof value === "string";
var exactObject = (value, fields) => value !== null && typeof value === "object" && !Array.isArray(value) && onlyFields(value, fields);
function validateRequestParams(operation, params) {
  if (operation === "connections.read") connectionReadRequest(params);
  if (operation === "cards.listowned" && (!exactObject(params, ["after"]) || !cursor(params.after))) {
    throw new TypeError("Invalid owned card list request");
  }
  if (operation === "cards.openowned" && (!exactObject(params, ["card_uid"]) || !cardUid(params.card_uid))) {
    throw new TypeError("Invalid owned card open request");
  }
}
function validateResponseResult(operation, result) {
  if (operation === "connections.read") connectionReadResult(result);
  if (operation === "cards.listowned" && (!exactObject(result, ["items", "next_cursor"]) || !cursor(result.next_cursor) || !Array.isArray(result.items) || !result.items.every((item) => exactObject(item, ["uid", "title"]) && cardUid(item.uid) && typeof item.title === "string"))) {
    throw new TypeError("Invalid owned card list result");
  }
  if (operation === "cards.openowned" && (!exactObject(result, ["opened"]) || result.opened !== true)) {
    throw new TypeError("Invalid owned card open result");
  }
}
function snapshot(value, maxBytes = MAX_STATE_BYTES) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("Panel state must be a JSON object");
  }
  let nodes = 0;
  let contentBytes = 0;
  const countBytes = (text) => {
    contentBytes += encoder.encode(text).byteLength;
    if (contentBytes > maxBytes) throw new RangeError(`Panel state exceeds ${maxBytes / 1024} KiB`);
  };
  const ancestors = /* @__PURE__ */ new Set();
  function visit(item, depth) {
    if (++nodes > MAX_STATE_BYTES || depth > 64) throw new RangeError("Panel state is too complex");
    if (item === null || typeof item === "boolean") return;
    if (typeof item === "string") {
      countBytes(item);
      return;
    }
    if (typeof item === "number" && Number.isFinite(item)) return;
    if (typeof item !== "object") throw new TypeError("Panel state must contain only JSON values");
    const proto = Object.getPrototypeOf(item);
    if (proto !== Object.prototype && proto !== null && !(Array.isArray(item) && proto === Array.prototype)) {
      throw new TypeError("Panel state has an unsupported prototype");
    }
    if (ancestors.has(item)) throw new TypeError("Panel state must not contain cycles");
    if (Array.isArray(item) && item.length > MAX_STATE_BYTES) throw new RangeError("Panel array is too large");
    if (Array.isArray(item) && Object.keys(item).length !== item.length) throw new TypeError("Panel arrays must not contain holes");
    ancestors.add(item);
    for (const key of Reflect.ownKeys(item)) {
      if (Array.isArray(item) && key === "length") continue;
      const property = Object.getOwnPropertyDescriptor(item, key);
      if (typeof key !== "string" || !property.enumerable || !("value" in property) || key === "__proto__" || key === "constructor" || key === "prototype") {
        throw new TypeError("Panel state has an unsupported property");
      }
      countBytes(key);
      if (Array.isArray(item) && !/^(0|[1-9]\d*)$/.test(key)) throw new TypeError("Panel arrays must contain only indices");
      visit(property.value, depth + 1);
    }
    ancestors.delete(item);
  }
  visit(value, 0);
  const json = JSON.stringify(value);
  const bytes = encoder.encode(json).byteLength;
  if (bytes > maxBytes) throw new RangeError(`Panel state exceeds ${maxBytes / 1024} KiB`);
  return { json, bytes, value: JSON.parse(json) };
}
function panelContext(context) {
  const result = {};
  for (const key of ["project_uid", "app_key", "app_version", "language"]) {
    if (typeof context?.[key] !== "string" || !context[key] || context[key].length > 1024) {
      throw new TypeError(`Invalid panel context: ${key}`);
    }
    result[key] = context[key];
  }
  if (Object.hasOwn(context, "binding")) {
    const binding = snapshot(context.binding).value;
    if (!onlyFields(binding, ["uid", "revision"]) || [binding.uid, binding.revision].some((value) => typeof value !== "string" || !value.trim() || value.length > 1024)) {
      throw new TypeError("Invalid panel context: binding");
    }
    result.binding = binding;
  }
  return result;
}
var PANEL_DESIGN_TOKENS = Object.freeze([
  "--background",
  "--foreground",
  "--card",
  "--card-foreground",
  "--popover",
  "--popover-foreground",
  "--primary",
  "--primary-foreground",
  "--secondary",
  "--secondary-foreground",
  "--muted",
  "--muted-foreground",
  "--accent",
  "--accent-foreground",
  "--destructive",
  "--destructive-foreground",
  "--warning",
  "--warning-foreground",
  "--warning-border",
  "--border",
  "--input",
  "--ring",
  "--radius",
  "--chart-1",
  "--chart-2",
  "--chart-3",
  "--chart-4",
  "--chart-5",
  "--brand",
  "--highlight"
]);
function panelDesign(input, expectedOrigin, allowResources = true) {
  const design = snapshot(input).value;
  if (design.mode !== "light" && design.mode !== "dark") throw new TypeError("Invalid panel design mode");
  if (Object.keys(design).some((key) => !["mode", "tokens", "resources"].includes(key))) throw new TypeError("Invalid design field");
  const tokens = snapshot(design.tokens).value;
  for (const [key, value] of Object.entries(tokens)) {
    if (!PANEL_DESIGN_TOKENS.includes(key) || typeof value !== "string" || value.length > 64) {
      throw new TypeError("Invalid panel design token");
    }
    if (key === "--radius") {
      if (!/^(?:\d+(?:\.\d+)?|\.\d+)(?:px|rem)$/.test(value) || parseFloat(value) > 64) {
        throw new TypeError("Invalid panel radius");
      }
    } else {
      const match = /^(\d+(?:\.\d+)?) (\d+(?:\.\d+)?)% (\d+(?:\.\d+)?)%$/.exec(value);
      if (!match || +match[1] > 360 || +match[2] > 100 || +match[3] > 100) {
        throw new TypeError("Invalid panel color channels");
      }
    }
  }
  const result = { mode: design.mode, tokens };
  if (design.resources !== void 0) {
    if (!allowResources) throw new TypeError("Design updates cannot change resources");
    const resources = snapshot(design.resources).value;
    if (Object.keys(resources).length !== 2) throw new TypeError("Invalid design resources");
    result.resources = {};
    for (const key of ["module_url", "css_url"]) {
      if (typeof resources[key] !== "string" || resources[key].length > 2048) throw new TypeError("Invalid design resource URL");
      const url = new URL(resources[key]);
      const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
      if (url.username || url.password || url.hash || url.protocol !== "https:" && !(url.protocol === "http:" && local) || expectedOrigin && url.origin !== expectedOrigin) throw new TypeError("Untrusted design resource URL");
      result.resources[key] = url.href;
    }
  }
  return result;
}
function advertisedOperations(value) {
  if (!Array.isArray(value) || value.length > 64 || value.some((operation) => typeof operation !== "string" || !/^[a-z][a-z0-9_.-]{0,63}$/.test(operation)) || new Set(value).size !== value.length) throw new TypeError("Invalid supported operations");
  return Object.freeze([...value]);
}

// packages/host-runtime/index.mjs
var encoder2 = new TextEncoder();
var MAX_CACHE_BYTES = 256 * 1024;
var MAX_CACHE_ENTRIES = 32;
var PanelStateCache = class {
  #entries = /* @__PURE__ */ new Map();
  #bytes = 0;
  get(key) {
    const entry = this.#entries.get(key);
    if (!entry) return null;
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    return JSON.parse(entry.json);
  }
  set(key, state) {
    if (typeof key !== "string" || !key || encoder2.encode(key).byteLength > 1024) {
      throw new TypeError("Panel cache key must be a bounded identity string");
    }
    const entry = snapshot(state);
    this.delete(key);
    this.#entries.set(key, { json: entry.json, bytes: entry.bytes });
    this.#bytes += entry.bytes;
    while (this.#entries.size > MAX_CACHE_ENTRIES || this.#bytes > MAX_CACHE_BYTES) {
      this.delete(this.#entries.keys().next().value);
    }
  }
  delete(key) {
    const entry = this.#entries.get(key);
    if (!entry) return false;
    this.#bytes -= entry.bytes;
    return this.#entries.delete(key);
  }
  clear() {
    this.#entries.clear();
    this.#bytes = 0;
  }
};
function createPanelHost({ frame, context, state = null, design, supportedOperations = PANEL_LEGACY_OPERATIONS, onState, onReady, onClose, onError, onRequest }) {
  const supported = advertisedOperations(supportedOperations);
  if (supported.some((operation) => !PANEL_OPERATIONS.includes(operation))) throw new TypeError("Unsupported panel operation");
  const init = {
    supported_operations: supported,
    type: "langboard.panel.init",
    version: PANEL_PROTOCOL_VERSION,
    context: panelContext(context),
    state: state === null ? null : snapshot(state).value
  };
  if (design !== void 0) init.design = panelDesign(design);
  if (!frame?.contentWindow) throw new TypeError("Panel frame must have a contentWindow");
  frame.setAttribute("sandbox", "allow-scripts allow-forms");
  frame.referrerPolicy = "no-referrer";
  const { port1, port2 } = new MessageChannel();
  let disposed = false;
  let ready = false;
  let writes = [];
  let timer;
  let lastRequestId = 0;
  const requests = /* @__PURE__ */ new Map();
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    clearTimeout(timer);
    for (const work of requests.values()) {
      clearTimeout(work.timer);
      work.controller.abort();
    }
    requests.clear();
    port1.onmessage = null;
    try {
      port1.postMessage({ type: "dispose", version: PANEL_PROTOCOL_VERSION });
    } catch {
    }
    port1.close();
    port2.close();
    frame.remove();
  };
  dispose.updateDesign = (next) => {
    if (disposed) return;
    const clean = panelDesign(next, void 0, false);
    init.design = { ...clean, ...init.design?.resources ? { resources: init.design.resources } : {} };
    port1.postMessage({ type: "design", version: PANEL_PROTOCOL_VERSION, design: clean });
  };
  const fail = (error) => {
    dispose();
    onError?.(error);
  };
  const respond = (id, result, error) => {
    if (disposed) return;
    const response = error ? { type: "response", version: PANEL_PROTOCOL_VERSION, id, error } : { type: "response", version: PANEL_PROTOCOL_VERSION, id, result };
    try {
      const clean = snapshot(response, MAX_RESPONSE_BYTES).value;
      if (!error) validateResponseResult(requests.get(id)?.operation, clean.result);
      port1.postMessage(clean);
    } catch {
      port1.postMessage({ type: "response", version: PANEL_PROTOCOL_VERSION, id, error: "Panel request failed" });
    }
  };
  port1.onmessage = ({ data }) => {
    if (disposed || data?.version !== PANEL_PROTOCOL_VERSION) return;
    if (data.type === "ready" && !ready) {
      ready = true;
      clearTimeout(timer);
      onReady?.();
    } else if (data.type === "close") {
      dispose();
      onClose?.();
    } else if (data.type === "dispose") {
      dispose();
    } else if (data.type === "cancel" && onlyFields(data, ["type", "version", "id"]) && requestId(data.id)) {
      const work = requests.get(data.id);
      if (work) {
        clearTimeout(work.timer);
        work.controller.abort();
      }
    } else if (data.type === "request" && ready && requestId(data.id)) {
      if (data.id <= lastRequestId) return;
      lastRequestId = data.id;
      let clean;
      try {
        clean = snapshot(data).value;
        if (!onlyFields(clean, ["type", "version", "id", "operation", "params"])) throw new TypeError();
        validateRequestParams(clean.operation, clean.params);
      } catch {
        respond(data.id, null, "Invalid panel request");
        return;
      }
      if (!supported.includes(clean.operation)) {
        respond(clean.id, null, "Unsupported panel operation");
        return;
      }
      if (typeof onRequest !== "function") {
        respond(clean.id, null, "Panel requests unavailable");
        return;
      }
      if (requests.size >= MAX_REQUESTS) {
        respond(clean.id, null, "Too many panel requests");
        return;
      }
      const work = { operation: clean.operation, controller: new AbortController(), timer: void 0 };
      requests.set(clean.id, work);
      work.timer = setTimeout(() => {
        work.controller.abort();
        respond(clean.id, null, "Panel request timeout");
      }, READY_TIMEOUT_MS);
      void Promise.resolve().then(() => {
        if (work.controller.signal.aborted) return;
        return onRequest(clean.operation, clean.params, work.controller.signal);
      }).then((result) => {
        if (!work.controller.signal.aborted) respond(clean.id, result);
      }, () => {
        if (!work.controller.signal.aborted) respond(clean.id, null, "Panel request failed");
      }).finally(() => {
        clearTimeout(work.timer);
        requests.delete(clean.id);
      });
    } else if (data.type === "state" && ready) {
      const now = performance.now();
      writes = writes.filter((time) => now - time < 1e3);
      if (writes.length >= 8) return;
      writes.push(now);
      let next;
      try {
        next = snapshot(data.state).value;
      } catch {
        return;
      }
      onState?.(next);
    }
  };
  port1.start();
  timer = setTimeout(() => fail(new Error("Panel ready timeout")), READY_TIMEOUT_MS);
  try {
    frame.contentWindow.postMessage(init, "*", [port2]);
  } catch (error) {
    fail(error);
  }
  return dispose;
}

// packages/app-panel/index.mjs
function applyPanelDesign(root, design, previousTokens = {}) {
  if (!root) return;
  for (const key of Object.keys(previousTokens)) {
    if (!(key in design.tokens)) root.style.removeProperty(key);
  }
  for (const [key, value] of Object.entries(design.tokens)) root.style.setProperty(key, value);
  root.classList.toggle("dark", design.mode === "dark");
  root.style.colorScheme = design.mode;
}
function loadPanelWidgets(document, resources, signal) {
  if (!resources) return Promise.resolve(null);
  if (!document?.head) return Promise.reject(new Error("Panel design resources require a document"));
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.crossOrigin = "anonymous";
  link.referrerPolicy = "no-referrer";
  link.href = resources.css_url;
  const loaded = new Promise((resolve, reject) => {
    const settle = (error) => {
      link.onload = null;
      link.onerror = null;
      signal.removeEventListener("abort", abort);
      if (error) reject(error);
      else resolve();
    };
    const abort = () => settle(new Error("Panel design loading disposed"));
    link.onload = () => settle();
    link.onerror = () => settle(new Error("Panel design stylesheet failed to load"));
    signal.addEventListener("abort", abort, { once: true });
    document.head.appendChild(link);
  });
  signal.addEventListener("abort", () => link.remove(), { once: true });
  return loaded.then(async () => {
    if (signal.aborted) throw new Error("Panel design loading disposed");
    const widgets = await import(resources.module_url);
    if (signal.aborted) throw new Error("Panel design loading disposed");
    return widgets;
  });
}
function connectPanel({ expectedHostOrigin, onShow, onDispose }) {
  let origin;
  try {
    origin = new URL(expectedHostOrigin).origin;
  } catch {
  }
  if (!origin || origin === "null" || origin !== expectedHostOrigin || !/^https?:/.test(origin)) {
    return Promise.reject(new TypeError("expectedHostOrigin must be an exact HTTP(S) origin"));
  }
  const target = globalThis.window;
  if (!target?.parent || target.parent === target) return Promise.reject(new Error("Panel requires a parent window"));
  return new Promise((resolve, reject) => {
    const bootstrap = (event) => {
      if (event.source !== target.parent || event.origin !== expectedHostOrigin || event.data?.type !== "langboard.panel.init" || event.data.version !== PANEL_PROTOCOL_VERSION || event.ports?.length !== 1) return;
      const port = event.ports[0];
      let context, state, design, supported;
      try {
        supported = event.data.supported_operations === void 0 ? null : Object.freeze(advertisedOperations(event.data.supported_operations).filter((operation) => PANEL_OPERATIONS.includes(operation)));
        context = panelContext(event.data.context);
        design = event.data.design === void 0 ? null : panelDesign(event.data.design, expectedHostOrigin);
        state = event.data.state === null ? null : snapshot(event.data.state).value;
      } catch {
        port.close();
        return;
      }
      target.removeEventListener("message", bootstrap);
      clearTimeout(timer);
      const controller = new AbortController();
      const root = target.document?.documentElement;
      const originalTokens = /* @__PURE__ */ new Map();
      const originalDark = root?.classList.contains("dark");
      const originalColorScheme = root?.style.colorScheme;
      const rememberTokens = (tokens) => {
        if (!root) return;
        for (const key of Object.keys(tokens)) {
          if (!originalTokens.has(key)) originalTokens.set(key, [root.style.getPropertyValue(key), root.style.getPropertyPriority(key)]);
        }
      };
      if (design) {
        rememberTokens(design.tokens);
        applyPanelDesign(root, design);
      }
      const widgets = loadPanelWidgets(target.document, design?.resources, controller.signal);
      void widgets.catch(() => {
      });
      let disposed = false;
      let pending = null;
      let writeTimer;
      let lastWrite = -Infinity;
      let nextRequestId = 0;
      const requests = /* @__PURE__ */ new Map();
      const sendPending = () => {
        writeTimer = void 0;
        if (disposed || pending === null) return;
        const remaining = 150 - (performance.now() - lastWrite);
        if (remaining > 0) {
          writeTimer = setTimeout(sendPending, Math.ceil(remaining));
          return;
        }
        const next = pending;
        pending = null;
        lastWrite = performance.now();
        port.postMessage({ type: "state", version: PANEL_PROTOCOL_VERSION, state: JSON.parse(next) });
      };
      const dispose = () => {
        if (disposed) return;
        disposed = true;
        clearTimeout(writeTimer);
        pending = null;
        controller.abort();
        for (const request of requests.values()) {
          clearTimeout(request.timer);
          request.reject(new Error("Panel session is disposed"));
        }
        requests.clear();
        try {
          port.postMessage({ type: "dispose", version: PANEL_PROTOCOL_VERSION });
        } catch {
        }
        if (root && design) {
          for (const [key, [value, priority]] of originalTokens) {
            if (value) root.style.setProperty(key, value, priority);
            else root.style.removeProperty(key);
          }
          root.classList.toggle("dark", originalDark);
          root.style.colorScheme = originalColorScheme;
        }
        port.onmessage = null;
        port.close();
        target.removeEventListener("pagehide", dispose);
        onDispose?.();
      };
      const session = {
        context,
        state,
        design,
        widgets,
        signal: controller.signal,
        get supportedOperations() {
          return supported;
        },
        request(operation, params) {
          return new Promise((resolveRequest, rejectRequest) => {
            if (disposed) throw new Error("Panel session is disposed");
            if (!PANEL_OPERATIONS.includes(operation) || supported !== null && !supported.includes(operation) || !PANEL_LEGACY_OPERATIONS.includes(operation) && !supported?.includes(operation)) throw new Error("Unsupported panel operation");
            if (requests.size >= MAX_REQUESTS) throw new Error("Too many panel requests");
            if (nextRequestId >= Number.MAX_SAFE_INTEGER) throw new Error("Panel request IDs exhausted");
            const id = ++nextRequestId;
            const message = snapshot({ type: "request", version: PANEL_PROTOCOL_VERSION, id, operation, params }).value;
            validateRequestParams(operation, message.params);
            const request = { operation, resolve: resolveRequest, reject: rejectRequest, timer: void 0 };
            requests.set(id, request);
            request.timer = setTimeout(() => {
              requests.delete(id);
              try {
                port.postMessage({ type: "cancel", version: PANEL_PROTOCOL_VERSION, id });
              } catch {
              }
              rejectRequest(new Error("Panel request timeout"));
            }, READY_TIMEOUT_MS);
            try {
              port.postMessage(message);
            } catch (error) {
              clearTimeout(request.timer);
              requests.delete(id);
              rejectRequest(error);
            }
          });
        },
        saveState(next) {
          if (disposed) throw new Error("Panel session is disposed");
          const clean = snapshot(next);
          session.state = clean.value;
          pending = clean.json;
          if (writeTimer !== void 0) return;
          const remaining = 150 - (performance.now() - lastWrite);
          if (remaining <= 0) sendPending();
          else writeTimer = setTimeout(sendPending, Math.ceil(remaining));
        },
        close() {
          if (disposed) return;
          try {
            port.postMessage({ type: "close", version: PANEL_PROTOCOL_VERSION });
          } finally {
            dispose();
          }
        },
        dispose
      };
      port.onmessage = ({ data }) => {
        if (disposed || data?.version !== PANEL_PROTOCOL_VERSION) return;
        if (data.type === "dispose") dispose();
        else if (data.type === "response" && requestId(data.id)) {
          const request = requests.get(data.id);
          if (!request) return;
          let clean;
          try {
            clean = snapshot(data, MAX_RESPONSE_BYTES).value;
            const field = Object.hasOwn(clean, "error") ? "error" : "result";
            if (!onlyFields(clean, ["type", "version", "id", field]) || field === "error" && !REQUEST_ERRORS.includes(clean.error)) throw new TypeError();
            if (field === "result") validateResponseResult(request.operation, clean.result);
          } catch {
            clean = { error: "Invalid panel response" };
            try {
              port.postMessage({ type: "cancel", version: PANEL_PROTOCOL_VERSION, id: data.id });
            } catch {
            }
          }
          clearTimeout(request.timer);
          requests.delete(data.id);
          if (clean.error) request.reject(new Error(clean.error));
          else request.resolve(clean.result);
        } else if (data.type === "design") {
          let next;
          try {
            next = panelDesign(data.design, expectedHostOrigin, false);
          } catch {
            return;
          }
          rememberTokens(next.tokens);
          applyPanelDesign(root, next, design?.tokens);
          design = { ...next, ...design?.resources ? { resources: design.resources } : {} };
          session.design = design;
        }
      };
      port.start();
      target.addEventListener("pagehide", dispose, { once: true });
      try {
        port.postMessage({ type: "ready", version: PANEL_PROTOCOL_VERSION });
        onShow?.(session);
        resolve(session);
      } catch (error) {
        dispose();
        reject(error);
      }
    };
    const timer = setTimeout(() => {
      target.removeEventListener("message", bootstrap);
      reject(new Error("Panel init timeout"));
    }, READY_TIMEOUT_MS);
    target.addEventListener("message", bootstrap);
  });
}
function writeCardDrag(session, transfer, { title, description = "" }) {
  const key = session.context?.app_key;
  if (session.signal.aborted || typeof key !== "string" || !/^[a-z][a-z0-9_-]{0,31}$/.test(key) || typeof title !== "string" || !title.trim() || typeof description !== "string") {
    throw new TypeError("Invalid panel card drag");
  }
  const payload = { app_key: key, title: title.trim().slice(0, 300), description: description.slice(0, 65536) };
  transfer.effectAllowed = "copy";
  transfer.setData("application/x-langboard-app-card", JSON.stringify(payload));
  transfer.setData("text/plain", payload.title);
}
export {
  PANEL_DESIGN_TOKENS,
  PanelStateCache,
  connectPanel,
  createPanelHost,
  writeCardDrag
};
