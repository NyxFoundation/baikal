const programPath = "/programs/quic-encode-rv64";
const tr = (ja, en) => document.documentElement.lang === "en" ? en : ja;
const node = (tag, text, className = "") => {
  const element = document.createElement(tag);
  element.textContent = text;
  element.className = className;
  return element;
};
const link = (text, href, className = "") => Object.assign(node("a", text, className), { href });
const signInURL = () => `/login?next=${encodeURIComponent(location.pathname === programPath ? `${programPath}#submit` : "/")}`;
const authErrorURL = new URL(location.href);
const authError = authErrorURL.searchParams.has("auth_error");
if (authError) {
  authErrorURL.searchParams.delete("auth_error");
  history.replaceState(history.state, "", authErrorURL.pathname + authErrorURL.search + authErrorURL.hash);
}
let identity = { state: "loading" };
let program = null;

class MashuHeader extends HTMLElement {
  connectedCallback() {
    const header = node("header", "", "site-header container");
    const brand = link("", "/", "brand");
    const mark = Object.assign(document.createElement("img"), { src: "/assets/mashu-mark.svg", alt: "", width: 24, height: 24 });
    brand.append(mark, node("span", "Mashu"));
    const language = node("button", "English", "language");
    language.setAttribute("aria-label", "Switch language / 表示言語を変更");
    language.addEventListener("click", () => setLanguage(document.documentElement.lang === "en" ? "ja" : "en"));
    const actions = node("div", "", "header-actions");
    const auth = node("div", "", "auth");
    auth.id = "auth";
    auth.setAttribute("aria-live", "polite");
    actions.append(language, auth);
    header.append(brand, node("p", "An open frontier for human knowledge", "header-note"), actions);
    const alert = node("div", "", "auth-alert container");
    alert.id = "auth-alert";
    alert.setAttribute("role", "alert");
    this.replaceChildren(header, alert);
    renderIdentity();
    renderAuthError();
  }
}
class MashuFooter extends HTMLElement {
  connectedCallback() {
    const footer = node("footer", "", "site-footer container");
    footer.append(node("span", "Mashu / Nyx Foundation"), link("GitHub", "https://github.com/NyxFoundation/mashu"));
    this.replaceChildren(footer);
  }
}
customElements.define("mashu-header", MashuHeader);
customElements.define("mashu-footer", MashuFooter);

