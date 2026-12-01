// Repro for the optimistic-vote race in audit/STATE_MACHINE_AUDIT.md.
// Real backend + the real client replica (frontend/src/modules/roomState.ts),
// wired the same way useRoomSession's switch wires it. Updated for
// feat/robust-presence-voting: rounds on reset messages, the ownVote case,
// and a session id; the last scenario is finding N1 (admin votes, then Clear).
//
//   bun --tsconfig-override=frontend/tsconfig.app.json audit/repro/voteReplica.repro.ts
process.env.PORT = "0";
const { server } = await import("../../backend/src/index");
const { ref } = await import("../../frontend/node_modules/vue");
const { createRoomState } = await import("../../frontend/src/modules/roomState");

const base = `ws://localhost:${server.port}/`;
const tick = (ms = 150) => new Promise((r) => setTimeout(r, ms));

function client(room: string, name: string) {
  const state = createRoomState({ me: ref(name) });
  const ws = new WebSocket(`${base}?roomId=${room}&username=${name}&session=s-${name}`);
  // The subset of useRoomSession's switch that touches votes.
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    if (m.type === "joinRoomSuccess") state.adoptSnapshot(m.data);
    if (m.type === "userJoined") state.memberArrived(m.data.username, m.data.role);
    if (m.type === "userVoted") state.memberVoted(m.data.username, m.data.vote);
    if (m.type === "voteStatus") state.adoptVoteSnapshot(m.data);
    if (m.type === "votesCleared") state.roundCleared(m.data.clearedBy, m.data.round);
    if (m.type === "deckChanged") state.deckChanged(m.data.deck, m.data.round);
    if (m.type === "voteLockStatus") state.lockChanged(m.data.locked);
    if (m.type === "ownVote") state.ownVoteConfirmed(m.data.vote, m.data.round);
    if (m.type === "error") console.log(`  ${name} <- error: ${m.data.message}`);
  };
  const ready = new Promise((r) => (ws.onopen = r));
  const vote = (p: string) => {
    const cast = state.castOwnVote(p);
    if (cast) ws.send(JSON.stringify({ type: "submitVote", data: cast }));
  };
  const send = (type: string, data?: unknown) => ws.send(JSON.stringify({ type, data }));
  // useRoomSession.clearAllVotes: send only; the echo resets the hand.
  const clear = () => send("clearVotes");
  return { state, ready, vote, send, clear };
}

const show = (label: string, admin: ReturnType<typeof client>, bob: ReturnType<typeof client>) =>
  console.log(
    `  ${label}: bob sees own vote=${JSON.stringify(bob.state.ownVote.value)}` +
      ` | admin sees bob=${JSON.stringify(admin.state.members.value.find((m) => m.name === "bob")?.point)}`,
  );

for (const [title, adminAction] of [
  ["admin clears the round as bob votes", (a: ReturnType<typeof client>) => a.send("clearVotes")],
  [
    "admin changes deck as bob votes",
    (a: ReturnType<typeof client>) => a.send("changeDeck", { deck: "powers2" }),
  ],
  ["admin locks votes as bob votes", (a: ReturnType<typeof client>) => a.send("lockVotes")],
  ["admin reveals votes as bob votes", (a: ReturnType<typeof client>) => a.send("revealVotes")],
] as const) {
  const room = title.split(" ")[1]; // clears | changes | locks | reveals
  const admin = client(room, "admin");
  await admin.ready;
  const bob = client(room, "bob");
  await bob.ready;
  await tick();

  console.log(`\n### ${title}`);
  // Both clicks land within one round trip: the admin's message reaches
  // the server first, bob's optimistic vote is already applied locally.
  adminAction(admin);
  bob.vote("2");
  await tick();
  show("settled", admin, bob);
  admin.send("unlockVotes");
  admin.send("revealVotes");
  await tick();
  show("after reveal", admin, bob);
}

{
  const admin = client("n1", "admin");
  await admin.ready;
  await tick();
  console.log("\n### N1 admin votes, then clicks New Round within one round trip");
  admin.vote("2");
  admin.clear();
  await tick();
  console.log(
    `  settled: admin sees own vote=${JSON.stringify(admin.state.ownVote.value)}` +
      ` | server recorded nothing (round was cleared)`,
  );
}

server.stop(true);
process.exit(0);
