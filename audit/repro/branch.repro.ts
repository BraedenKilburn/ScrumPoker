// Re-runs the audit's server findings (membership.repro.ts F1/F4,
// staleSocket.repro.ts A/B, voteReplica.repro.ts's server side) the way a
// client from feat/robust-presence-voting connects: with a per-tab
// `session` id, replayed on reconnect. Prints PASS/FAIL per check.
//
//   cd backend && bun ../audit/repro/branch.repro.ts      (~35 s: waits out one grace period)
process.env.PORT = "0";
const { server } = await import("../../backend/src/index");
const base = `ws://localhost:${server.port}/`;
const tick = (ms = 150) => new Promise((r) => setTimeout(r, ms));

type Sock = { ws: WebSocket; log: string[]; closed?: { code: number; reason: string } };

function open(
  room: string,
  name: string,
  session: string,
  log: string[],
  label = name,
): Promise<Sock> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`${base}?roomId=${room}&username=${name}&session=${session}`);
    const s: Sock = { ws, log };
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data));
      const d = m.data?.username ?? m.data?.participant ?? m.data?.reason ?? "";
      if (m.type === "voteStatus") log.push(`${label} <- voteStatus(revealed=${m.data.revealed})`);
      else if (m.type === "ownVote")
        log.push(`${label} <- ownVote(${m.data.vote},r${m.data.round})`);
      else log.push(`${label} <- ${m.type}${d ? `(${d})` : ""}`);
    };
    ws.onclose = (e) => {
      s.closed = { code: e.code, reason: e.reason };
      log.push(`${label} closed ${e.code} "${e.reason}"`);
    };
    ws.onopen = () => resolve(s);
  });
}
const send = (s: Sock, type: string, data?: unknown) =>
  s.ws.send(JSON.stringify(data === undefined ? { type } : { type, data }));

let failures = 0;
function check(name: string, ok: boolean) {
  if (!ok) failures++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}`);
}
function dump(title: string, log: string[]) {
  console.log(`\n### ${title}`);
  for (const l of log) console.log("    " + l);
}
const has = (log: string[], line: string) => log.some((l) => l === line);
const hasPrefix = (log: string[], p: string) => log.some((l) => l.startsWith(p));

// F1: reconnect while the server still holds the old socket, same tab.
{
  const log: string[] = [];
  const admin = await open("f1", "admin", "sA", log);
  const bobOld = await open("f1", "bob", "sB", log, "bob[old]");
  await tick();
  bobOld.ws.onmessage = null; // bob's link is dead; the server doesn't know yet
  log.push("-- bob's tab reconnects with its session (old socket still registered)");
  const bobNew = await open("f1", "bob", "sB", log, "bob[new]");
  await tick(300);
  log.push("-- someone else tries the name 'bob' with another session");
  const imposter = await open("f1", "bob", "sX", log, "imposter");
  await tick(300);
  dump("F1 same-tab reconnect while the old socket is open", log);
  check("bob[new] gets a Snapshot", has(log, "bob[new] <- joinRoomSuccess"));
  check("bob[old] closed Superseded", bobOld.closed?.reason === "Superseded");
  check(
    "room hears nothing about bob reconnecting",
    !log.some((l) => l.startsWith("admin <- user") && l.includes("bob") && !l.includes("Joined")),
  );
  check("another session under 'bob' is refused 4001", imposter.closed?.code === 4001);
  check("bob[new] still open", bobNew.closed === undefined);
  void admin;
}

// F4: member removed during grace period, then their tab auto-reconnects.
{
  const log: string[] = [];
  const admin = await open("f4", "admin", "sA", log);
  const bob = await open("f4", "bob", "sB", log);
  await tick();
  bob.ws.close(1001);
  await tick();
  send(admin, "removeParticipant", { participant: "bob" });
  await tick();
  log.push("-- bob's tab reconnects (same session; never saw youWereRemoved)");
  const bob2 = await open("f4", "bob", "sB", log, "bob[re]");
  await tick(300);
  log.push("-- bob rejoins deliberately from Home (fresh session)");
  const bob3 = await open("f4", "bob", "sB2", log, "bob[home]");
  await tick(300);
  dump("F4 removal during grace sticks against the tab's own reconnect", log);
  check("bob[re] told youWereRemoved", has(log, "bob[re] <- youWereRemoved"));
  check("bob[re] closed 'Removed by admin'", bob2.closed?.reason === "Removed by admin");
  check("bob[re] never got a Snapshot", !has(log, "bob[re] <- joinRoomSuccess"));
  check(
    "participantRemoved announced once, no userLeft(bob)",
    log.filter((l) => l === "admin <- participantRemoved(bob)").length === 1 &&
      !has(log, "admin <- userLeft(bob)"),
  );
  check(
    "bob[home] with a new session joins",
    has(log, "bob[home] <- joinRoomSuccess") && !bob3.closed,
  );
}

