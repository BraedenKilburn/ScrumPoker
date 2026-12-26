# Implicit State Machine Audit: ScrumPoker

Date: 2026-11-30 · Commit audited: `28952e2` (main) · Depth: standard · Checker: everystate 0.4.5 (via `npx`; no Java available, so no TLC cross-check)

## 1. TL;DR

**9 machines** inventoried, **2 modelled in TLA+** (16 model-check runs), **8 findings**:

| Severity | Count | Status |
| -------- | ----- | ------ |
| high     | 3     | all confirmed on the real server + checker trace |
| medium   | 4     | all confirmed (real-server repro, code path, or checker trace) |
| low      | 1     | suspected |

Top 3 to fix:

1. **Stale socket closes act on a member's *new* connection** (H3). `depart()` and the connection registry are keyed by username, not socket. A late close of an old socket can destroy a room the member has since re-created, or unregister their live socket. When the registry entry goes, they stop receiving reveals, and 30 s later they are expelled while still connected.
2. **Reconnect refused as "Username is already taken"** (H2). After a network change, the server can still hold the old socket for up to `idleTimeout` (960 s). The client's auto-reconnect is rejected with 4001 and sent Home, and the user can't rejoin under their name until the server notices.
3. **Admin reload / Wi-Fi blip ends the room for everyone** (H1). The admin gets no grace period: one dropped socket kicks every member home, and the admin's client silently re-creates an empty room. This matches the GLOSSARY and is asserted in tests. It is reported because the consequence probably isn't intended.

Also worth fixing early: a vote clicked as the admin starts a new round **carries into the new round** (M1).

## 2. Inventory

| # | Machine | Location | State variables | Representable vs intended | Risk | Modelled? |
|---|---------|----------|-----------------|---------------------------|------|-----------|
| 1 | Member presence / membership / grace (server) | `backend/src/roomMembership.ts`, `connectionManager.ts`, `disconnectManager.ts`, `roomManager.ts` | per member: in roster, registered socket (keyed by name), grace entry; room exists; admin | per member 2×2×2 = 8 (×room exists ×is-admin) vs 3 intended (absent, present, in grace) | **high** (concurrency, 3 registries, 4 writers) | ✅ `Membership.tla` |
| 2 | Client own-vote replica vs server | `frontend/src/modules/roomState.ts`, `useRoomSession.ts` switch, `roomManager.submitVote` | `ownVote`, `votes`, `votesLocked`, `votesVisible`, `deck` (client) vs `votes`, `locked`, `revealed`, `deck` (server) | client and server copies can disagree arbitrarily vs "equal once quiescent" | **high** (optimistic updates, crossing messages) | ✅ `VoteReplica.tla` |
| 3 | Room lifecycle (implicit create / destroy) | `roomManager.joinRoom` / `leaveRoom`, `roomMembership.removeAndAnnounce` | room in map, admin, topic subscriptions, registry entries | room gone while registry and topic still hold its sockets | high | ✅ (part of `Membership.tla`) |
| 4 | Client reconnect loop | `frontend/src/modules/roomConnection.ts` | `socket` (+ its readyState), `intentionalClose`, `reconnectAttempts`, `reconnectTimer`, emitted status | 4 statuses × socket readyState × timer × flag; senders ignore all of it | medium | ❌ (explicit-ish, unit-tested) |
| 5 | Session join / teardown | `useRoomSession.ts` `join`/`connect`/`teardownRoomSession`, `RoomView.vue` | `connection` (nullable), `username` store, `isMissingUsername`, `connectionStatus` | `connect()` has no "already connected" guard | low | ❌ |
| 6 | Server restart / memory-only state | `backend/src/index.ts` singletons, client `updateUrl` | everything in memory; clients hold replicas + URL hints | split-brain on restart | medium | ❌ (by inspection) |
| 7 | Desktop-notification owner election (multi-tab) | `frontend/src/composables/useRoomNotifications.ts` | `owner`, `ownerRequest`, `activeRequest`, `releaseOwner`, `releaseActive`, `channel`, `pending`, `delivery` chain, `disposed`, `requesting`, `permission` | large; Web Locks + BroadcastChannel + localStorage | medium | ❌ **not audited**, see §6 |
| 8 | Reaction rate limiting | `useReactions.ts`, `backend/src/reactionRateLimiter.ts` | rate-limit window, client cooldown | | low | ❌ not audited |
| 9 | Stats reporter timer | `backend/src/statsReporter.ts` | timer handle | | low | ❌ not audited |

