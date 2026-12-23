# Scrum Poker backend

The WebSocket server: one Bun process that keeps every room in memory. See the [root README](../README.md) for setup and deployment, [Operations](../docs/operations.md) for monitoring and environment variables, and the [glossary](../GLOSSARY.md) for the room rules.

Install once from the repository root with `bun install`, then run these from `backend/`:

| Command                    | What it does                                               |
| -------------------------- | ---------------------------------------------------------- |
| `bun --watch src/index.ts` | Start on port 3000 (or `PORT`) and restart on changes      |
| `bun run test`             | Run the tests with coverage                                |
| `bun run test:aot`         | Run the tests compiled, the way production runs the server |
| `bun run seed <room-id>`   | Fill a room with test users                                |
| `bun run type-check`       | Type-check                                                 |
