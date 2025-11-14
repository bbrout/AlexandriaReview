// src/lib/api.js
export const API_BASE = import.meta.env.VITE_API_BASE || "";

/** Low-level fetch that always includes session cookies */
export const api = (path, init = {}) =>
  fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers || {}) },
    credentials: 'include', // send session cookie (ARSESS)
  });

export async function apiJson(path, opts = {}) {
  const url = `${API_BASE}${path}`;

  const {
    body,
    headers,
    method,
    ...rest
  } = opts || {};

  let finalBody = body;

  // 💡 If the caller passes an object, always JSON.stringify it.
  if (body !== undefined && body !== null) {
    if (typeof body === "string") {
      finalBody = body; // assume caller already stringified
    } else {
      finalBody = JSON.stringify(body);
    }
  }

  const res = await fetch(url, {
    method: method || "GET",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(headers || {}),
    },
    body: finalBody,
    ...rest,
  });

  let json = null;
  try {
    json = await res.json();
  } catch {
    // no JSON in response body
  }

  return { ok: res.ok, status: res.status, json };
}