## 3. Findings

### H1. An admin's reload or network blip ends the room for everyone. *high*, confirmed

- **Evidence:** `backend/src/roomMembership.ts:55` (`classify` returns `adminLeft` for *any* close by the admin, ahead of the reason check) → `:143-147` → `roomManager.ts:123-124` destroys the room. The client auto-reconnects (`roomConnection.ts:133-135`) and `roomMembership.ts:108` → `roomManager.ts:65-75` re-creates the room with only the admin in it.
- **Scenario** (repro `audit/repro/membership.repro.ts` F2; checker `AdminDropKeepsRoom`, 4 steps):
  1. The admin presses F5, closes the lid, or changes Wi-Fi. A reload closes the socket with 1001 and no reason.
  2. Every member gets `roomClosed("Admin left the room")` and is sent Home.
  3. The admin's reloaded page joins a fresh, empty room on the same id. Nothing tells them the team was kicked.
- **Why:** "the admin departed" and "the admin is absent" are one state here, while every other member gets the absent/grace state. The rule is deliberate (GLOSSARY "Departure reason"; test `roomMembership.test.ts:223`), and `useRoomSession.ts:112-125` even plans for an "admin refresh … recreates the room". There is also an asymmetry: if the admin role is *transferred* to an absent member, that admin does get a 30 s grace period (`GLOSSARY.md:62-64`).
- **Suggested fix (a product decision):** classify by *reason first*. Only `UserLeft` from the admin ends the room. An admin who is `lost` gets the normal grace period, and expiry ends the room (that expiry path already exists and is tested). The what-if run `AdminGrace = TRUE` shows this alone makes `AdminDropKeepsRoom` hold (174,093 states). It does **not** fix H2 or H3.

### H2. Auto-reconnect rejected as "Username is already taken". *high*, confirmed

- **Evidence:** `roomMembership.ts:93` only treats an arrival as a reconnect if a *grace entry* exists. A grace entry only exists after the server has processed the old socket's close (`:154-162`). Otherwise `roomManager.ts:79` throws → `roomMembership.ts:111` closes with 4001 → `roomConnection.ts:128-130` turns that into `roomClosed` and goes Home. Dead-peer detection is `idleTimeout: 960` + `sendPings` (`backend/src/index.ts:80-81`).
- **Scenario** (repro F1; checker `ReconnectNotRejected`, 4 steps):
  1. A laptop switches Wi-Fi to Ethernet, or a phone moves from Wi-Fi to cellular. The browser fires `onclose`, but no FIN reaches the server (or its reverse proxy), so the server still holds the old socket.
  2. The client reconnects after 1 s → `4001 Username is already taken` → toast "Room Closed: Username is already taken" → Home.
  3. Manual rejoins under the same name fail the same way until the server times the old socket out, which can take minutes.
- **Why:** the server has no state for "same client, new socket". The only identity is the name, and while a socket is registered the name counts as taken.
- **Suggested fix:**
  - Give each tab a random client session id (in `sessionStorage`, sent in the URL).
  - On `arrive`, if the name is in the roster *and* the session id matches, treat it as a takeover: adopt the new socket, close the old one with a new `Superseded` close reason that `depart` ignores, and reply with a snapshot.
  - This also hardens the grace-period reconnect, which today accepts anyone who types the name.

### H3. A stale socket's late close acts on the member's new connection. *high*, confirmed

- **Evidence:**
  - `roomMembership.ts:130-163`: `depart(ws)` never checks that `ws` is the socket the registry holds for that name.
  - `:140`: `connectionManager.removeConnection(roomId, username)` removes by *name*.
  - `:55`: `classify` asks whether *the name* is admin.
  - `:157`: `markDisconnected` with no roster check.
  - `:76-81`: destroying a room clears grace timers but **not** the room's registry entries or topic subscriptions, so sockets of a destroyed room live on into a re-created one. The repro shows a member of the old room receiving `userJoined` for the new one (F2).
  - `roomBroadcaster.ts`: reveals (`toEachMember`) go through the registry; everything else goes through the topic.
