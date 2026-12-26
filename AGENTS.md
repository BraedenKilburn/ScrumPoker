# AGENTS.md

- The root is a Bun workspace for `frontend/` and `backend/`; install dependencies and run cross-project checks from the root.
- `frontend/` uses Bun + Vite + Vue 3; `backend/` uses Bun.
- `shared/` contains TypeScript types shared between frontend and backend (imported as `@shared/*`).

## Commands

- Dev stack: `docker compose -f docker-compose.dev.yml up --build`
- Prod stack: `docker compose -f docker-compose.prod.yml up --build`
- Frontend: `bun run dev`, `bun run build`, `bun run type-check`, `bun run lint` (`bun lint`), `bun run fmt` (`bun fmt`), `bun run test`
- Backend: `bun --watch src/index.ts` for local dev, `bun run type-check` (`bun check`), `bun test` for coverage-enabled tests
- Workspace checks: `bun run lint`, `bun run fmt`, `bun run type-check`, `bun run test`
- The pre-commit hook (`lefthook.yml`) formats and lints staged files and runs the whole type-check and test suite. When you're about to commit, let it be the final full run.

## Frontend Patterns

- `frontend/src/composables/useRoomSession.ts` is the room orchestrator: it owns the single `RoomConnection` (from `@/modules/roomConnection`), the single message `switch`, and session-wide state. Do not add a second message handler.
- Room state (roster, votes, visibility, lock, admin, deck) lives in `createRoomState` (`frontend/src/modules/roomState.ts`), one instance per session. The switch calls one transition per message (`adoptSnapshot`, `memberVoted`, `roundCleared`, …) and acts on its return value for cues and toasts; the Pinia root store holds only the confirmed username. Test room rules in `__tests__/roomState.test.ts`, not through the session.
- `frontend/src/modules/roomConnection.ts` owns the connection: `createRoomConnection({ url, onMessage, onStatus, socketFactory? })` returns a handle with named senders (`submitVote`, `sendReaction`, …) plus `disconnect`/`updateUrl`. The reconnect state machine lives in the closure and is unit-tested through the injected `socketFactory` seam (`__tests__/roomConnection.test.ts`). There is no module-level connection singleton — the session holds the one handle.
- Feature-specific UI state goes in its own composable under `frontend/src/composables/`, instantiated by the session (template: `useReactions.ts`). Feature composables receive session state as refs (e.g. `username`, `connectionStatus`) and receive any senders they need as functions from the session (e.g. `sendReaction`) — they do not import the connection themselves. They expose plain methods for the session's message switch to call — never forward raw server messages into them; the switch stays the one place that maps messages to behavior.
- A feature composable that owns timers or other cleanup exposes a `dispose()` for `teardownRoomSession` to call. The session re-exports the feature's view-facing surface from its own return object so views keep a single `useRoomSession(...)` entry point.
- The 3D frontend (`/3d`, `views/Table3D*.vue`) runs on the same `useRoomSession`. `frontend/src/modules/table3d/scene.ts` owns everything three.js: views hand it plain data (`showLobby`, `setRoom`) and it animates the difference; it never reads the session or decides a room rule. Pure rules it relies on live beside it (`seating.ts`) or in `modules/roundResult.ts`, where they are unit-tested. `three` must stay out of the entry and classic room chunks.

## Repo Gotchas

- Frontend env files come from `frontend/.env.sample`; create `frontend/.env.development` and `frontend/.env.production` from it.
- Frontend reads `VITE_SOCKET_URL`.
- Frontend Vite alias `@` points to `frontend/src`. `frontend/tsconfig.json` repeats the aliases for `bun test`.
- Frontend tests import from `vitest`, which is built into `bun test`; the package isn't installed. `frontend/test-setup.ts` compiles `.vue` files for them. Run them with `--isolate`, as the script does, so files can't affect each other.
- Frontend dev server runs on port `8080`. It polls for file changes only with `VITE_USE_POLLING=true`, which `docker-compose.dev.yml` sets.
- Backend entrypoint is `backend/src/index.ts`.
- The Docker release image runs the backend as an executable made by `bun compile` (no JIT, shell or `bun` inside, so no `docker exec ... bun`). Type errors fail that build, and anything read from disk at runtime must be embedded with `--asset`. Run `bun run test:aot` in `backend/` after backend changes.

## Agent skills

### Issue tracker

Issues and PRDs are tracked as GitHub issues in `BraedenKilburn/ScrumPoker` (via the `gh` CLI). See `docs/agents/issue-tracker.md`.

### Triage labels

The five canonical triage labels, used as-is. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` at the repo root. There are no ADRs yet; the first one creates `docs/adr/`. See `docs/agents/domain.md`.
