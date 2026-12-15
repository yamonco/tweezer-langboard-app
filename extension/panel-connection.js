// Connection form helpers: the saved-server chooser and the cheap address
// check. Login itself stays in composer.js because it owns the session life
// cycle; these pieces only render and translate.
import { verifyServer } from "./server.js";

// One placeholder option per the brief, then one entry per saved origin.
export function renderServerList(select, servers, activeOrigin = "") {
  const options = [new Option("저장된 주소 선택", "")];
  for (const item of servers) {
    options.push(new Option(item.origin.replace(/^https?:\/\//, ""), item.origin));
  }
  select.replaceChildren(...options);
  const active = servers.some((item) => item.origin === activeOrigin) ? activeOrigin : "";
  select.value = active;
  return active;
}

// Reassurance before login; never blocks the form, never throws.
export async function checkAddress(address) {
  const result = await verifyServer(address).catch(() => ({ ok: false, reason: "unreachable" }));
  if (result.ok) return { ok: true, text: "✓ LangBoard 서버를 찾았어요" };
  if (result.reason === "invalid" || result.reason === "not_langboard") {
    return { ok: false, text: "LangBoard 주소가 아니에요. 안내받은 주소인지 다시 확인해 주세요." };
  }
  return { ok: false, text: "LangBoard에 연결하지 못했어요. 주소와 인터넷 연결을 확인해 주세요." };
}
