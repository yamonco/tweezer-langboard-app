// Address helpers for LangBoard hosts. They stay apart from the SDK module so
// light pages (the setup page) can bundle them without the MCP client.
export function normalizeApiAddress(address) {
  return String(address ?? "").trim().replace(/^\/+?(?=https?:\/\/)/i, "");
}

export function apiOrigin(address) {
  let url;
  try {
    url = new URL(normalizeApiAddress(address));
  } catch {
    throw new Error("Enter an HTTPS origin such as https://api-langboard.yamon.io.");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Enter an HTTPS origin such as https://api-langboard.yamon.io.");
  }
  return url.origin;
}

// A guess at the web UI of an API host (api-langboard.example → langboard.example).
// Prefer the URL the SDK reports through get_project_identity.
export function deriveUiOrigin(apiOriginValue) {
  try {
    const url = new URL(apiOriginValue);
    if (url.hostname.startsWith("api-")) {
      url.hostname = url.hostname.slice(4);
    } else if (url.hostname.startsWith("api.")) {
      url.hostname = url.hostname.slice(4);
    }
    return url.origin;
  } catch {
    return apiOriginValue;
  }
}
