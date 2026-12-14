import { bindings, defineConfig } from "cf/config";

// Asset sources are configured by publicDir in vite.config.ts.
// OAuth secrets remain optional runtime bindings; see auth/README.md.
export default defineConfig({
	accountId: "29b9aa8031009acda1162543a1eae706",
	worker: {
		name: "mashu",
		compatibilityDate: "2026-11-10",
		entrypoint: "auth/index.js",
		assets: {
			htmlHandling: "auto-trailing-slash",
			notFoundHandling: "none",
		},
		env: {
			ASSETS: bindings.assets(),
		},
	},
});
