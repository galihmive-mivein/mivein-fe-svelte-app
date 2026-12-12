# AGENTS.md — Frontend Project Guidelines (`mivein-fe-svelte-app`)

Always start by reading:
[docs/read-first.md](docs/read-first.md)

---

## 1. Tech Stack & Strict Constraints

- **Stack:** SvelteKit 3 (`@sveltejs/kit` v3), Svelte 5 (Runes), Vite, Tailwind CSS v4.
- **No `svelte.config.js`:** All SvelteKit options live directly inside `sveltekit()` in `vite.config.ts`. Never recreate `svelte.config.js`.
- **Vite Plugin:** Always use `sveltekit()` from `@sveltejs/kit/vite` (never `svelte()` from `@sveltejs/vite-plugin-svelte`).
- **Reserved `src/env.ts`:** Reserved by SvelteKit 3 for native schema-based env validation. Custom env helpers belong in `#lib/env.ts`.
- **Subpath Imports:** Prefer Node subpath imports (`#lib/*`) over legacy `$lib` aliases.
- **Backend Resilience:** Maintain graceful fallback to **Standalone Mode** when the backend SSE stream (`GET /api/v1/stream/metrics`) is unreachable.

---

## 2. Execution Environment (WSL Debian Mandate)

- All CLI validation and runtime commands (`pnpm`, `bun`, `repomix`, `gh`) **MUST** be executed inside the **WSL Debian** environment.
- Normal `git` commands may run directly from the active shell (PowerShell/CMD or WSL) without `wsl -d Debian`; this exception does not apply to the validation or runtime commands above.
- From a Windows host shell (PowerShell/CMD), prefix commands with `wsl -d Debian -- bash -lc "<command>"` and convert Windows paths (`D:\...`) to WSL paths (`/mnt/d/...`).
- Ensure created or edited scripts, `.env*`, templates, Markdown, and JSON files use **LF (`\n`)** line endings, never CRLF (`\r\n`).

---

## 3. Essential Commands & Validation

Zero-warning policy: `svelte-check` must pass with `0 errors` and `0 warnings`.

```bash
# Install dependencies
pnpm install

# Run local development server
pnpm dev

# Type-check & Svelte diagnostics
pnpm check

# Formatting & lint check
pnpm lint
```