- **Scenario A** (repro `audit/repro/staleSocket.repro.ts` A; checker `StaleCloseNeverDestroys`, 9 steps):
  1. The admin leaves while member *m*'s network drops (same office Wi-Fi, say).
  2. m's client reconnects: the room is gone, so m re-creates it and becomes admin. c joins.
  3. The server finally processes m's *old* socket close. `classify` sees "m is admin" → `adminLeft` → the new room is destroyed, and m and c are kicked by m's own dead socket.
- **Scenario B** (repro B; checker `LiveClientRegistered`, 9 steps):
  1. The admin reloads while m's network drops. The admin re-creates the room and m re-joins it as a member.
  2. The old socket's close runs `removeConnection("m")` and deletes m's *live* registration. The room sees `userDisconnected(m)` although m is connected.
  3. The admin reveals: **m never receives the `voteStatus`**.
  4. 30 s later the grace timer expires: `userLeft(m)`. m is still connected but out of the roster, so every action fails with "User not in room".
- **Why:** presence is one registry slot per name with no socket identity, and room destruction doesn't end its connections. Related invariants that also fail: `NoGhostConnection` (a registered socket whose name is not in the roster) and `GraceOnlyForMembers` (`markDisconnected` for someone not in the roster).
- **Rarity:** this needs a room to be destroyed while a member's close is still pending. H1 makes that much more likely, but the what-if run shows it stays reachable after an H1 fix, through a deliberate admin leave.
- **Suggested fix:**
  - `depart(ws)` returns early unless `connectionManager.getConnection(roomId, username) === ws`, as a socket-identity guard. `removeConnection` should take the socket too.
  - When a room is destroyed, close every remaining registered socket with a `RoomClosed` reason and drop the room's registry map.
  - Only `markDisconnected` members who are in the roster, and have `arrive`'s grace path also require `isUserInRoom`.

### M1. A vote clicked as a new round starts carries into the new round. *medium*, confirmed

- **Evidence:** `roomState.ts:106-111` (optimistic set), `:122-125` (`memberVoted` ignores the voter's own echo), `:129-149` (`resetRound` on `votesCleared` / `deckChanged`); `roomManager.ts:129-137` stores a vote with no notion of which round it was cast in.
- **Scenario** (repro `audit/repro/voteReplica.repro.ts`, "clears" and "changes deck"; checker `VoteBelongsToRound`, 4 steps): bob clicks "2" as the admin clicks *New round* (or confirms a deck change where "2" is still valid). The server applies the clear, then bob's vote.
  - Bob's UI resets and shows *no vote*. The admin's progress shows bob as *voted*.
  - On reveal, bob's previous-story "2" is counted for the new story.
  - If bob doesn't vote again (his UI says he hasn't, so he probably will), the estimate is quietly polluted.
- **Why:** votes are not tagged with a round, and the client discards the only message that would correct it.
- **Suggested fix:** add a round counter to the room. It goes up on `clearVotes`/`setDeck`, ships in snapshots and `votesCleared`/`deckChanged`, and `submitVote` carries it. The server ignores votes from a stale round. Checked: `VoteReplica_fixed.cfg` passes (148,418 states).

### M2. The voter's own vote diverges from the server (lock race, reveal race). *medium*, confirmed

