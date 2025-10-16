// src/api/http.js
const BASE = (import.meta.env.VITE_API_BASE || "").replace(/\/$/, "");

export async function api(path, opts = {}) {
  const url = `${BASE}${path}`;

  const res = await fetch(url, {
    credentials: "include", // <-- send/receive cookies
    headers: {
      "Content-Type": "application/json",
      ...(opts.headers || {}),
    },
    ...opts,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(text || `HTTP ${res.status}`);
  }

  const ctype = res.headers.get("content-type") || "";
  return ctype.includes("application/json") ? res.json() : res.text();
}
