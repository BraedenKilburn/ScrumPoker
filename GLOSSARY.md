# ScrumPoker — Domain Context

Glossary of domain terms. Grown lazily: a term is added when a piece of
work actually resolves it (see `docs/agents/domain.md`), not speculatively.

## 3D table

The frontend under `/3d`: a lobby and a room drawn around one poker table.
It is a second way to look at the same rooms, not a second kind of room —
members at the 3D table and in the classic view share rosters, rounds and
reactions. It has one [Appearance](#appearance), dark, and holds it while
on screen without touching the [Theme preference](#theme-preference).

## Reaction

A live emoji from one member to the room, never part of a
[Snapshot](#snapshot). It may name a **target**: the member it is thrown
at. The server keeps a target only while that name is on the roster;
otherwise the reaction still goes out, aimed at nobody.

## Room alert

A personal cue that a new round has started or votes have been revealed.
Members choose sound cues and desktop notifications independently.

## Desktop notification

A room alert shown outside ScrumPoker to a desktop or laptop user whose
room remains open, when its tab is hidden or its window lacks focus.

## Room id

The name a room is reached by. Case- and whitespace-insensitive:
`Sprint42`, `sprint42` and ` sprint42 ` are one room. Every entry point
normalizes through `normalizeRoomId` in `shared/types.ts` — the HTTP
existence probe, the socket upgrade, the frontend's route handling and
the seed script.

The rule has to be shared because the probe and the socket must agree: a
room existing under one spelling while the probe reports it missing under
another sends two people who think they are in the same room into two
different ones, silently.

## Membership

A name on a room's roster (`room.users`). Membership is what other
members see: `userJoined`, `userLeft`, `participantRemoved` and
`roomClosed` all announce a membership change, and a
[Snapshot](#snapshot) lists exactly the current members.

Membership transitions live in one place, `backend/src/roomMembership.ts`
— `arrive`, `depart` and `evict`. That module is the only thing that
sequences the room roster, the connection registry and the disconnect
registry together; nothing else may mutate more than one of them.

A room ends when it loses its admin, and only then: the admin leaving
deliberately, or the admin's [Grace period](#grace-period) expiring. A
dropped admin is merely absent, like any other member. Any other member
can leave without ending the session, and the admin is necessarily the last
one standing because `transferAdmin` moves the role rather than vacating
it. `leaveRoom` reports this as `destroyed` — the room is gone and the
remaining members must be told.

When a room ends, for any reason, the server broadcasts `roomClosed`,
then closes every socket still registered for the room with the close
reason `Room closed`, drops the room's entry in the connection registry,
and clears its Grace entries and its removal memory. Nothing from an ended room — a late close,
a stray broadcast — lingers into a room later re-created under the same
id. A client never reconnects after a `Room closed` close.

**Removal memory.** `evict` remembers the removed member's name and
session id for one Grace-period length, whether they were connected or
absent. An arrival with that name *and* that session — the removed tab's
own automatic reconnect — is sent `youWereRemoved`, closed with
`Removed by admin`, and never registered. A different (or missing)
session under the name is a fresh join: a deliberate rejoin from Home, or
a different person. The room hears about a removal once
(`participantRemoved`), never a later `userLeft`.

## Presence

Whether a member holds a live socket right now — specifically, the
member's **current** socket: the one registered for them in the
connection registry. Presence is *not*
membership: the two disagree for the length of a
[Grace period](#grace-period), and that gap is the whole reason both
facts are tracked. `ConnectionManager` owns presence; `RoomManager` owns
membership.

A member who is absent still counts as a member — they hold their seat,
their vote, and their name against a would-be duplicate.

Only the current socket can change a member's presence or membership.
The registry is keyed by name but removal is socket-aware: removing a
name's connection succeeds only for the socket that is registered. A
close from any other socket — one the member has since replaced, or one
left over from a room that ended — is ignored by `depart`: no registry
change, no announcement, no Grace entry. A Grace entry is only ever
created, or honoured on arrival, for a member on the roster.

Each tab carries a **session id** on its connect URL (`session`): random,
kept in `sessionStorage` per Room id so it survives a reload, and dropped
on a deliberate leave. The member's session is the one on their current
socket. It is not authentication — it only tells "this tab again" from
"someone else with this name". An arrival under a name with a live socket
**and** a matching session is a **takeover**: the new socket becomes
current and gets a Snapshot, the old one is closed with reason
`Superseded`, and the room hears nothing because Presence never lapsed.
The superseded tab does not reconnect: it stops acting as connected,
says the room was opened in another tab, and goes Home. A
different or missing session is refused with `4001`. A Grace-period
reconnect accepts any session, which becomes the member's.

## Grace period

The 30 seconds after an unexpected socket close during which a member
keeps their membership without presence. The admin gets one too: a
reload or a network blip holds their seat **and** the admin role, so
nobody is promoted while they are briefly away. Announced with
`userDisconnected` on entry and, if it expires, `userLeft` — or
`roomClosed` when the member who expired is the admin, whether they
dropped as admin or were made admin while absent (`transferAdmin`
accepts an absent member). Reconnecting inside the window restores
presence and replays a [Snapshot](#snapshot) — for the admin, still
admin, with the round's votes, lock and reveal state intact; nothing
about the member's membership changed, so the room hears
`userReconnected` rather than a rejoin.

Held by `DisconnectManager`, whose timers run through an injectable
scheduler so expiry is testable by advancing a clock rather than
sleeping.

## Departure reason

Why a socket closed, and therefore what the room is told. Decoded from
the close frame, and only for the member's current socket — a close
from any other socket is stale and changes nothing (see
[Presence](#presence)). The first matching row applies:

| Reason          | Trigger                    | Effect                                                         |
| --------------- | -------------------------- | -------------------------------------------------------------- |
| (stale)         | not the current socket     | silent — nothing changes                                       |
| `usernameTaken` | close code `4001`          | silent — nothing was registered                                |
| `superseded`    | reason `Superseded`        | silent — the takeover already ran                              |
| `evicted`       | reason `Removed by admin`  | silent — `evict` already announced                             |
| `left`          | reason `User left room`    | admin: `roomClosed`, room destroyed; others: `userLeft`, no grace period |
| `lost`          | anything else              | `userDisconnected` → grace period, **admin included**         |

The order matters and is asserted: socket identity first, then the
reason, and only then the role — the role only decides what a `left`
(or a Grace expiry) means, never which reason applies, so an admin's
reload is `lost`, not a room closing. A superseded socket's late close
is normally stopped by the identity check already; `superseded` only
makes that intent explicit. The reason strings and the close
codes are the wire contract (`CloseReason`, `CloseCode` in
`shared/types.ts`) — both the frontend and the backend import them
rather than repeating literals, because a typo would silently
reclassify a departure.

## Inbound contract

What a client is allowed to send. Every message crosses one seam,
`parseClientMessage` (`backend/src/clientMessageParser.ts`), which either
yields a `ClientMessage` or a reason it was refused — nothing downstream
re-checks shape.

The split is what the door can answer alone:

| Checked at the door                 | Checked in the domain                    |
| ----------------------------------- | ---------------------------------------- |
| valid JSON, object, known `type`    | is this card in **this room's** deck      |
| field present and the right type    | is this member the admin                  |
| value in a closed set (deck, emoji) | are votes locked; is the target a member  |

Closed-set membership belongs to the door because it needs no room
state, which is why `ChangeDeckMessage.data.deck` is a `DeckId` and not a
string: by the time anything sees the message, it has been proven. A
vote stays a plain string — only the room knows its deck.

Messages are **rebuilt**, not passed through, so unknown fields are
dropped rather than refused; a newer client stays compatible with an
older backend. Refusals name the offending field, because the contract is
public — it ships in the frontend bundle — so there is nothing to
withhold and a misbehaving client should be diagnosable.

Validation is hand-written guards, not a schema library: ten message
types, most with one or two flat fields, against a backend that otherwise ships
**zero runtime dependencies**. Worth reconsidering if the message set
outgrows what is comfortable to hand-check, or if a message ever needs
nested or conditional structure.

## Snapshot

The authoritative view of a room a client receives on join or reconnect
(`joinRoomSuccess`) and after a visibility change (`voteStatus`). A
snapshot is always built **for one recipient**.

While a round is hidden, a snapshot **masks** every *other* member's cast
vote to `"?"` — it reveals *whether* they have voted, never *what*. An
uncast vote reads as `null`. The recipient's **own** vote is never masked
from them: they cast it, so echoing it back reveals nothing they don't
already know, and it lets the client treat the snapshot as complete
rather than reconciling against local state. Reactions are live-only and
never appear in a snapshot.

Every snapshot carries the room's **round**: a number that starts at 0
and goes up by one each time the votes are reset — on a clear, and on a
deck change that actually changes the deck (a same-deck confirm leaves it
alone). The reset messages, `votesCleared` and `deckChanged`, carry the
new round too. A `submitVote` names the round it was cast in, and the
server drops one from an earlier round: not recorded, not broadcast. A
vote without a round counts in the current round, so tabs opened before
rounds existed keep voting.

Builders live in `backend/src/roomSnapshots.ts`. The masking rule is a
single private `maskVote` in the RoomManager, and there is **no accessor
for raw votes** — masking cannot be bypassed by a future caller.

## Room state

The client's replica of a room, replaced wholesale by each
[Snapshot](#snapshot). It is optimistic in exactly one place: the
member's own vote. Its echo is acknowledged, not replayed — the vote
echo is masked while the round is hidden. An admin's own clear is not
applied locally: its `votesCleared` echo resets every hand, the admin's
included, so a refused clear changes nothing.

Room state tracks the current **round** (see [Snapshot](#snapshot)) and
sends it with every own vote cast or withdrawn. A Snapshot sets it as
given — a room re-created under the same id starts over at 0. A
`voteStatus`, `votesCleared` or `deckChanged` only ever moves it forward.
Only server messages move it, so a refused clear cannot strand the
replica a round ahead of the room. An `ownVote` reply to a vote the
admin cast just before their clear arrives before the clear's echo on
the same socket, so the echo's reset has the last word. A vote cast
between the clear and its echo carries the old round and is dropped as
stale; its `ownVote` reply in the new round settles the hand.

The own vote is **confirmed** by the server: every `submitVote` is
answered with `ownVote { vote, round }`, the vote the room recorded for
the voter. Room state adopts it (`ownVoteConfirmed`) when its round is
the replica's current round, and ignores it otherwise — a reply from an
earlier round describes a hand a reset has since cleared. So once
messages settle, the voter's own vote is the room's record: a vote
refused because voting locked is rolled back, and one a reveal built
before the vote landed had deselected is restored.

_Avoid_: store (the container, not the concept).

## Broadcast audience

Every server→client message is addressed to exactly one of four
audiences, named by the `RoomBroadcaster` seam
(`backend/src/roomBroadcaster.ts`):

| Audience              | Method         | Meaning                                        |
| --------------------- | -------------- | ---------------------------------------------- |
| **room**              | `toRoom`       | every member, including the actor              |
| **room except actor** | `toRoomExcept` | everyone but the member whose action caused it |
| **member**            | `toUser`       | one named member, via the connection registry  |
| **each member**       | `toEachMember` | a separately-built payload per member          |
| **sender**            | `reply`        | the actor's own socket only (errors, notices)  |

**Each member** exists because a [Snapshot](#snapshot) differs by
recipient — it carries that member's own vote unmasked — so it cannot be
a single shared broadcast. `voteStatus` always uses it, on both reveal
and hide, so the audience isn't re-decided case by case.

**Actor**: the member whose client message triggered the broadcast.

Room actions handled from authenticated client messages use the **room**
audience, so every member follows one receive path. The frontend
explicitly gates echoes of its own actions:
`userVoted` already names its actor, and `votesCleared` carries
`clearedBy`. A client keeps its own unmasked optimistic vote instead of
adopting the hidden room payload. Every `votesCleared` resets the round,
but only a clear by another admin plays the new-round cue.

`ownVote` uses the **sender** audience: it answers every `submitVote`
— accepted, refused because voting is locked (alongside the `error`
reply), or dropped as a stale round — and is the authority on the
voter's own vote (see [Room state](#room-state)). It is not sent to
spectators, who have no vote, nor to a socket no longer in the room
(removed, or superseded by the same tab's reconnect), which has no
recorded vote to confirm.

`toRoomExcept` remains for membership arrivals (`userJoined` and
`userReconnected`): the arriving member gets an authoritative
[Snapshot](#snapshot) reply instead of consuming its own presence
announcement.

## Device preference

A setting that lives in the browser it was made in — never sent to the
server, never tied to a room or a name. Username, sound cues, recent
rooms and the [Theme preference](#theme-preference) are all device
preferences: two people in the same room can hold different ones, and
one person on two devices does not carry them across.

_Avoid_: user setting, account setting — nothing here has an account.

## Theme preference

What the user chose about light or dark: **System**, **Light** or
**Dark**. A [Device preference](#device-preference). System is the
default and means "follow the operating system"; Light and Dark are an
override of it. The choice is one of three values, never a boolean — a
toggle that only flips between Light and Dark would make System
unreachable once touched.

_Avoid_: theme (bare — PrimeVue calls its presets "themes" too), dark
mode (a value, not the preference).

## Appearance

The light-or-dark the app is actually showing. Derived from the
[Theme preference](#theme-preference) and, when that is System, from
the operating system's current setting — so with System selected the
appearance can change while the tab is open, without the preference
changing. Appearance is the thing styles respond to; preference is the
thing the user edits.

_Avoid_: theme, mode, scheme.
