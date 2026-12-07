// src/lib/api.js
export const API_BASE = import.meta.env.VITE_API_BASE || "";

/** Low-level fetch that always includes session cookies */
let operationalAuthorization = null;

export function installOperationalAuthorization(handler) {
    if (typeof handler !== "function") {
        throw new Error("Invalid operational authorization handler");
    }

    operationalAuthorization = handler;
}

async function authorizeOperationalRequest(path) {
    if (operationalAuthorization) {
        await operationalAuthorization(path);
    }
}

export const api = async (path, init = {}) => {
    await authorizeOperationalRequest(path);
  const headers = { ...(init.headers || {}) };

  // If body is FormData, DO NOT set Content-Type (browser will set boundary)
  const isFormData =
    typeof FormData !== "undefined" && init.body instanceof FormData;

  if (!isFormData) {
    // Only default JSON if caller didn't already set it
    if (!headers["Content-Type"] && !headers["content-type"]) {
      headers["Content-Type"] = "application/json";
    }
  } else {
    // Ensure we didn't accidentally set it
    delete headers["Content-Type"];
    delete headers["content-type"];
  }

  return fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
    credentials: "include",
  });
};

export async function apiForm(path, formData, opts = {}) {
  await authorizeOperationalRequest(path);
  const res = await fetch(API_BASE + path, {
    method: "POST",
    body: formData,
    credentials: "include",
    ...opts,
    headers: {
      ...(opts.headers || {}), // DO NOT set Content-Type here
    },
  });

  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch {}
  return { ok: res.ok, status: res.status, json, text };
}

export async function rawApiJson(path, opts = {}) {
  const url = `${API_BASE}${path}`;
  const { body, headers, method, ...rest } = opts || {};

  let finalBody = body;
  if (body !== undefined && body !== null) {
    finalBody = (typeof body === "string") ? body : JSON.stringify(body);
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
  try { json = await res.json(); } catch {}
  return { ok: res.ok, status: res.status, json };
}


export async function apiJson(path, opts = {}) {
    await authorizeOperationalRequest(path);

    return rawApiJson(path, opts);
}
