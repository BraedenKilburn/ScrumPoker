----------------------------- MODULE Membership -----------------------------
(***************************************************************************)
(* Membership, presence and the grace period for one room, plus each       *)
(* member's client reconnect loop.                                         *)
(*                                                                         *)
(* Code modelled:                                                          *)
(*  - backend/src/roomMembership.ts  arrive / depart / evict / classify /  *)
(*    removeAndAnnounce                                                    *)
(*  - backend/src/roomManager.ts     joinRoom (creates the room, first     *)
(*    joiner is admin; duplicate name throws), leaveRoom (destroys the     *)
(*    room iff the leaver is admin), transferAdmin, removeParticipant      *)
(*  - backend/src/connectionManager.ts  registry keyed by NAME, not socket *)
(*  - backend/src/disconnectManager.ts  grace entries                      *)
(*  - frontend/src/modules/roomConnection.ts  onclose -> reconnect, 4001   *)
(*    -> "roomClosed" (go home), RemovedByAdmin -> no reconnect            *)
(*  - frontend useRoomSession roomClosed -> Home -> teardown -> close with *)
(*    "User left room"                                                     *)
(*                                                                         *)
(* Sockets have identities so a late close of an OLD socket can be told    *)
(* apart from the member's current one. A socket is "dying" when the       *)
(* client has seen it close but the server has not processed the close    *)
(* yet (half-open after a network change, or simply in flight); the       *)
(* interleaving of ServerClose with the client's reconnect is the point.   *)
(* Room broadcasts are Bun topic publishes, so `roomClosed` reaches every  *)
(* open socket, registered or not.                                         *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS Users, MaxSock,
  AdminGrace   \* FALSE = code as written; TRUE = what-if: a dropped admin gets
               \* the grace period like everyone else (only a deliberate leave
               \* or an expiry ends the room)

NoOne == "-"
Socks == 1..MaxSock
SockStates == {"unused", "open", "dyingLost", "dyingLeft", "closed"}
CliStates == {"out", "live", "reconnecting", "home"}

VARIABLES
  exists, roster, admin, grace, reg,   \* server
  sockSt, sockOwner, nextSock,         \* sockets
  closedMsg,                           \* sockets with an undelivered roomClosed
  cli, cliSock,                        \* clients
  rejectedOnReconnect, destroyCauses   \* history, for invariants

vars == <<exists, roster, admin, grace, reg, sockSt, sockOwner, nextSock,
          closedMsg, cli, cliSock, rejectedOnReconnect, destroyCauses>>

TypeOK ==
  /\ exists \in BOOLEAN /\ roster \subseteq Users /\ admin \in Users \cup {NoOne}
  /\ grace \subseteq Users /\ reg \in [Users -> 0..MaxSock]
  /\ sockSt \in [Socks -> SockStates] /\ sockOwner \in [Socks -> Users \cup {NoOne}]
  /\ closedMsg \subseteq Socks
  /\ cli \in [Users -> CliStates] /\ cliSock \in [Users -> 0..MaxSock]

Init ==
  /\ exists = FALSE /\ roster = {} /\ admin = NoOne /\ grace = {}
  /\ reg = [u \in Users |-> 0]
  /\ sockSt = [s \in Socks |-> "unused"] /\ sockOwner = [s \in Socks |-> NoOne]
  /\ nextSock = 1 /\ closedMsg = {}
  /\ cli = [u \in Users |-> "out"] /\ cliSock = [u \in Users |-> 0]
  /\ rejectedOnReconnect = {} /\ destroyCauses = {}

OpenSocks == {s \in Socks : sockSt[s] = "open"}

(* removeAndAnnounce(u): leaveRoom, and if that destroyed the room,        *)
(* clearRoom + roomClosed to every open socket on the topic. Assigns       *)
(* exists, roster, admin, grace, closedMsg, destroyCauses. `graceAfter` is *)
(* the grace set the caller would otherwise leave behind.                  *)
RemoveAndAnnounce(u, graceAfter, cause, sockStAfter) ==
  IF ~exists
    THEN /\ grace' = graceAfter
         /\ UNCHANGED <<exists, roster, admin, closedMsg, destroyCauses>>
  ELSE IF admin = u
    THEN /\ exists' = FALSE /\ roster' = {} /\ admin' = NoOne
         /\ grace' = {}
         /\ closedMsg' = closedMsg \cup {s \in Socks : sockStAfter[s] = "open"}
         /\ destroyCauses' = destroyCauses \cup {cause}
  ELSE   /\ roster' = roster \ {u} /\ grace' = graceAfter
         /\ UNCHANGED <<exists, admin, closedMsg, destroyCauses>>

(* A client opens a socket: first join / manual rejoin from Home ("out",   *)
(* "home") or auto-reconnect ("reconnecting"). Bun's open -> arrive().     *)
Connect(u) ==
  /\ cli[u] \in {"out", "home", "reconnecting"}
  /\ nextSock <= MaxSock
  /\ LET s == nextSock IN
     /\ nextSock' = nextSock + 1
     /\ sockOwner' = [sockOwner EXCEPT ![s] = u]
     /\ cliSock' = [cliSock EXCEPT ![u] = s]
     /\ IF u \in grace /\ exists
          THEN \* reconnect inside the grace period (no roster check)
               /\ grace' = grace \ {u}
               /\ reg' = [reg EXCEPT ![u] = s]
               /\ sockSt' = [sockSt EXCEPT ![s] = "open"]
               /\ cli' = [cli EXCEPT ![u] = "live"]
               /\ UNCHANGED <<exists, roster, admin, rejectedOnReconnect>>
        ELSE IF exists /\ u \in roster
          THEN \* joinRoom throws "Username is already taken" -> 4001
               /\ grace' = grace \ {u}
               /\ sockSt' = [sockSt EXCEPT ![s] = "closed"]
               /\ cli' = [cli EXCEPT ![u] = "home"]
               /\ rejectedOnReconnect' =
                    IF cli[u] = "reconnecting" THEN rejectedOnReconnect \cup {u}
                                               ELSE rejectedOnReconnect
               /\ UNCHANGED <<exists, roster, admin, reg>>
        ELSE \* fresh join; creates the room if it is gone
               /\ grace' = grace \ {u}
               /\ exists' = TRUE
               /\ roster' = IF exists THEN roster \cup {u} ELSE {u}
               /\ admin' = IF exists THEN admin ELSE u
               /\ reg' = [reg EXCEPT ![u] = s]
               /\ sockSt' = [sockSt EXCEPT ![s] = "open"]
               /\ cli' = [cli EXCEPT ![u] = "live"]
               /\ UNCHANGED rejectedOnReconnect
  /\ UNCHANGED <<closedMsg, destroyCauses>>

(* Network change / sleep / page reload: the client sees the close and     *)
(* starts reconnecting; the server has not processed it yet.               *)
NetDrop(u) ==
  /\ cli[u] = "live" /\ sockSt[cliSock[u]] = "open"
  /\ sockSt' = [sockSt EXCEPT ![cliSock[u]] = "dyingLost"]
  /\ cli' = [cli EXCEPT ![u] = "reconnecting"]
  /\ closedMsg' = closedMsg \ {cliSock[u]}
  /\ UNCHANGED <<exists, roster, admin, grace, reg, sockOwner, nextSock, cliSock,
                 rejectedOnReconnect, destroyCauses>>

(* Leave button, or Home after a roomClosed: close(1000, "User left room"). *)
Leave(u) ==
  /\ cli[u] = "live" /\ sockSt[cliSock[u]] = "open"
  /\ sockSt' = [sockSt EXCEPT ![cliSock[u]] = "dyingLeft"]
  /\ cli' = [cli EXCEPT ![u] = "home"]
  /\ closedMsg' = closedMsg \ {cliSock[u]}
  /\ UNCHANGED <<exists, roster, admin, grace, reg, sockOwner, nextSock, cliSock,
                 rejectedOnReconnect, destroyCauses>>

RecvRoomClosed(u) ==
  /\ cli[u] = "live" /\ cliSock[u] \in closedMsg
  /\ Leave(u)

(* Five failed attempts -> synthetic roomClosed -> Home. *)
GiveUp(u) ==
  /\ cli[u] = "reconnecting"
  /\ cli' = [cli EXCEPT ![u] = "home"]
  /\ UNCHANGED <<exists, roster, admin, grace, reg, sockSt, sockOwner, nextSock,
                 closedMsg, cliSock, rejectedOnReconnect, destroyCauses>>

(* Bun close callback -> depart(ws). classify() looks at the NAME's admin  *)
(* status; removeConnection() removes whatever socket the NAME holds.      *)
ServerClose(s) ==
  /\ sockSt[s] \in {"dyingLost", "dyingLeft"}
  /\ LET u == sockOwner[s]
         reason == IF sockSt[s] = "dyingLeft" THEN "left" ELSE "lost"
         isAdmin == exists /\ admin = u
         stale == reg[u] # s
         cause == IF stale THEN "staleSocket" ELSE IF reason = "left" THEN "leave" ELSE "drop"
         sockStAfter == [sockSt EXCEPT ![s] = "closed"]
     IN
     /\ sockSt' = sockStAfter
     /\ reg' = [reg EXCEPT ![u] = 0]
     /\ closedMsg' = closedMsg \ {s}
     /\ IF (isAdmin /\ (reason = "left" \/ ~AdminGrace)) \/ reason = "left"
          THEN RemoveAndAnnounce(u, grace, cause, sockStAfter)
          ELSE \* lost: userDisconnected + markDisconnected (no roster check)
               /\ grace' = grace \cup {u}
               /\ UNCHANGED <<exists, roster, admin, closedMsg, destroyCauses>>
  /\ UNCHANGED <<sockOwner, nextSock, cli, cliSock, rejectedOnReconnect>>

GraceExpire(u) ==
  /\ u \in grace
  /\ RemoveAndAnnounce(u, grace \ {u}, "expiry", sockSt)
  /\ UNCHANGED <<reg, sockSt, sockOwner, nextSock, cli, cliSock, rejectedOnReconnect>>

(* evict(): roster out, grace cancelled, and if registered: youWereRemoved *)
(* + close(1000, RemovedByAdmin), whose depart classifies "evicted".       *)
Evict(t) ==
  /\ exists /\ admin # NoOne /\ cli[admin] = "live"
  /\ t \in roster /\ t # admin
  /\ roster' = roster \ {t}
  /\ grace' = grace \ {t}
  /\ IF reg[t] # 0
       THEN /\ sockSt' = [sockSt EXCEPT ![reg[t]] = "closed"]
            /\ reg' = [reg EXCEPT ![t] = 0]
            /\ cli' = IF cliSock[t] = reg[t] /\ cli[t] = "live"
                        THEN [cli EXCEPT ![t] = "home"] ELSE cli
            /\ closedMsg' = closedMsg \ {reg[t]}
       ELSE UNCHANGED <<sockSt, reg, cli, closedMsg>>
  /\ UNCHANGED <<exists, admin, sockOwner, nextSock, cliSock, rejectedOnReconnect, destroyCauses>>

TransferAdmin(t) ==
  /\ exists /\ admin # NoOne /\ cli[admin] = "live"
  /\ t \in roster /\ t # admin
  /\ admin' = t
  /\ UNCHANGED <<exists, roster, grace, reg, sockSt, sockOwner, nextSock, closedMsg,
                 cli, cliSock, rejectedOnReconnect, destroyCauses>>

Next ==
  \E u \in Users :
    \/ Connect(u) \/ NetDrop(u) \/ Leave(u) \/ RecvRoomClosed(u) \/ GiveUp(u)
    \/ GraceExpire(u) \/ Evict(u) \/ TransferAdmin(u)
  \/ \E s \in Socks : ServerClose(s)

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
(* Intended rules. *)

\* A client's auto-reconnect is never refused because of its own old socket.
ReconnectNotRejected == rejectedOnReconnect = {}

\* The grace period absorbs a network drop or reload for every member,
\* admin included: only a deliberate leave or an expiry ends the room.
AdminDropKeepsRoom == "drop" \notin destroyCauses

\* A socket that is no longer the member's current one cannot end the room.
StaleCloseNeverDestroys == "staleSocket" \notin destroyCauses

\* A client that believes it is in the room is registered (it receives
\* toUser / toEachMember messages such as reveals) unless a roomClosed is
\* already on its way to it.
LiveClientRegistered ==
  \A u \in Users :
    (cli[u] = "live" /\ exists /\ cliSock[u] \notin closedMsg) => reg[u] = cliSock[u]

\* Every registered connection belongs to a roster member.
NoGhostConnection == exists => \A u \in Users : reg[u] # 0 => u \in roster

\* Only roster members are inside a grace period.
GraceOnlyForMembers == \A u \in grace : exists /\ u \in roster
=============================================================================