// A: a late close of a member's old socket after they re-created the room.
{
  const log: string[] = [];
  const admin = await open("sa", "admin", "sA", log);
  const m1 = await open("sa", "m", "sM", log, "m[old]");
  await tick();
  m1.ws.onmessage = null;
  admin.ws.close(1000, "User left room");
  await tick();
  log.push("-- m's tab re-creates the room (new session after going Home); c joins");
  const m2 = await open("sa", "m", "sM2", log, "m[new]");
  const c = await open("sa", "c", "sC", log);
  await tick();
  log.push("-- late close of m's OLD socket");
  m1.ws.close(1001);
  await tick(300);
  send(m2, "revealVotes");
  await tick(300);
  dump("A stale close after re-creating the room", log);
  check("m[old] was closed by the server with 'Room closed'", m1.closed?.reason === "Room closed");
  check("new room survives (no roomClosed to c)", !hasPrefix(log, "c <- roomClosed") && !c.closed);
  check("m[new] still admin: reveal reaches c", has(log, "c <- voteStatus(revealed=true)"));
}

// B: stale close after a same-tab takeover must not unregister or expel m.
{
  const log: string[] = [];
  const admin = await open("sb", "admin", "sA", log);
  const m1 = await open("sb", "m", "sM", log, "m[old]");
  await tick();
  m1.ws.onmessage = null;
  log.push("-- admin reloads (1001) while m's network drops");
  admin.ws.close(1001);
  await tick();
  const admin2 = await open("sb", "admin", "sA", log, "admin[new]");
  const m2 = await open("sb", "m", "sM", log, "m[new]");
  await tick();
  log.push("-- server processes m's OLD socket close");
  m1.ws.close(1001);
  await tick();
  send(m2, "submitVote", { vote: "3", round: 0 });
  await tick();
  send(admin2, "revealVotes");
  await tick();
  log.push("-- 31 s later, m votes again");
  await tick(31_000);
  send(m2, "submitVote", { vote: "5", round: 0 });
  await tick(300);
  dump("B stale close after takeover", log);
  check(
    "admin's reload kept the room (admin[new] got a Snapshot)",
    has(log, "admin[new] <- joinRoomSuccess"),
  );
  check(
    "m[new] took over (no 4001)",
    m2.closed === undefined && has(log, "m[new] <- joinRoomSuccess"),
  );
  check(
    "no userDisconnected(m) from the stale close",
    !has(log, "admin[new] <- userDisconnected(m)"),
  );
  check("m[new] receives the reveal", has(log, "m[new] <- voteStatus(revealed=true)"));
  check("m not expelled after 31 s", !has(log, "admin[new] <- userLeft(m)"));
  check("m's later vote is accepted", has(log, "m[new] <- ownVote(5,r0)"));
}

// V: server side of the vote replica: stale round dropped, lock refused, every vote answered.
{
  const log: string[] = [];
  const admin = await open("sv", "admin", "sA", log);
  const v = await open("sv", "v", "sV", log);
  await tick();
  send(admin, "clearVotes");
  send(v, "submitVote", { vote: "3", round: 0 }); // cast before the clear reached v
  await tick();
  send(admin, "lockVotes");
  await tick();
  send(v, "submitVote", { vote: "5", round: 1 });
  await tick();
  dump("V votes and rounds", log);
  check("stale-round vote answered ownVote(null, r1)", has(log, "v <- ownVote(null,r1)"));
  check("stale-round vote not broadcast", !has(log, "admin <- userVoted(v)"));
  check(
    "locked vote: error then ownVote(null, r1)",
    log.filter((l) => l === "v <- ownVote(null,r1)").length === 2 && hasPrefix(log, "v <- error"),
  );
}

server.stop(true);
console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
