---------------------------- MODULE VoteReplica ----------------------------
(***************************************************************************)
(* One voter's optimistic own-vote vs. the server's authoritative vote.    *)
(*                                                                         *)
(* Code modelled (Fixed = FALSE):                                          *)
(*  - frontend/src/modules/roomState.ts setOwnVote: the vote is applied    *)
(*    locally before the server hears of it, guarded only by the client's *)
(*    own view of the lock.                                                *)
(*  - roomState.ts memberVoted: the voter ignores the echo of their own    *)
(*    vote, so the server never corrects it.                               *)
(*  - roomState.ts roundCleared / deckChanged -> resetRound.               *)
(*  - backend roomManager.submitVote: rejects when locked, otherwise       *)
(*    stores the vote with no notion of which round it was cast in.        *)
(*  - backend clientMessageHandler clearVotes / changeDeck: reset votes,   *)
(*    unlock, broadcast. (A deck change behaves like a clear here.)        *)
(*  - revealVotes -> voteStatus snapshot -> adoptVoteSnapshot adopts the   *)
(*    server's value of our own vote.                                      *)
(*                                                                         *)
(* The admin is a separate client; only the order in which the admin's     *)
(* and the voter's messages reach the server matters, so admin actions     *)
(* are modelled as server-side events. Channels are FIFO (one WebSocket   *)
(* each way).                                                              *)
(*                                                                         *)
(* Fixed = TRUE models the proposed fix: each vote carries the round the   *)
(* client saw, the server drops votes from a stale round or while locked, *)
(* and every vote is answered with the voter's authoritative own vote,     *)
(* which the client adopts.                                                *)
(***************************************************************************)
EXTENDS Naturals, Sequences

CONSTANTS Votes, MaxRounds, MaxChan, Fixed

None == "none"
VoteVals == Votes \cup {None}

VARIABLES
  srvVote, srvVoteRound, srvLocked, srvRound,   \* server
  cliVote, cliLocked, cliRound,                 \* voter's replica
  c2s, s2c                                      \* FIFO channels

vars == <<srvVote, srvVoteRound, srvLocked, srvRound,
          cliVote, cliLocked, cliRound, c2s, s2c>>

TypeOK ==
  /\ srvVote \in VoteVals /\ cliVote \in VoteVals
  /\ srvLocked \in BOOLEAN /\ cliLocked \in BOOLEAN
  /\ srvRound \in 0..MaxRounds /\ cliRound \in 0..MaxRounds
  /\ srvVoteRound \in 0..MaxRounds

Init ==
  /\ srvVote = None /\ srvVoteRound = 0 /\ srvLocked = FALSE /\ srvRound = 0
  /\ cliVote = None /\ cliLocked = FALSE /\ cliRound = 0
  /\ c2s = <<>> /\ s2c = <<>>

\* roomState.castOwnVote: same card again withdraws.
Cast(v) ==
  /\ ~cliLocked
  /\ Len(c2s) < MaxChan
  /\ LET nv == IF v = cliVote THEN None ELSE v IN
       /\ cliVote' = nv
       /\ c2s' = Append(c2s, [v |-> nv, round |-> cliRound])
  /\ UNCHANGED <<srvVote, srvVoteRound, srvLocked, srvRound, cliLocked, cliRound, s2c>>

ServerRecvVote ==
  /\ c2s # <<>>
  /\ Len(s2c) < MaxChan
  /\ LET m == Head(c2s)
         accept == ~srvLocked /\ (~Fixed \/ m.round = srvRound)
     IN
       /\ c2s' = Tail(c2s)
       /\ srvVote' = IF accept THEN m.v ELSE srvVote
       /\ srvVoteRound' = IF accept THEN m.round ELSE srvVoteRound
       /\ s2c' =
            IF Fixed
              THEN Append(s2c, [t |-> "own", v |-> IF accept THEN m.v ELSE srvVote])
            ELSE IF accept
              THEN s2c   \* userVoted echo: ignored by the voter, so omitted
              ELSE Append(s2c, [t |-> "error", v |-> None])
  /\ UNCHANGED <<srvLocked, srvRound, cliVote, cliLocked, cliRound>>

\* clearVotes (and changeDeck): every vote reset, unlocked, new round.
AdminClear ==
  /\ srvRound < MaxRounds
  /\ Len(s2c) < MaxChan
  /\ srvVote' = None /\ srvLocked' = FALSE /\ srvRound' = srvRound + 1
  /\ s2c' = Append(s2c, [t |-> "cleared", v |-> None])
  /\ UNCHANGED <<srvVoteRound, cliVote, cliLocked, cliRound, c2s>>

AdminLock(l) ==
  /\ srvLocked # l
  /\ Len(s2c) < MaxChan
  /\ srvLocked' = l
  /\ s2c' = Append(s2c, [t |-> IF l THEN "locked" ELSE "unlocked", v |-> None])
  /\ UNCHANGED <<srvVote, srvVoteRound, srvRound, cliVote, cliLocked, cliRound, c2s>>

\* revealVotes / hideVotes -> personalized voteStatus snapshot.
AdminSnapshot ==
  /\ Len(s2c) < MaxChan
  /\ s2c' = Append(s2c, [t |-> "snapshot", v |-> srvVote])
  /\ UNCHANGED <<srvVote, srvVoteRound, srvLocked, srvRound, cliVote, cliLocked, cliRound, c2s>>

ClientRecv ==
  /\ s2c # <<>>
  /\ LET m == Head(s2c) IN
       /\ s2c' = Tail(s2c)
       /\ CASE m.t = "cleared"  -> cliVote' = None /\ cliLocked' = FALSE
                                    /\ cliRound' = cliRound + 1
            [] m.t = "locked"   -> cliLocked' = TRUE  /\ UNCHANGED <<cliVote, cliRound>>
            [] m.t = "unlocked" -> cliLocked' = FALSE /\ UNCHANGED <<cliVote, cliRound>>
            [] m.t = "snapshot" -> cliVote' = m.v /\ UNCHANGED <<cliLocked, cliRound>>
            [] m.t = "own"      -> cliVote' = m.v /\ UNCHANGED <<cliLocked, cliRound>>
            [] m.t = "error"    -> UNCHANGED <<cliVote, cliLocked, cliRound>>
  /\ UNCHANGED <<srvVote, srvVoteRound, srvLocked, srvRound, c2s>>

Next ==
  \/ \E v \in Votes : Cast(v)
  \/ ServerRecvVote
  \/ AdminClear
  \/ \E l \in BOOLEAN : AdminLock(l)
  \/ AdminSnapshot
  \/ ClientRecv

Spec == Init /\ [][Next]_vars

Quiescent == c2s = <<>> /\ s2c = <<>>

\* Once nothing is in flight, the voter sees the vote the room sees.
ReplicaConverges == Quiescent => cliVote = srvVote

\* A recorded vote was cast for the round it is counted in.
VoteBelongsToRound == srvVote # None => srvVoteRound = srvRound
=============================================================================
