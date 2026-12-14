// Run in the head before content can paint. Only this small bootstrap touches
// persisted preferences; the server receives an explicit language on every flow.
{
  const root = document.documentElement;
  const fallback = root.lang === "en" ? "en" : "ja";
  const valid = value => value === "ja" || value === "en";
  const program = "/programs/quic-encode-rv64";
  const pages = new Set(["/", "/index.html", "/program.html", program, `${program}.html`, `${program}/`]);
  const originals = new WeakMap();
  const url = new URL(location.href);
  let saved;
  try { saved = localStorage.getItem("mashu-language"); } catch { /* Storage may be unavailable. */ }
  const values = url.searchParams.getAll("lang");
  const selected = values.length === 1 && valid(values[0]) ? values[0]
    : values.length ? fallback : valid(saved) ? saved : fallback;
  let initialized = false;
  root.setAttribute("data-language-pending", "");

  function persist(language) {
    root.lang = language;
    try { localStorage.setItem("mashu-language", language); } catch { /* URL remains authoritative. */ }
    const current = new URL(location.href);
    current.searchParams.set("lang", language);
    for (const key of ["code", "state", "error", "error_description", "error_uri"]) current.searchParams.delete(key);
    history.replaceState(history.state, "", current.pathname + current.search + current.hash);
  }
  function translate() {
    for (const element of document.querySelectorAll("[data-en]")) {
      if (!originals.has(element)) originals.set(element, [...element.childNodes].map(child => child.cloneNode(true)));
      if (root.lang === "en") element.textContent = element.dataset.en;
      else element.replaceChildren(...originals.get(element).map(child => child.cloneNode(true)));
    }
    for (const button of document.querySelectorAll(".language")) button.textContent = root.lang === "en" ? "日本語" : "English";
  }
  function navigation() {
    for (const anchor of document.querySelectorAll("a[href]")) {
      const href = anchor.getAttribute("href");
      if (!href.startsWith("/") || href.startsWith("//")) continue;
      const next = new URL(href, location.origin);
      if (next.origin !== location.origin || !pages.has(next.pathname)) continue;
      next.search = new URLSearchParams({ lang: root.lang }).toString();
      anchor.setAttribute("href", next.pathname + next.search + next.hash);
    }
  }
  function apply() {
    if (initialized) return;
    translate();
    navigation();
    initialized = true;
    root.removeAttribute("data-language-pending");
  }
  function set(language) {
    persist(valid(language) ? language : fallback);
    translate();
    navigation();
    document.dispatchEvent(new Event("mashu:language"));
  }
  function authURL(action) {
    const next = location.pathname === program ? `${program}${action === "login" ? "#submit" : ""}` : "/";
    return `/${action}?${new URLSearchParams({ next, lang: root.lang })}`;
  }
  persist(selected);
  window.MashuLanguage = Object.freeze({ apply, set, authURL });
  document.addEventListener("DOMContentLoaded", apply, { once: true });
}
