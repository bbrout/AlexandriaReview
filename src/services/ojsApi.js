// src/services/ojsApi.js
const OJS_BASE = import.meta.env.VITE_OJS_BASE || "https://journal.alexandriareview.org";
const OJS_CONTEXT = import.meta.env.VITE_OJS_CONTEXT || "arj";

export async function fetchOjsSections(token) {
  const url = `${OJS_BASE}/index.php/${OJS_CONTEXT}/api/v1/sections`;
  const res = await fetch(url, {
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
    },
    credentials: "omit",
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`OJS sections error ${res.status}: ${text}`);
  }
  const data = await res.json();
  return (data.items || []).map(s => ({
    id: s.id,
    title: s.title?.en || Object.values(s.title || {})[0] || `Section ${s.id}`,
    abbrev: s.abbrev?.en || Object.values(s.abbrev || {})[0] || "",
  }));
}
