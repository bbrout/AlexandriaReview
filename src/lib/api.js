// src/lib/api.js
export const API_BASE = import.meta.env.VITE_API_BASE || "";

/** Low-level fetch that always includes session cookies */
export const api = (path, init = {}) =>
  fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers || {}) },
    credentials: 'include', // send session cookie (ARSESS)
  });

/** Helper that returns { ok, status, json } */
export const apiJson = async (path, init = {}) => {
  const resp = await api(path, init);
  let json = null;
  try { json = await resp.json(); } catch { /* non-JSON */ }
  return { ok: resp.ok, status: resp.status, json };
};
