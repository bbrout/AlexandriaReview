// src/lib/api.js
export const API_BASE = import.meta.env.VITE_API_BASE || "";

export function api(path, opts = {}) {
  const { method = "GET", headers = {}, body } = opts;

  console.log("API_BASE at runtime:", API_BASE);

  const finalHeaders = { ...headers };
  if (body && !finalHeaders["Content-Type"]) {
    finalHeaders["Content-Type"] = "application/json";
  }

  return fetch(`${API_BASE}${path}`, {
    method,
    headers: finalHeaders,
    body,
    // If your backend uses cookies/sessions, uncomment:
    // credentials: "include",
  });
}

export async function apiJson(path, opts = {}) {
  const res = await api(path, opts);
  let json = null;
  try {
    json = await res.json();
  } catch {
    // non-JSON response: leave json as null
  }
  return { ok: res.ok, status: res.status, json, raw: res };
}
