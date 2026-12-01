-------------------------- MODULE MembershipBranch --------------------------
(***************************************************************************)
(* Membership, presence and the grace period for one room, as implemented  *)
(* on feat/robust-presence-voting (spec #69). Same scope and invariants as *)
(* Membership.tla (the pre-fix code), plus the new rules.                  *)
(*                                                                         *)
(* Code modelled:                                                          *)
(*  - backend/src/roomMembership.ts  arrive (removal memory -> takeover -> *)
(*    grace reconnect -> fresh join / 4001), depart (socket identity       *)
(*    first, then reason before role), evict, removeAndAnnounce, closeRoom *)
(*  - backend/src/connectionManager.ts  socket-aware removal, closeRoom    *)
(*    drops the registry and closes every socket with "Room closed",       *)
(*    closeConnection unregisters before closing, sessionOf                *)
(*  - backend/src/disconnectManager.ts  grace entries carry the session;   *)
(*    removal memory (name, session) for one grace length                  *)
(*  - backend/src/roomManager.ts  joinRoom / leaveRoom / transferAdmin     *)
(*  - frontend roomConnection.ts onclose: Removed by admin, Room closed,   *)
(*    Superseded and 4001 never reconnect (the member goes Home);          *)
(*    anything else reconnects with the same URL (same session id)         *)
(*  - frontend useRoomSession: session id created on join, reused by       *)
(*    reconnect, forgotten on teardown (any route leave to Home)           *)
(*                                                                         *)
(* One tab per user. A socket is "dying" when one side has closed it and   *)
(* the server has not yet run its close callback; `why` is the close       *)
(* reason the callback will see. Server-initiated closes (superseded,      *)
(* removed, roomClosed, taken) are also seen by the client if it is still  *)
(* on that socket.                                                         *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS Users, MaxSock, MaxSess

NoOne == "-"
Socks == 1..MaxSock
Sess == 0..MaxSess            \* 0 = no session
SockStates == {"unused", "open", "dying", "closed"}
Whys == {"none", "lost", "left", "superseded", "removed", "roomClosed", "taken"}
ServerWhys == {"superseded", "removed", "roomClosed", "taken"}
CliStates == {"out", "live", "reconnecting", "home"}

VARIABLES
  exists, roster, admin, grace, graceSess, reg, removedSess,   \* server
  sockSt, sockWhy, sockOwner, sockSess, nextSock,               \* sockets
  cli, cliSock, cliSess, nextSess,                              \* clients
  rejectedOnReconnect, destroyCauses, mustRefuse, sneakBack,    \* history
  justRemoved, leftAfterRemoval

vars == <<exists, roster, admin, grace, graceSess, reg, removedSess,
          sockSt, sockWhy, sockOwner, sockSess, nextSock,
          cli, cliSock, cliSess, nextSess,
          rejectedOnReconnect, destroyCauses, mustRefuse, sneakBack,
          justRemoved, leftAfterRemoval>>

TypeOK ==
  /\ exists \in BOOLEAN /\ roster \subseteq Users /\ admin \in Users \cup {NoOne}
  /\ grace \subseteq Users /\ graceSess \in [Users -> Sess]
  /\ reg \in [Users -> 0..MaxSock] /\ removedSess \in [Users -> Sess]
  /\ sockSt \in [Socks -> SockStates] /\ sockWhy \in [Socks -> Whys]
  /\ sockOwner \in [Socks -> Users \cup {NoOne}] /\ sockSess \in [Socks -> Sess]
  /\ cli \in [Users -> CliStates] /\ cliSock \in [Users -> 0..MaxSock]
  /\ cliSess \in [Users -> Sess]

Init ==
  /\ exists = FALSE /\ roster = {} /\ admin = NoOne /\ grace = {}
  /\ graceSess = [u \in Users |-> 0] /\ reg = [u \in Users |-> 0]
  /\ removedSess = [u \in Users |-> 0]
  /\ sockSt = [s \in Socks |-> "unused"] /\ sockWhy = [s \in Socks |-> "none"]
  /\ sockOwner = [s \in Socks |-> NoOne] /\ sockSess = [s \in Socks |-> 0]
  /\ nextSock = 1
  /\ cli = [u \in Users |-> "out"] /\ cliSock = [u \in Users |-> 0]
  /\ cliSess = [u \in Users |-> 0] /\ nextSess = 1
  /\ rejectedOnReconnect = {} /\ destroyCauses = {} /\ mustRefuse = {}
  /\ sneakBack = FALSE /\ justRemoved = {} /\ leftAfterRemoval = FALSE

\* Server calls ws.close(1000, why): an open socket starts closing with that
\* reason; a socket already closing keeps the reason it is closing with.
Kill(st, wy, S, why) ==
  <<[x \in Socks |-> IF x \in S /\ st[x] = "open" THEN "dying" ELSE st[x]],
    [x \in Socks |-> IF x \in S /\ st[x] = "open" THEN why ELSE wy[x]]>>

(* removeAndAnnounce(u) on top of already-computed registry/socket/grace   *)
(* values. Admin leaving -> closeRoom: roomClosed, every registered socket *)
(* closed with "Room closed", registry dropped, grace + removal memory     *)
(* cleared. Otherwise roster out and userLeft.                             *)
RemoveAndAnnounce(u, regA, stA, wyA, graceA, graceSessA, cause) ==
  IF exists /\ admin = u
    THEN LET k == Kill(stA, wyA, {regA[x] : x \in {y \in Users : regA[y] # 0}}, "roomClosed") IN
         /\ exists' = FALSE /\ roster' = {} /\ admin' = NoOne
         /\ grace' = {} /\ graceSess' = [x \in Users |-> 0]
         /\ removedSess' = [x \in Users |-> 0]
         /\ reg' = [x \in Users |-> 0]
         /\ sockSt' = k[1] /\ sockWhy' = k[2]
         /\ destroyCauses' = destroyCauses \cup {cause}
         /\ mustRefuse' = {}
         /\ UNCHANGED leftAfterRemoval
    ELSE /\ roster' = roster \ {u}
         /\ grace' = graceA /\ graceSess' = graceSessA
         /\ reg' = regA /\ sockSt' = stA /\ sockWhy' = wyA
         /\ leftAfterRemoval' = (leftAfterRemoval \/ (exists /\ u \in justRemoved))
         /\ UNCHANGED <<exists, admin, removedSess, destroyCauses, mustRefuse>>

(* A client opens a socket: first join / rejoin from Home with a fresh     *)
(* session id, or auto-reconnect replaying its session id. Bun open ->     *)
(* arrive().                                                               *)
Connect(u) ==
  /\ cli[u] \in {"out", "home", "reconnecting"}
  /\ nextSock <= MaxSock
  /\ cli[u] # "reconnecting" => nextSess <= MaxSess
  /\ LET s == nextSock
         sess == IF cli[u] = "reconnecting" THEN cliSess[u] ELSE nextSess
         old == reg[u]
         isRemoved == removedSess[u] # 0 /\ removedSess[u] = sess
         isTakeover == ~isRemoved /\ old # 0 /\ sess # 0 /\ sockSess[old] = sess
         isGrace == ~isRemoved /\ ~isTakeover /\ u \in grace /\ exists /\ u \in roster
         isTaken == ~isRemoved /\ ~isTakeover /\ ~isGrace /\ exists /\ u \in roster
         isFresh == ~isRemoved /\ ~isTakeover /\ ~isGrace /\ ~isTaken
         admitted == isTakeover \/ isGrace \/ isFresh
     IN
     /\ nextSock' = nextSock + 1
     /\ nextSess' = IF cli[u] = "reconnecting" THEN nextSess ELSE nextSess + 1
     /\ sockOwner' = [sockOwner EXCEPT ![s] = u]
     /\ sockSess' = [sockSess EXCEPT ![s] = sess]
     /\ cli' = [cli EXCEPT ![u] = "live"]
     /\ cliSock' = [cliSock EXCEPT ![u] = s]
     /\ cliSess' = [cliSess EXCEPT ![u] = sess]
     /\ sneakBack' = (sneakBack \/ (admitted /\ cli[u] = "reconnecting" /\ <<u, sess>> \in mustRefuse))
     /\ rejectedOnReconnect' =
          IF isTaken /\ cli[u] = "reconnecting" THEN rejectedOnReconnect \cup {u}
                                                ELSE rejectedOnReconnect
     /\ justRemoved' = IF isFresh THEN justRemoved \ {u} ELSE justRemoved
     /\ CASE isRemoved ->
              \* youWereRemoved, close(1000, "Removed by admin"); not registered
              /\ sockSt' = [sockSt EXCEPT ![s] = "dying"]
              /\ sockWhy' = [sockWhy EXCEPT ![s] = "removed"]
              /\ UNCHANGED <<exists, roster, admin, grace, graceSess, reg>>
          [] isTakeover ->
              \* register the new socket first, then close the old Superseded
              LET st1 == [sockSt EXCEPT ![s] = "open"]
                  k == Kill(st1, sockWhy, {old}, "superseded")
              IN /\ reg' = [reg EXCEPT ![u] = s]
                 /\ sockSt' = k[1] /\ sockWhy' = k[2]
                 /\ UNCHANGED <<exists, roster, admin, grace, graceSess>>
          [] isGrace ->
              /\ grace' = grace \ {u} /\ graceSess' = [graceSess EXCEPT ![u] = 0]
              /\ reg' = [reg EXCEPT ![u] = s]
              /\ sockSt' = [sockSt EXCEPT ![s] = "open"]
              /\ UNCHANGED <<exists, roster, admin, sockWhy>>
          [] isTaken ->
              \* cancelDisconnect, then joinRoom throws -> close 4001
              /\ grace' = grace \ {u} /\ graceSess' = [graceSess EXCEPT ![u] = 0]
              /\ sockSt' = [sockSt EXCEPT ![s] = "dying"]
              /\ sockWhy' = [sockWhy EXCEPT ![s] = "taken"]
              /\ UNCHANGED <<exists, roster, admin, reg>>
          [] isFresh ->
              /\ grace' = grace \ {u} /\ graceSess' = [graceSess EXCEPT ![u] = 0]
              /\ exists' = TRUE
              /\ roster' = IF exists THEN roster \cup {u} ELSE {u}
              /\ admin' = IF exists THEN admin ELSE u
              /\ reg' = [reg EXCEPT ![u] = s]
              /\ sockSt' = [sockSt EXCEPT ![s] = "open"]
              /\ UNCHANGED sockWhy
  /\ UNCHANGED <<removedSess, destroyCauses, mustRefuse, leftAfterRemoval>>

(* Network change / sleep / reload: the client sees the close and starts   *)
(* reconnecting; the server has not processed it yet (maybe for minutes).  *)
NetDrop(u) ==
  /\ cli[u] = "live" /\ sockSt[cliSock[u]] = "open"
  /\ sockSt' = [sockSt EXCEPT ![cliSock[u]] = "dying"]
  /\ sockWhy' = [sockWhy EXCEPT ![cliSock[u]] = "lost"]
  /\ cli' = [cli EXCEPT ![u] = "reconnecting"]
  /\ UNCHANGED <<exists, roster, admin, grace, graceSess, reg, removedSess,
                 sockOwner, sockSess, nextSock, cliSock, cliSess, nextSess,
                 rejectedOnReconnect, destroyCauses, mustRefuse, sneakBack,
                 justRemoved, leftAfterRemoval>>

(* Leave button: close(1000, "User left room"); teardown forgets the id.   *)
Leave(u) ==
  /\ cli[u] = "live" /\ sockSt[cliSock[u]] = "open"
  /\ sockSt' = [sockSt EXCEPT ![cliSock[u]] = "dying"]
  /\ sockWhy' = [sockWhy EXCEPT ![cliSock[u]] = "left"]
  /\ cli' = [cli EXCEPT ![u] = "home"]
  /\ cliSess' = [cliSess EXCEPT ![u] = 0]
  /\ UNCHANGED <<exists, roster, admin, grace, graceSess, reg, removedSess,
                 sockOwner, sockSess, nextSock, cliSock, nextSess,
                 rejectedOnReconnect, destroyCauses, mustRefuse, sneakBack,
                 justRemoved, leftAfterRemoval>>

(* The client's socket was closed by the server (Superseded, Removed by    *)
(* admin, Room closed, 4001): no reconnect; the session goes Home and the  *)
(* teardown forgets the session id.                                        *)
SeeServerClose(u) ==
  /\ cli[u] = "live"
  /\ sockSt[cliSock[u]] \in {"dying", "closed"}
  /\ sockWhy[cliSock[u]] \in ServerWhys
  /\ cli' = [cli EXCEPT ![u] = "home"]
  /\ cliSess' = [cliSess EXCEPT ![u] = 0]
  /\ UNCHANGED <<exists, roster, admin, grace, graceSess, reg, removedSess,
                 sockSt, sockWhy, sockOwner, sockSess, nextSock, cliSock, nextSess,
                 rejectedOnReconnect, destroyCauses, mustRefuse, sneakBack,
                 justRemoved, leftAfterRemoval>>

(* Five failed attempts -> synthetic roomClosed -> Home -> teardown.       *)
GiveUp(u) ==
  /\ cli[u] = "reconnecting"
  /\ cli' = [cli EXCEPT ![u] = "home"]
  /\ cliSess' = [cliSess EXCEPT ![u] = 0]
  /\ UNCHANGED <<exists, roster, admin, grace, graceSess, reg, removedSess,
                 sockSt, sockWhy, sockOwner, sockSess, nextSock, cliSock, nextSess,
                 rejectedOnReconnect, destroyCauses, mustRefuse, sneakBack,
                 justRemoved, leftAfterRemoval>>

(* Bun close callback -> depart(ws, code, reason).                         *)
ServerClose(s) ==
  /\ sockSt[s] = "dying"
  /\ LET u == sockOwner[s]
         why == sockWhy[s]
         stA == [sockSt EXCEPT ![s] = "closed"]
         regA == [reg EXCEPT ![u] = 0]
     IN
     IF reg[u] # s \/ why = "taken"
       THEN \* socket identity first: not the member's current socket -> nothing
            /\ sockSt' = stA
            /\ UNCHANGED <<exists, roster, admin, grace, graceSess, reg, removedSess,
                           sockWhy, destroyCauses, mustRefuse, leftAfterRemoval>>
     ELSE IF why = "left"
       THEN RemoveAndAnnounce(u, regA, stA, sockWhy, grace, graceSess,
                              IF exists /\ admin = u THEN "leave" ELSE "none")
     ELSE IF why = "lost" /\ exists /\ u \in roster
       THEN \* userDisconnected + grace period (admin included)
            /\ sockSt' = stA /\ reg' = regA
            /\ grace' = grace \cup {u}
            /\ graceSess' = [graceSess EXCEPT ![u] = sockSess[s]]
            /\ UNCHANGED <<exists, roster, admin, removedSess, sockWhy,
                           destroyCauses, mustRefuse, leftAfterRemoval>>
     ELSE \* superseded / evicted / lost by a non-member: unregister only
            /\ sockSt' = stA /\ reg' = regA
            /\ UNCHANGED <<exists, roster, admin, grace, graceSess, removedSess,
                           sockWhy, destroyCauses, mustRefuse, leftAfterRemoval>>
  /\ UNCHANGED <<sockOwner, sockSess, nextSock, cli, cliSock, cliSess, nextSess,
                 rejectedOnReconnect, sneakBack, justRemoved>>

GraceExpire(u) ==
  /\ u \in grace
  /\ RemoveAndAnnounce(u, reg, sockSt, sockWhy, grace \ {u},
                       [graceSess EXCEPT ![u] = 0], "expiry")
  /\ UNCHANGED <<sockOwner, sockSess, nextSock, cli, cliSock, cliSess, nextSess,
                 rejectedOnReconnect, sneakBack, justRemoved>>

AdminConnected == admin # NoOne /\ cli[admin] = "live" /\ reg[admin] = cliSock[admin]
                  /\ reg[admin] # 0

(* evict(): roster out, session remembered (from the live socket, else     *)
(* from the grace entry), grace cancelled, live socket unregistered and    *)
(* closed "Removed by admin", participantRemoved.                          *)
Evict(t) ==
  /\ exists /\ AdminConnected
  /\ t \in roster /\ t # admin
  /\ LET session == IF reg[t] # 0 THEN sockSess[reg[t]] ELSE graceSess[t]
         k == Kill(sockSt, sockWhy, IF reg[t] # 0 THEN {reg[t]} ELSE {}, "removed")
     IN
     /\ roster' = roster \ {t}
     /\ grace' = grace \ {t} /\ graceSess' = [graceSess EXCEPT ![t] = 0]
     /\ removedSess' = [removedSess EXCEPT ![t] = session]
     /\ reg' = [reg EXCEPT ![t] = 0]
     /\ sockSt' = k[1] /\ sockWhy' = k[2]
     /\ justRemoved' = justRemoved \cup {t}
     \* The removed tab, wherever it is, must not get back in on its own.
     /\ mustRefuse' = IF cli[t] \in {"live", "reconnecting"} /\ cliSess[t] # 0
                        THEN mustRefuse \cup {<<t, cliSess[t]>>} ELSE mustRefuse
  /\ UNCHANGED <<exists, admin, sockOwner, sockSess, nextSock, cli, cliSock, cliSess,
                 nextSess, rejectedOnReconnect, destroyCauses, sneakBack, leftAfterRemoval>>

(* Removal memory forgets itself after one grace length.                   *)
RemovalExpire(u) ==
  /\ removedSess[u] # 0
  /\ removedSess' = [removedSess EXCEPT ![u] = 0]
  /\ mustRefuse' = {p \in mustRefuse : p[1] # u}
  /\ UNCHANGED <<exists, roster, admin, grace, graceSess, reg,
                 sockSt, sockWhy, sockOwner, sockSess, nextSock,
                 cli, cliSock, cliSess, nextSess,
                 rejectedOnReconnect, destroyCauses, sneakBack,
                 justRemoved, leftAfterRemoval>>

TransferAdmin(t) ==
  /\ exists /\ AdminConnected
  /\ t \in roster /\ t # admin
  /\ admin' = t
  /\ UNCHANGED <<exists, roster, grace, graceSess, reg, removedSess,
                 sockSt, sockWhy, sockOwner, sockSess, nextSock,
                 cli, cliSock, cliSess, nextSess,
                 rejectedOnReconnect, destroyCauses, mustRefuse, sneakBack,
                 justRemoved, leftAfterRemoval>>

Next ==
  \/ \E u \in Users :
       \/ Connect(u) \/ NetDrop(u) \/ Leave(u) \/ SeeServerClose(u) \/ GiveUp(u)
       \/ GraceExpire(u) \/ Evict(u) \/ RemovalExpire(u) \/ TransferAdmin(u)
  \/ \E s \in Socks : ServerClose(s)

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
(* Invariants. The first six are Membership.tla's, restated for this code. *)

\* A client's auto-reconnect is never refused because of its own old socket.
ReconnectNotRejected == rejectedOnReconnect = {}

\* Only a deliberate admin leave or a grace expiry ends a room: never an
\* admin's dropped connection, never a stale socket.
AdminDropKeepsRoom == destroyCauses \subseteq {"leave", "expiry"}
StaleCloseNeverDestroys == destroyCauses \subseteq {"leave", "expiry"}

\* A client that believes it is in the room is registered there (it gets
\* reveals) unless the server has already closed its socket, which sends
\* it Home.
LiveClientRegistered ==
  \A u \in Users :
    (cli[u] = "live" /\ sockWhy[cliSock[u]] \notin ServerWhys)
      => (exists /\ reg[u] = cliSock[u])

\* Every registered connection belongs to a roster member of a live room.
NoGhostConnection == \A u \in Users : reg[u] # 0 => (exists /\ u \in roster)

\* Only absent roster members are inside a grace period.
GraceOnlyForMembers == \A u \in grace : exists /\ u \in roster /\ reg[u] = 0

(* New with spec #69. *)

\* A tab the admin removed never gets back in by its own auto-reconnect
\* while the removal memory lasts.
RemovalSticks == ~sneakBack

\* A removed member is announced once (participantRemoved), never again as
\* userLeft before they rejoin.
RemovedAnnouncedOnce == ~leftAfterRemoval

\* With one tab per user, a takeover only ever closes a socket its own tab
\* has already abandoned.
NoSelfSupersede == \A u \in Users : cli[u] = "live" => sockWhy[cliSock[u]] # "superseded"

\* The admin role is never held by someone outside the roster.
AdminInRoster == exists => admin \in roster
=============================================================================
