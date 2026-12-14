import { bindings, defineConfig } from "cf/config";

// Asset sources are configured by publicDir in vite.config.ts.
// OAuth secrets remain optional runtime bindings; see auth/README.md.
export default defineConfig({
	accountId: "29b9aa8031009acda1162543a1eae706",
	worker: {
		name: "mashu",
		compatibilityDate: "2026-11-10",
		compatibilityFlags: ["nodejs_compat"],
		entrypoint: "auth/index.js",
		assets: {
			runWorkerFirst: ["/api/*", "/program.html", "/index.html", "/index", "/index/", "/programs/quic-encode-rv64", "/programs/quic-encode-rv64.html", "/programs/quic-encode-rv64/"],
			htmlHandling: "auto-trailing-slash",
			notFoundHandling: "none",
		},
		observability: { enabled: true, redactQueryString: true, traces: { enabled: true } },
		env: {
			ASSETS: bindings.assets(),
			...(process.env.MASHU_D1_ID ? { DB: bindings.d1({ id: process.env.MASHU_D1_ID }) } : {}),
			SUBMISSIONS_ENABLED: bindings.text(process.env.MASHU_D1_ID && process.env.MASHU_SUBMISSIONS_ENABLED === "1" ? "1" : "0"),
		},
	},
});