- **Evidence:** `roomState.ts:107` checks the *local* lock only. When the server refuses with "Votes are locked" (`roomManager.ts:134`), the client only shows an error toast (`useRoomSession.ts:206-208`) and the optimistic vote is never rolled back. Separately, `adoptVoteSnapshot` (`roomState.ts:97-102` → `:84`) adopts a reveal/hide snapshot built *before* the server processed an in-flight vote.
- **Scenarios** (repro "locks" / "reveals"; checker `ReplicaConverges`, found by the checker before I'd spotted it):
  - Lock: bob votes as the admin locks. Bob sees his card selected; the room sees him unvoted until the next snapshot.
  - Reveal: bob votes as the admin reveals. Bob's card is *deselected* in his own UI while the room sees his revealed vote.
- **Why:** the client's own vote is optimistic with no ack or rollback path.
- **Suggested fix:** answer every `submitVote` with the voter's authoritative own vote (accepted or not) and have the client adopt it. Combined with M1's round tag, this is exactly the `Fixed = TRUE` model, which passes both invariants. A cheaper partial fix is to roll back to the last snapshot value when an `error` follows a vote.

### M3. A member removed during their grace period silently comes back. *medium*, confirmed

- **Evidence:** `roomMembership.ts:175-192`. `evict` cancels the grace entry, and there's no socket to send `youWereRemoved` on. The removed client is still in `reconnecting` (`roomConnection.ts:133-135`). When it reconnects, `arrive` takes the fresh-join path and the member is added back.
- **Scenario** (repro F4): bob drops; the admin removes "bob (lost connection)"; bob's client reconnects a second later. The admin sees `userJoined(bob)` and bob never learns he was removed.
- **Why:** the removal isn't remembered anywhere, since the grace entry was the only state and it was deleted.
- **Suggested fix:** keep a short-lived "removed" entry per (room, name), around the grace window long. A matching arrival is then refused with a `RemovedByAdmin` close, which the client already handles without reconnecting. With H2's session id this can be scoped to the removed tab.

### M4. A restart or destroyed room is re-created by whichever client reconnects first. *medium*, confirmed by code path

- **Evidence:** all state lives in process memory (`backend/src/index.ts:13-16`). `roomManager.ts:65-75` makes the first joiner admin. The client retries 5 times over about 31 s (`roomConnection.ts:68-69, 89-104`); `updateUrl` (`:168-170`) exists precisely because "a reconnect can recreate a destroyed room".
- **Scenario:** a deploy restarts the backend. Every client reconnects on its own backoff, and the first one to land becomes admin; it may be a spectator. Votes, lock and reveal state are lost, and the real admin comes back as a plain member. If the backend is down for more than about 31 s, every client gives up and goes Home.
- **Why:** the clients' replicas and URL hints disagree with the empty server, and nothing reconciles them.
- **Suggested fix:** at minimum, let the reconnecting client say "I was admin" (via the H2 session id) so a recreated room can restore that role, and tell clients the room was re-created so they don't silently lose a round. Persisting rooms is the full fix but is a much bigger change.

### L1. Votes and admin actions while reconnecting are dropped or throw. *low*, confirmed by code path

- **Evidence:**
  - `roomConnection.ts:143-145`: `send` calls `socket?.send` whatever the socket's state.
  - While the reconnect delay is pending, `socket` is the old CLOSED socket, so the send is discarded. While the new socket is CONNECTING, `WebSocket.send` throws `InvalidStateError`, which escapes `vote()`.
  - `RoomView.vue` disables none of the hand or admin controls during `reconnecting`.
- **Effect:** optimistic changes (own vote, admin clear) show locally and are undone by the next `joinRoomSuccess` snapshot; non-optimistic ones (reveal, lock) just do nothing.
- **Suggested fix:** have the connection report whether it is open, and gate the hand and admin controls on `connectionStatus === "connected"`.

### L2. A double submit of the join form opens two connections. *low*, suspected

- **Evidence:** `useRoomSession.ts:214-227` → `connect()` (`:87-95`) overwrites `connection` with no "already connected" guard. The join `<form>` lives in a PrimeVue `VDialog` bound to `isMissingUsername` (`RoomView.vue:323-333`), which stays in the DOM during its leave transition.
- **Likely effect:** a second Enter or click during that transition opens a second socket. It gets 4001 → `roomClosed` → Home. The first socket is no longer referenced, so `teardownRoomSession` never closes it, and the name stays taken in that room until the tab closes.
- **Not verified in a browser.** Fix regardless: make `connect()` a no-op when `connection` is set.

## 4. Proposed explicit machines

### Member presence (server, per room × member). Fixes H2, H3, M3 (and H1 if chosen)

Socket identity lives in the state, so a close only matters when its socket is the current one.

```mermaid
stateDiagram-v2
    [*] --> Present: arrive(ws) / join
    Present --> Present: arrive(ws2) with same session / takeover, close ws(Superseded)
    Present --> Grace: close(ws) where ws is current, reason lost
    Present --> [*]: close(ws) where ws is current, reason left
    Present --> Removed: evict
    Grace --> Present: arrive(ws2) / snapshot, userReconnected
    Grace --> [*]: grace expiry / userLeft
    Grace --> Removed: evict
    Removed --> [*]: removal memory expiry
    note right of Present
      close(ws) where ws is not current: ignored
      admin is a room attribute; admin + lost goes to Grace
      room destroyed: every member to end, sockets closed with RoomClosed
    end note
```

### Vote rounds. Fixes M1, M2

```mermaid
stateDiagram-v2
    [*] --> Open
    Open --> Open: submitVote(v, round=r) where r is current / store, ack own vote
    Open --> Open: submitVote(v, round older) / drop, ack own vote
    Open --> Locked: lockVotes
    Locked --> Locked: submitVote / refuse, ack own vote (client rolls back)
    Locked --> Open: unlockVotes
    Open --> Open: clearVotes or changeDeck / round += 1, votesCleared(round)
    Locked --> Open: clearVotes or changeDeck / round += 1, votesCleared(round)
```

### Client connection. Fixes L1, L2

```mermaid
stateDiagram-v2
    [*] --> Connecting: connect() (no-op unless Idle)
    Connecting --> Open: onopen
    Open --> Backoff: onclose unexpected
    Connecting --> Backoff: onclose unexpected
    Backoff --> Connecting: timer
    Backoff --> Failed: attempts exhausted
    Open --> Closed: disconnect() or RemovedByAdmin or 4001
    Backoff --> Closed: disconnect()
    note right of Open: senders only work in Open, controls gated on it
```

## 5. TLA+ results

Checker: **everystate 0.4.5** (`npx -y everystate`), `-deadlock -workers auto`. Java TLC wasn't available, so there's no second-checker run. Instead, every violation trace was matched against the code by hand and reproduced on the real server (`audit/repro/`). That gives an independent confirmation for each one, and none of the traces turned out to be spurious. Re-run everything with `audit/tla/run.sh`.

Distinct-state counts for violations are what had been explored when the checker stopped (breadth-first, so the trace is a shortest one).

### `audit/tla/VoteReplica.tla`

Bounds: `Votes = {"a","b"}`, `MaxRounds = 2`, `MaxChan = 2` (3 for the fixed model). Admin actions are server-side events; FIFO channels both ways.

| Config | Invariant | Outcome | Distinct | Depth |
|--------|-----------|---------|----------|-------|
| `VoteReplica.cfg` | `ReplicaConverges` | ❌ violated | 140 | 5 |
| `VoteReplica_round.cfg` | `VoteBelongsToRound` | ❌ violated | 41 | 4 |
| `VoteReplica_lock.cfg` (no clears) | `ReplicaConverges` | ❌ violated (reveal-snapshot race) | 88 | 5 |
| `VoteReplica_fixed.cfg` (`Fixed = TRUE`) | both + `TypeOK` | ✅ pass | 148,418 | 25 |

Translated traces:

- `VoteBelongsToRound`: Cast("a") → AdminClear → ServerRecvVote. The server's round is 1 and bob's vote was cast in round 0 (M1).
- `ReplicaConverges`: the same, then ClientRecv(cleared). Bob shows no vote and the server holds "a" (M1).
- Lock config: Cast("a") → AdminSnapshot → ServerRecvVote → ClientRecv(snapshot). Bob shows no vote and the server holds "a" (M2, reveal race).

### `audit/tla/Membership.tla`

Bounds: `Users = {"a","m"}`, `MaxSock = 5`. Models arrive/depart/evict/transfer, grace expiry, topic-broadcast `roomClosed`, client reconnect / give-up / leave, and half-open sockets (the client has seen the close; the server hasn't processed it yet).

| Invariant | Code as written | What-if `AdminGrace = TRUE` |
|-----------|-----------------|-----------------------------|
| `ReconnectNotRejected` | ❌ 10 states, depth 4 (H2) | ❌ 10, 4 |
| `AdminDropKeepsRoom` | ❌ 12, 4 (H1) | ✅ **pass**, 174,093, 21 |
| `StaleCloseNeverDestroys` | ❌ 2,594, 9 (H3-A) | ❌ 3,218, 9 (via deliberate admin leave) |
| `LiveClientRegistered` | ❌ 2,583, 9 (H3-B) | ❌ 1,208, 8 |
| `NoGhostConnection` | ❌ 346, 7 (H3) | ❌ 351, 7 |
| `GraceOnlyForMembers` | ❌ 347, 7 (H3) | ❌ 432, 7 |

The what-if column is the key result for planning the fix: making the admin's drop survivable (H1) is independent of the socket-identity fix (H3). Both are needed.

## 6. Not covered

- **`useRoomNotifications.ts` (multi-tab owner election)** is the most intricate machine left: Web Locks, BroadcastChannel, a localStorage "handled" marker, a promise chain, and an ownership hand-off loop. I read it but did not model or verify it, so I'm reporting nothing on it. It is the best next TLA+ target (2 tabs × owner lock × active lock × pending alerts).
- **Reactions** (`useReactions.ts`, `reactionRateLimiter.ts`), `useAppearance.ts`, `useRecentRooms.ts`, the HomeView room probe, `statsReporter.ts`, and `scripts/deploy.sh` were not audited.
- **Infrastructure:** H2's trigger depends on half-open TCP. How quickly a reverse proxy notices a dead downstream, and closes the upstream, was not measured. In the repros, "half-open" is simulated by holding a socket open on the test side.
- **Browser-only behaviour** (L2's dialog transition, the `InvalidStateError` in L1) was established from code and spec, not driven in a browser.
- **Tests** were read as evidence only and were not run; no application code was changed.

## 7. Re-validation on `feat/robust-presence-voting` (2026-11-30)

The fix for spec #69 (PR #78) was re-checked three ways. New models describe the branch's code as written (not the intended design); the pre-fix models above are left unchanged as the record of what was found.

### Model checking (everystate 0.4.5, `-deadlock -workers auto`)

**`audit/tla/MembershipBranch.tla`**, `Users = {"a","m"}`, `MaxSock = 5`, `MaxSess = 4`. It models:
- session ids: created on join, replayed by reconnect, forgotten on going Home;
- takeover, closing the old socket with `Superseded`;
- removal memory, with its expiry;
- the socket-identity guard in `depart`, checked before the close reason, which is checked before the role;
- the admin's grace period;
- `closeRoom` closing every registered socket with `Room closed`;
- the client never reconnecting after a server-initiated close.

| Config | Invariants | Outcome | Distinct | Depth |
|--------|-----------|---------|----------|-------|
| `MembershipBranch.cfg` | all six from §5, plus `RemovalSticks`, `RemovedAnnouncedOnce`, `NoSelfSupersede`, `AdminInRoster`, `TypeOK` | ✅ pass | 16,245,979 | 27 |

All of H1, H2, H3 and M3 are fixed within these bounds. `LiveClientRegistered` is stated more strongly than in §5: it also requires the room to exist. Its only exception is a client whose socket the server has already closed, because that client is on its way Home.

**`audit/tla/VoteReplicaBranch.tla`**, `Votes = {"1","2"}`, `MaxRounds = 2`, `MaxChan = 3`. It models:
- the stale-round drop;
- the lock refusal: `error`, then `ownVote`;
- `ownVote` carrying the room's round, adopted only for the replica's current round;
- the round moving only on server messages, and never backwards;
- deck changes;
- `voteStatus` carrying the round.

| Config | Outcome | Distinct | Depth |
|--------|---------|----------|-------|
| `VoteReplicaBranch.cfg` (the voter is not the admin) | ✅ pass: `ReplicaConverges`, `VoteBelongsToRound`, `RoundNeverAhead`, `RoundConverges` | 135,723 | 24 |
| `VoteReplicaBranch_adminVoter_N1.cfg` (the admin also votes; branch at `1d7f72a`) | ❌ `ReplicaConverges` (N1) | 3,425 | 7 |
| `VoteReplicaBranch_adminVoter.cfg` (the admin also votes; with the N1 fix, `ClearWaitsForEcho = TRUE`) | ✅ pass, all four | 324,490 | 26 |

### New finding N1. The admin's own Clear can leave their old card selected. *low*, confirmed, **fixed**

- **Trace:** Cast("1") → ClientClear → ServerRecv(vote) → ServerRecv(clear) → ClientRecv(`ownVote(1, r0)`) → ClientRecv(`votesCleared` by me, r1).
- **Scenario:** the admin, who also votes, clicks a card and then clicks New Round before the vote's `ownVote` reply arrives (one round trip). The server:
  1. records "1" in round 0 and replies `ownVote(1, 0)`;
  2. clears, moving to round 1, and broadcasts `votesCleared`.

  On the admin's screen:
  1. `clearRound()` has reset the hand locally, but the round is still 0;
  2. so `ownVoteConfirmed("1", 0)` matches the round and re-selects "1";
  3. `roundCleared("admin", 1)` then returns early for the admin's own clear, without resetting.

  The admin keeps seeing "1" selected in the new round, while the room records no vote for them.
- **Evidence:**
  - `frontend/src/modules/roomState.ts`: `clearRound` and `roundCleared`, which skips the reset when `by === me`;
  - `ownVoteConfirmed`, which compares against the unchanged round.
- **Reproduced** two ways:
  - against the real `createRoomState`: `audit/repro/adminClear.repro.test.ts` fails with `expected '5' to be undefined` (copy it into `frontend/src/modules/__tests__/` to run it with `bun test`);
  - end to end, on the real server: the N1 scenario in `audit/repro/voteReplica.repro.ts`.
- **Where it came from:** this is a regression from the code-review fix. Before that fix, Clear moved the round forward optimistically, so the stale `ownVote` was ignored.
- **A second trace with the same cause:** a Clear that the server refuses still resets the hand locally, and nothing restores it. This happens when the admin transfers the role and clicks New Round before the transfer echo arrives. It predates the spec.
- **Fix (on the branch, after `1d7f72a`):** the model-checked `ClearWaitsForEcho` variant.
  - `clearRound` is gone: Clear changes nothing locally, and the `votesCleared` echo resets the hand for everyone, the admin included.
  - `roundCleared` still returns `false` for `by === me`, so the new-round cue isn't played for your own clear.
  - A vote cast between the Clear and its echo carries the old round, so the server drops it either way.
  - Tests: two new `useRoomSession` tests, one for each trace, plus `roomState` tests. `adminClear.repro.test.ts` and the N1 scenario in `voteReplica.repro.ts` now pass.

### Real-server repros

- `audit/repro/branch.repro.ts` (`cd backend && bun ../audit/repro/branch.repro.ts`) re-runs F1, F4, A, B and the server side of the vote findings. It connects the way a branch client does, with a `session` id. **All 24 checks pass.**
- The original `membership.repro.ts` and `staleSocket.repro.ts` connect without a session id, so they behave like tabs opened before the deploy. On the branch:
  - **Fixed:** A (the new room survives) and F2 (an admin reload keeps the room).
  - **Still show the old outcome:** F1 and B (4001 on reconnect) and F4 (silent rejoin). The spec chose this deliberately, because a missing session never matches.
- `voteReplica.repro.ts` was updated to the branch's switch: it now passes the round with `votesCleared` and `deckChanged`, handles `ownVote`, and sends a session id. It uses the real server and the real `createRoomState`:
  - M1, clear: ✅ settled, nothing recorded.
  - M1, deck change: ✅ settled, nothing recorded.
  - M2, lock: ✅ bob's hand rolled back.
  - M2, reveal: ✅ bob keeps "2", which the room recorded.
  - N1: ❌ at `1d7f72a`, where the admin still saw "2" after their own New Round; ✅ with the fix.

### Not covered by this re-validation

- **Two tabs for one user** (a duplicated tab copies `sessionStorage`): the models use one tab per user.
- **Timing:** the models have no clock. Removal memory may expire at any point; in the code it lasts one grace length, and the client's back-off retries within 31 s.
- **Clients from before the deploy:** they keep the pre-fix behaviour by design.

## Artifacts

- `audit/tla/VoteReplica.tla`, `audit/tla/Membership.tla`, their `*.cfg` files, and `audit/tla/run.sh`
- `audit/repro/membership.repro.ts`: H1, H2, M3, and the evict-close check that was *not* a bug. Bun passes the server's own close code and reason to `close`, so eviction is classified correctly. Run with `cd backend && bun ../audit/repro/membership.repro.ts`.
- `audit/repro/staleSocket.repro.ts`: H3 A and B. Run with `cd backend && bun ../audit/repro/staleSocket.repro.ts` (about 35 s).
- `audit/repro/voteReplica.repro.ts`: M1 and M2, using the real `roomState` against the real server. Run with `bun --tsconfig-override=frontend/tsconfig.app.json audit/repro/voteReplica.repro.ts` from the repo root.
- `audit/tla/MembershipBranch.tla`, `audit/tla/VoteReplicaBranch.tla` and their `*.cfg` files: models of the branch's code (§7).
- `audit/repro/branch.repro.ts`: the session-aware server repros (§7). Run with `cd backend && bun ../audit/repro/branch.repro.ts` (about 35 s).
- `audit/repro/adminClear.repro.test.ts`: N1 against the real Room state.
