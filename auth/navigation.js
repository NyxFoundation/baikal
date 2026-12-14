const PROGRAM_PATH = "/programs/quic-encode-rv64";
const RETURN_PATHS = ["/", "/index.html", PROGRAM_PATH, `${PROGRAM_PATH}#submit`];
const CANONICAL_PATHS = new Map([
  ["/program.html", [PROGRAM_PATH, 308]],
  ["/index.html", ["/", 307]],
  ["/index", ["/", 307]],
  ["/index/", ["/", 307]],
  [`${PROGRAM_PATH}.html`, [PROGRAM_PATH, 307]],
  [`${PROGRAM_PATH}/`, [PROGRAM_PATH, 307]],
]);

export function safeNext(next) {
  if (!RETURN_PATHS.includes(next)) return "/";
  return next === "/index.html" ? "/" : next;
}
export function language(value, next) {
  return value === "ja" || value === "en" ? value : next.startsWith(PROGRAM_PATH) ? "ja" : "en";
}
export function selectedLanguage(params, next) {
  return language(params.getAll("lang").length === 1 ? params.get("lang") : null, next);
}
export function destination(next, lang, error) {
  const [path, hash] = safeNext(next).split("#");
  const params = new URLSearchParams({ lang: language(lang, path) });
  if (error) params.set("auth_error", error);
  return `${path}?${params}${hash ? `#${hash}` : ""}`;
}
export function returnContext(params) {
  const next = safeNext(params.get("next"));
  return { next, lang: selectedLanguage(params, next) };
}
export function readState(value) {
  const match = /^([A-Za-z0-9_-]{43})\.(ja|en)\.(\/[^?]*)$/.exec(value ?? "");
  if (!match || safeNext(match[3]) !== match[3]) return null;
  return { next: match[3], lang: match[2] };
}
export function canonicalRedirect(url) {
  const match = CANONICAL_PATHS.get(url.pathname);
  return match ? { location: destination(match[0], selectedLanguage(url.searchParams, match[0])), status: match[1] } : null;
}
