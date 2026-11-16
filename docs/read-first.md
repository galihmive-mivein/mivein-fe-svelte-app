# Frontend Context & Guardrails (`mivein-fe-svelte-app`)

> **AGENT INSTRUCTION:** Read this file before analyzing or modifying any frontend code. These rules reflect SvelteKit 3 conventions and override legacy SvelteKit 1/2 patterns.

## 1. Core Stack & Build Rules
* **Stack:** SvelteKit 3 + Svelte 5 (Runes) + Vite + Tailwind CSS v4.
* **Strict Architectural Constraints (DO NOT VIOLATE):**
  * **NO `svelte.config.js`:** SvelteKit 3 deprecates `svelte.config.js`. All SvelteKit options MUST live directly inside the `sveltekit()` plugin options in `vite.config.ts`. Never generate or recreate `svelte.config.js`.
  * **Vite Plugin:** Always use `sveltekit()` from `@sveltejs/kit/vite` in `vite.config.ts`. Never replace it with `svelte()` from `@sveltejs/vite-plugin-svelte` (causes `Cannot resolve entry module index.html`).
  * **Reserved `src/env.ts`:** SvelteKit 3 reserves `src/env.ts` for native schema-based environment validation. Custom environment utilities MUST reside in `#lib/env.ts`. Never overwrite or repurpose `src/env.ts` for custom helpers.
  * **Subpath Imports:** Use Node subpath imports (`#lib/*`) configured in `package.json` and `tsconfig.json` rather than legacy `$lib` aliases where applicable.
  * **Zero-Warning Policy:** Any code modification MUST pass `svelte-check` with `0 errors` and `0 warnings`.

## 2. Backend Integration & Realtime State (`chaos.svelte`)
* **SSE Lifecycle:** Automatically connects to the backend stream at `GET /api/v1/stream/metrics` inside `onMount`.
* **Graceful Degradation (Resilience):**
  * Displays a green **`API Connected`** badge when the SSE stream is active.
  * Automatically falls back to **`Standalone Mode`** (client-side simulation) if the backend is offline or unreachable—never let a disconnected backend break the UI.
* **Control Bindings:**
  * `"Inject Chaos"` button triggers `POST /api/v1/chaos/inject`.
  * `"Abort"` button triggers `POST /api/v1/chaos/abort`.
