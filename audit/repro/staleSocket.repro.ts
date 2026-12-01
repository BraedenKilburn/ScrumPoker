// Repro for the stale-socket findings in audit/STATE_MACHINE_AUDIT.md
// (TLA+ invariants StaleCloseNeverDestroys / LiveClientRegistered).
//
//   cd backend && bun ../audit/repro/staleSocket.repro.ts      (~35 s: waits out one grace period)
//
// "Half-open" is simulated by keeping a socket open from the test side
// and closing it later: to the server that is exactly a socket whose
// close it has not processed yet. Messages arriving on it are ignored,
// as they would be on a dead link.
process.env.PORT = "0";
const { server } = await import("../../backend/src/index");
const base = `ws://localhost:${server.port}/`;
const tick = (ms = 150) => new Promise((r) => setTimeout(r, ms));

function open(room: string, name: string, log: string[], label = name): Promise<WebSocket> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`${base}?roomId=${room}&username=${name}`);
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data));
      const d = m.data?.username ?? m.data?.reason ?? m.data?.message ?? "";
      if (m.type === "voteStatus") log.push(`${label} <- voteStatus(revealed=${m.data.revealed})`);
      else log.push(`${label} <- ${m.type}${d ? `(${d})` : ""}`);
    };
    ws.onclose = (e) => log.push(`${label} closed ${e.code} "${e.reason}"`);
    ws.onopen = () => resolve(ws);
  });
}
const dump = (title: string, log: string[]) => {
  console.log(`\n### ${title}`);
  for (const l of log) console.log("  " + l);
};

// A: the member's late-closing old socket destroys the room the member
//    has since re-created (they are its admin now, and classify() asks
//    "is this NAME the admin", not "is this the admin's socket").
{
  const log: string[] = [];
  const admin = await open("sa", "admin", log);
  const m1 = await open("sa", "m", log, "m[old]");
  await tick();
  m1.onmessage = null; // m's link is dead from here on: nothing reaches it
  log.push("-- admin leaves deliberately; m's network drops at the same time");
  admin.close(1000, "User left room");
  await tick();
  log.push("-- m's client reconnects: room is gone, so m re-creates it as admin; c joins");
  await open("sa", "m", log, "m[new]");
  await open("sa", "c", log);
  await tick();
  log.push("-- server finally processes m's OLD socket close");
  m1.close(1001);
  await tick(300);
  dump("A stale close of the new admin's old socket destroys the new room", log);
}

// B: same start, but the old admin's reload wins the race and m re-joins
//    as a plain member. The stale close then unregisters m's live socket.
{
  const log: string[] = [];
  const admin = await open("sb", "admin", log);
  const m1 = await open("sb", "m", log, "m[old]");
  await tick();
  m1.onmessage = null;
  log.push("-- admin reloads (1001) while m's network drops");
  admin.close(1001);
  await tick();
  const admin2 = await open("sb", "admin", log, "admin[new]");
  const m2 = await open("sb", "m", log, "m[new]");
  await tick();
  log.push("-- server processes m's OLD socket close");
  m1.close(1001);
  await tick();
  log.push("-- m votes, admin reveals");
  m2.send(JSON.stringify({ type: "submitVote", data: { vote: "3" } }));
  await tick();
  admin2.send(JSON.stringify({ type: "revealVotes" }));
  await tick();
  log.push("-- 31 s later (grace period for the 'lost' m expires), m votes again");
  await tick(31_000);
  m2.send(JSON.stringify({ type: "submitVote", data: { vote: "5" } }));
  await tick(300);
  dump("B stale close unregisters m's live socket, then expels m while connected", log);
}

server.stop(true);
process.exit(0);
