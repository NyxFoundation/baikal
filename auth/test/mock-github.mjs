// In-process mock of the GitHub OAuth + API surface used by auth/index.js.
// This stands in for github.com in the automated suite; live OAuth
// verification against github.com is covered separately in auth/README.md.
//
// The mock enforces the same request shapes as the real provider:
//   POST https://github.com/login/oauth/access_token
//     - expects the registered client_id/client_secret and a known code
//     - answers application/json with an access_token (once per code)
//   GET https://api.github.com/user
//     - expects a Bearer token that the mock issued
// Everything else 404s, so a wrongly-routed worker call shows up fast.

const PROFILE = {
  login: "mashu-participant",
  id: 90210,
  avatar_url: "https://avatars.githubusercontent.com/u/90210?v=4",
  html_url: "https://github.com/mashu-participant",
};

export function createMockGitHub({ clientId, clientSecret, failToken = false, failProfile = false, profile = PROFILE } = {}) {
  const issuedTokens = new Map();
  const consumedCodes = new Set();

  const handler = async (url, init) => {
    const parsed = new URL(url.toString());

    if (parsed.href === "https://github.com/login/oauth/access_token" && init?.method === "POST") {
      const params = new URLSearchParams(init.body ?? "");
      if (failToken) return jsonResponse(503, { error: "unavailable" });
      if (
        params.get("client_id") !== clientId ||
        params.get("client_secret") !== clientSecret ||
        params.get("redirect_uri") !== "https://site.test/auth/callback"
      ) {
        return jsonResponse(400, { error: "bad_verification_code", error_description: "..." });
      }
      const code = params.get("code") ?? "";
      if (!code.startsWith("mock-code-") || consumedCodes.has(code)) {
        return jsonResponse(400, { error: "bad_verification_code", error_description: "..." });
      }
      consumedCodes.add(code);
      const accessToken = `mock-token-${code}`;
      issuedTokens.set(accessToken, code);
      return jsonResponse(200, { access_token: accessToken, token_type: "bearer", scope: "" });
    }

    if (parsed.href === "https://api.github.com/user") {
      const authorization = init?.headers?.authorization ?? init?.headers?.Authorization ?? "";
      const token = authorization.replace(/^Bearer /, "");
      if (!issuedTokens.has(token)) return jsonResponse(401, { message: "Bad credentials" });
      if (failProfile) return jsonResponse(500, { message: "boom" });
      return jsonResponse(200, profile);
    }

    return jsonResponse(404, { message: "Not Found" });
  };

  handler.profile = profile;
  handler.issuedTokens = issuedTokens;
  return handler;
}

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}
