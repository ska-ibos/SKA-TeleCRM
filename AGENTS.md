<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Working rules for this project (every change, every session)

Start by reading `README.md` (the **Current status** section says what is built, what is running and what is pending), then the relevant file in `docs/`.

1. **Document every change.** A task is not done until `README.md` is accurate: update **Current status** (what changed, what is pending, what the user still has to configure) and the run or setup instructions. Add or update the matching doc in `docs/` and link it from the README's Docs list. Write so a new session with no chat history can pick up the work.
2. **Validate everything.** Use Zod schemas (`src/lib/validations`) for every API input. Check env/config values at the point of use and fail with a clear message that names the variable (never echo secrets). Put limits on external data: sizes, content types, id formats, https-only URLs. Add tests for the invalid cases, not only the happy path.
3. **Shared database.** TeleCRM runs on the shared SKA OS Supabase database: migrations are additive only (`tc_` prefix), nothing is dropped, deleted or truncated, and SKA OS tables are read-only. Don't write test data to it. If you must, mark it simulated and close it, and say so.
4. **Secrets.** Never commit `.env` or copies of it, and never print secrets (tokens, keys, URLs with `?token=`) in chat or logs. Write them to files the user opens.
5. **Before you finish,** run `npm test`, `npm run typecheck` and, for route or config changes, `npm run build`.