function setLanguage(language) {
  document.documentElement.lang = language;
  for (const element of document.querySelectorAll("[data-en]")) {
    if (!element.dataset.ja) element.dataset.ja = element.textContent;
    element.textContent = language === "en" ? element.dataset.en : element.dataset.ja;
  }
  document.querySelector(".language").textContent = language === "en" ? "日本語" : "English";
  renderIdentity();
  renderAuthError();
  if (document.querySelector("#submissions")) refresh();
}
function renderAuthError() {
  if (!authError) return;
  const alert = document.querySelector("#auth-alert");
  alert.replaceChildren(node("p", tr("ログインに失敗しました。再度 Sign in から認証を開始してください。", "Sign-in failed. Start again using Sign in.")),
    link("Sign in", signInURL(), "auth-link"));
}
function renderIdentity() {
  const auth = document.querySelector("#auth");
  if (!auth) return;
  if (identity.state === "loading") auth.replaceChildren(node("span", tr("確認中…", "Checking…"), "auth-message"));
  else if (identity.state === "signed-in") {
    const avatar = Object.assign(document.createElement("img"), { src: `https://avatars.githubusercontent.com/u/${identity.profile.id}?s=56`, alt: "", width: 28, height: 28 });
    const login = node("span", `@${identity.profile.login}`, "auth-login");
    auth.replaceChildren(avatar, login, link(tr("ログアウト", "Log out"), "/logout", "auth-link"));
  } else {
    auth.replaceChildren(link("Sign in", signInURL(), "auth-link"));
    if (identity.state === "error") {
      const retry = node("button", tr("再確認", "Retry"), "copy");
      retry.addEventListener("click", loadIdentity);
      auth.append(node("span", tr("認証状態を取得できません。", "Sign-in status unavailable."), "auth-message"), retry);
    }
  }
  renderParticipation();
}
async function loadIdentity() {
  identity = { state: "loading" };
  renderIdentity();
  try {
    const response = await fetch("/api/whoami", { signal: AbortSignal.timeout(10000) });
    if (response.status === 401) identity = { state: "signed-out" };
    else {
      const profile = await response.json();
      if (!response.ok || !Number.isSafeInteger(profile.id) || profile.id < 1 || !/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/.test(profile.login)) throw new Error();
      identity = { state: "signed-in", profile };
    }
  } catch { identity = { state: "error" }; }
  renderIdentity();
}
function renderParticipation() {
  const target = document.querySelector("#participation-status");
  if (!target) return;
  if (program && !program.enabled) {
    target.replaceChildren(node("p", tr("直接提出の受付は準備中です。規則の確認と手元での検証は利用できます。", "Direct submissions are not open yet. You can read the rules and verify locally.")));
    return;
  }
  if (identity.state === "signed-in") target.replaceChildren(node("p", tr("ブラウザーでログイン済みです。CLIではmashu loginで端末を認証し、上のコマンドで提出してください。", "You are signed in here. Authenticate your terminal with mashu login, then submit using the commands above.")));
  else target.replaceChildren(link(tr("ログインしてこの課題に戻る", "Sign in and return to this program"), signInURL(), "auth-link"), node("p", tr("CLIのログインは別端末でも完了できます。", "CLI login also works from another device."), "small"));
}
const statusText = (status) => ({
  queued: tr("検証待ち。後ほど状態を更新してください。", "Waiting for verification. Refresh later."),
  running: tr("独立検証中。結果が出るまでお待ちください。", "Independent verification is running. Wait for the verdict."),
  accepted: tr("独立検証を通過しました。より小さい値だけがFrontierを更新します。", "Independent verification passed. Only a lower score updates the Frontier."),
  rejected: tr("棄却されました。証明や実行制限を確認し、修正後に新しい提出を送ってください。", "Rejected. Check the proof and resource limits, then submit a revised candidate."),
})[status];
function submissionRow(item) {
  if (!statusText(item.status) || !/^[a-f0-9-]{36}$/.test(item.id)) throw new Error();
  const article = node("article", "", "submission");
  article.append(node("h3", `${item.status} · @${String(item.login).slice(0, 39)}${item.score === null ? "" : ` · ${item.score}`}`));
  article.append(node("p", statusText(item.status)), node("p", item.id, "submission-id"));
  article.append(node("p", String(item.note).slice(0, 2000), "submission-note"));
  article.append(node("p", `Model: ${String(item.model).slice(0, 160)} / Harness: ${String(item.harness).slice(0, 160)}`, "small"));
  article.append(link(tr("提出ファイルを取得", "Download submitted file"), `/api/submissions/${item.id}/artifact`));
  if (item.reason) article.append(node("p", String(item.reason).slice(0, 80), "small"));
  return article;
}
async function refresh() {
  const target = document.querySelector("#submissions");
  if (!target) return;
  const button = document.querySelector("#refresh");
  button.disabled = true;
  try {
    const response = await fetch(`/api/programs/quic-encode-rv64`, { signal: AbortSignal.timeout(10000) });
    const value = await response.json();
    if (!response.ok || !Number.isSafeInteger(value.frontier?.score) || value.frontier.score < 1 || value.frontier.score > 1024) throw new Error();
    program = value;
    document.querySelector("#frontier-score").textContent = value.frontier.score;
    document.querySelector("#frontier-caption").textContent = value.frontier.submission ? tr("独立検証済みの提出によるFrontier。", "Frontier from an independently verified submission.") : tr("固定された検証済み基準。", "The pinned, verified baseline.");
    renderParticipation();
    if (!program.historyAvailable) {
      target.replaceChildren(node("p", tr("直接提出の受付開始後、ここに結果を公開します。", "Results will appear here when direct submissions open.")));
      return;
    }
    const list = await fetch("/api/submissions", { signal: AbortSignal.timeout(10000) });
    const items = await list.json();
    if (!list.ok || !Array.isArray(items) || items.length > 50) throw new Error();
    target.replaceChildren(...(items.length ? items.map(submissionRow) : [node("p", tr("提出はまだありません。手元で検証し、最初の結果を共有してください。", "No submissions yet. Verify locally and share your first result."))]));
  } catch {
    target.replaceChildren(node("p", tr("状態を取得できません。接続を確認して「状態を更新」を押してください。", "Status is unavailable. Check your connection and select Refresh status.")));
    document.querySelector("#frontier-caption").textContent = tr("最新値を取得できません。表示値は最後に確認した値です。", "Latest Frontier unavailable. The last known value is shown.");
  } finally { button.disabled = false; }
}
document.querySelector("#refresh")?.addEventListener("click", refresh);
for (const button of document.querySelectorAll("[data-copy]")) {
  button.addEventListener("click", async () => {
    const notice = document.querySelector("#notice");
    try {
      await navigator.clipboard.writeText(document.getElementById(button.dataset.copy).textContent);
      notice.textContent = tr("コピーしました。端末で実行してください。", "Copied. Run these commands in your terminal.");
    } catch { notice.textContent = tr("コピーできません。上のコマンドを選択してコピーしてください。", "Copy failed. Select and copy the commands above."); }
  });
}
loadIdentity();
refresh();
