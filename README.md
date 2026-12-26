<div align="center">

<img src="docs/media/logo.svg" width="72" alt="">

# Scrum Poker

**Plan poker, without the fluff.**

Real-time story point estimation for agile teams.<br>
Pick a name, share a room ID, and vote together. No sign-up, no tracking.

[![Quality](https://github.com/BraedenKilburn/ScrumPoker/actions/workflows/quality.yml/badge.svg?branch=main)](https://github.com/BraedenKilburn/ScrumPoker/actions/workflows/quality.yml)
[![Vue 3](https://img.shields.io/badge/Vue-3-42b883?logo=vuedotjs&logoColor=white)](https://vuejs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Bun 1.5](https://img.shields.io/badge/Bun-1.5-14151a?logo=bun&logoColor=white)](https://bun.sh)

### [Try it at myscrumpoker.com →](https://myscrumpoker.com)

[Features](#features) · [Quick start](#quick-start) · [Architecture](#architecture) · [Deployment](#deployment) · [Contributing](#contributing)

<img src="docs/media/demo-classic.gif" width="880" alt="Demo: creating a room, choosing the Fibonacci deck, voting with four teammates, revealing the votes and sending reactions">

</div>

## Features

- **Hidden until the reveal.** Teammates see _that_ you voted, never _what_. The server masks every vote until the admin reveals the round.
- **Four decks.** Fibonacci, T-shirt sizes, powers of 2, and 1–10, switchable mid-session.
- **Instant results.** See the average, median, and distribution as soon as the cards turn over.
- **Voters and spectators.** Watch a session without a hand of cards or counting toward the tally.
- **Room controls.** The admin can lock votes, start a new round, hand over the admin role, or remove a participant.
- **Live reactions.** Send an emoji to the whole room, or throw one at a teammate from the 3D table.
- **Survives a bad connection.** A refresh or network drop holds your seat and your vote for 30 seconds.
- **Room alerts.** Optional sounds and desktop notifications for new rounds and reveals.
- **Your look.** Light, dark, or system appearance, and an emoji avatar.

### Pull up a chair at the 3D table

Every room can also be played at [`/3d`](https://myscrumpoker.com/3d). Drag a card onto the felt, watch the cards flip, and celebrate when everyone agrees. It shares the same rooms as the classic view, so each teammate can use whichever they prefer.

<div align="center">
  <img src="docs/media/demo-3d.gif" width="800" alt="Demo: joining the 3D table, dragging a 5 onto the felt, revealing the votes and celebrating a consensus with confetti">
</div>

### Light, dark, and mobile

<table>
  <tr>
    <th>Light</th>
    <th>Dark</th>
    <th>Mobile</th>
  </tr>
  <tr>
    <td width="41%"><img src="docs/media/room-light.png" alt="A room with revealed votes in light appearance"></td>
    <td width="41%"><img src="docs/media/room-dark.png" alt="The same room in dark appearance"></td>
    <td width="18%"><img src="docs/media/room-mobile.png" alt="The same room on a phone-sized screen"></td>
  </tr>
</table>

## Quick start

You need [Docker](https://docs.docker.com/get-docker/) with Compose.

```bash
git clone https://github.com/BraedenKilburn/ScrumPoker.git
cd ScrumPoker
cp frontend/.env.sample frontend/.env.development
docker compose -f docker-compose.dev.yml up --build
```

Open <http://localhost:8080>. The backend listens on `ws://localhost:3000`, and both sides reload as you edit.

<details>
<summary><strong>Run without Docker</strong></summary>

<br>

You need [Bun](https://bun.sh) 1.5 or later (Node isn't needed: `bunfig.toml` runs Vite and Vitest under Bun too). After cloning and creating the environment file as above, install once from the repository root:

```bash
bun install
```

Then start each side in its own terminal:

```bash
cd backend && bun --watch src/index.ts
```

```bash
cd frontend && bun run dev
```

</details>

<details>
<summary><strong>Fill a room with test users</strong></summary>

<br>

Join a room in your browser first, so that you are its admin, then run this from `backend/`:

```bash
bun run seed <room-id> --voters 12 --spectators 6 --vote 0.5
```

`--vote` is the fraction of voters who have already voted. Press <kbd>Ctrl</kbd>+<kbd>C</kbd> to remove everyone.

</details>

### Frontend environment

These are read at build time from `frontend/.env.development` or `frontend/.env.production`.

| Variable                    | Purpose                                                                                              |
| --------------------------- | ---------------------------------------------------------------------------------------------------- |
| `VITE_SOCKET_URL`           | WebSocket URL of the backend. The sample uses `ws://localhost:3000`.                                 |
| `VITE_PRIMEVUE_LICENSE_KEY` | [PrimeVue](https://primevue.org) license key. Without one the app works, but shows a license notice. |

Backend variables are listed in [Operations](docs/operations.md#environment-variables).

## Architecture

```mermaid
flowchart LR
    subgraph Browser
        UI["Classic and 3D views"] <--> Session["Room session<br/>and state"]
    end
    subgraph Backend["Bun server"]
        Parser["Message<br/>validation"] --> Rooms["In-memory<br/>rooms"]
        Rooms --> Snapshots["Vote masking<br/>and broadcast"]
    end
    Session -- "votes, reactions,<br/>admin actions" --> Parser
    Snapshots -- "room updates" --> Session
```

Rooms live only in the server's memory. There is no database, and a room is gone once its admin leaves. The message types in `shared/types.ts` are the contract between the two sides.

| Layer    | Built with                                                             |
| -------- | ---------------------------------------------------------------------- |
| Frontend | Vue 3, TypeScript, Vite, Pinia, PrimeVue, three.js, native CSS         |
| Backend  | Bun's built-in WebSocket server, TypeScript, no runtime dependencies   |
| Tooling  | Bun (lint, format, type-check, test), Vitest, Lefthook, GitHub Actions |

```text
├── frontend/   Vue app: views, composables, and the 3D scene
├── backend/    Bun WebSocket server and its tests
├── shared/     Types and rules used by both sides
├── docs/       Operations, design notes, and media
└── scripts/    Deployment and asset compression
```

The [glossary](GLOSSARY.md) defines the domain terms (rooms, rounds, presence, snapshots) and the rules behind them.

## Development

Run checks for the whole workspace from the repository root:

| Command              | What it does                                        |
| -------------------- | --------------------------------------------------- |
| `bun run lint`       | Lint with `bun lint` (`lint:fix` applies fixes)     |
| `bun run fmt`        | Format with `bun fmt` (`fmt:check` only checks)     |
| `bun run type-check` | Type-check the frontend and backend                 |
| `bun run test`       | Run both test suites, with coverage for the backend |
| `bun run build`      | Build the frontend for production                   |

Production runs the backend as a compiled executable, so after a backend change also run its tests compiled:

```bash
bun run --cwd backend test:aot
```

## Deployment

The frontend is a static site and the backend is a single container.

1. **Build the frontend.** Set `VITE_SOCKET_URL` to your public socket URL, such as `wss://example.com/ws`, then build:

   ```bash
   cp frontend/.env.sample frontend/.env.production
   # edit frontend/.env.production
   bun install --frozen-lockfile
   bun run build
   ```

2. **Start the backend.** It listens on `127.0.0.1:3000`:

   ```bash
   docker compose -f docker-compose.prod.yml up --build --detach
   ```

3. **Put a web server in front.** Serve `frontend/dist`, falling back to `index.html` for unknown paths, and proxy `/ws` and everything below it to the backend with the prefix intact.

See [Operations](docs/operations.md) for the health endpoint, logs, environment variables, and uptime monitoring.

## Roadmap

Features are weighed against one principle: **no accounts, no tracking, no database.**

- **Story context and queue:** show the item being voted on above the board, and step through a short list.
- **Consensus and outliers in the classic view:** celebrate agreement and highlight the highest and lowest votes, as the 3D table already does.
- **Round timer:** an admin-started countdown, with an optional automatic reveal.
- **End-of-session summary:** copy or export each story and its estimate, entirely in the browser.

Accounts, Jira or Linear import, server-side history, and analytics are out of scope.

## Contributing

Bug reports, ideas, and pull requests are welcome. For anything large, please [open an issue](https://github.com/BraedenKilburn/ScrumPoker/issues) first.

1. Fork the repository and create a branch.
2. Run `bun install`, which also installs the pre-commit checks.
3. Make your change, with tests where behavior changes.
4. Open a pull request. CI runs the same checks, plus a build of the backend image.

---

<div align="center">

Created by [Braeden Kilburn](https://github.com/BraedenKilburn)

</div>
