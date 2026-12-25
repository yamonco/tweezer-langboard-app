// A small Chrome DevTools Protocol client for the harnesses in this directory.
// Chrome runs headless in a private profile; the user's own Chrome is never touched.
export const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The DevTools socket of one Chrome. `send` is every command, with a session id for a page;
// `onEvent` receives the events of every session.
export const connect = (url, onEvent = () => {}) => new Promise((resolve, reject) => {
  const socket = new WebSocket(url);
  let next = 0;
  const pending = new Map();
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.id === undefined) return void onEvent(message.method, message.params, message.sessionId);
    const waiting = pending.get(message.id);
    if (!waiting) return;
    pending.delete(message.id);
    if (message.error) waiting.reject(new Error(`${message.error.message} (${message.error.code})`));
    else waiting.resolve(message.result);
  });
  socket.addEventListener("open", () => resolve({
    send(method, params = {}, sessionId) {
      const id = ++next;
      return new Promise((done, failed) => {
        pending.set(id, { resolve: done, reject: failed });
        socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      });
    },
    close() { socket.close(); },
  }));
  socket.addEventListener("error", () => reject(new Error("cannot reach Chrome on its DevTools port")));
});

export const attach = async (browser, targetId) => (await browser.send("Target.attachToTarget", { targetId, flatten: true })).sessionId;

// An expression in a page, awaited; its value comes back as JSON.
export const evaluate = async (browser, sessionId, expression, { userGesture = false, contextId } = {}) => {
  const reply = await browser.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture, ...(contextId ? { contextId } : {}) }, sessionId);
  if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
  return reply.result.value;
};

export const listTargets = async (browser) => (await browser.send("Target.getTargets")).targetInfos;
