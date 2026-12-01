// Repro harness for the membership findings in audit/STATE_MACHINE_AUDIT.md.
// Drives the real backend (backend/src/index.ts) over real sockets.
//
//   cd backend && bun ../audit/repro/membership.repro.ts
//
// Each scenario uses its own room id so they don't interfere.
process.env.PORT = "0";
const { server } = await import("../../backend/src/index");
const base = `ws://localhost:${server.port}/`;

type Log = string[];

function open(room: string, name: string, log: Log, extra = ""): Promise<WebSocket> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`${base}?roomId=${room}&username=${name}${extra}`);
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data));
      const detail = m.data?.username ?? m.data?.participant ?? m.data?.reason ?? "";
      log.push(`${name} <- ${m.type}${detail ? `(${detail})` : ""}`);
    };
    ws.onclose = (e) => log.push(`${name} closed code=${e.code} reason="${e.reason}"`);
    ws.onopen = () => resolve(ws);
  });
}
const tick = (ms = 150) => new Promise((r) => setTimeout(r, ms));

async function scenario(title: string, body: (log: Log) => Promise<void>) {
  const log: Log = [];
  await body(log);
  await tick(300);
  console.log(`\n### ${title}`);
  for (const line of log) console.log("  " + line);
}

// F1: the server still holds the old socket (half-open after a network
// change) when the client's auto-reconnect arrives with the same name.
await scenario("F1 reconnect while server still holds the old socket", async (log) => {
  await open("f1", "admin", log);
  await open("f1", "bob", log); // bob's "old" socket: never closed, like a half-open one
  await tick();
  log.push("-- bob's client reconnects (old socket still registered server-side)");
  await open("f1", "bob", log);
});

// F2: admin page refresh. Browsers close with 1001 and no reason on reload.
await scenario("F2 admin reloads the page (close 1001, no reason)", async (log) => {
  const admin = await open("f2", "admin", log);
  await open("f2", "bob", log);
  await tick();
  log.push("-- admin closes with 1001 (page reload)");
  admin.close(1001);
  await tick();
  log.push("-- admin's reloaded page reconnects");
  await open("f2", "admin", log);
});

// F3: what depart() sees when the server closes the socket for eviction,
// with the evicted client passive (no close of its own).
await scenario("F3 admin evicts a connected member", async (log) => {
  const admin = await open("f3", "admin", log);
  await open("f3", "bob", log);
  await tick();
  admin.send(JSON.stringify({ type: "removeParticipant", data: { participant: "bob" } }));
});

// F4: member drops, admin removes them during the grace period, the
// member's client auto-reconnects.
await scenario("F4 member removed during grace period, then auto-reconnects", async (log) => {
  const admin = await open("f4", "admin", log);
  const bob = await open("f4", "bob", log);
  await tick();
  bob.close(1001);
  await tick();
  admin.send(JSON.stringify({ type: "removeParticipant", data: { participant: "bob" } }));
  await tick();
  log.push("-- bob's client reconnects (never saw youWereRemoved)");
  await open("f4", "bob", log);
});

server.stop(true);
process.exit(0);
