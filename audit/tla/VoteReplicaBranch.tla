------------------------- MODULE VoteReplicaBranch -------------------------
(***************************************************************************)
(* One voter's own vote vs. the server's record, as implemented on         *)
(* feat/robust-presence-voting (spec #69). Differs from VoteReplica.tla's  *)
(* Fixed = TRUE sketch in the details the code actually chose:             *)
(*  - backend clientMessageHandler submitVote: a vote whose round is older *)
(*    than the room's is dropped; a locked room refuses (error); every     *)
(*    vote is answered with ownVote { vote, round } carrying the room's    *)
(*    current round.                                                       *)
(*  - frontend roomState: votes carry the replica's round; the round moves *)
(*    only on server messages (Snapshot/voteStatus/votesCleared/           *)
(*    deckChanged, never backwards); ownVoteConfirmed adopts a reply only  *)
(*    when its round equals the replica's; a voteStatus adopts the own     *)
(*    vote outright.                                                       *)
(*  - AdminIsVoter = TRUE: the voter is also the admin. Their Clear        *)
(*    travels on the same FIFO as their votes and may be refused by the    *)
(*    server (role just transferred). ClearWaitsForEcho selects how the    *)
(*    client treats it (see CONSTANTS).                                    *)
(* Lock, reveal/hide and deck changes stay server-side events (any order   *)
(* relative to the voter's messages), a superset of the admin sending      *)
(* them on the voter's own channel.                                        *)
(***************************************************************************)
EXTENDS Naturals, Sequences

CONSTANTS Votes, MaxRounds, MaxChan, AdminIsVoter,
  ClearWaitsForEcho  \* FALSE = the branch at 1d7f72a (finding N1): the admin's
                     \* Clear resets the hand locally and its echo does not.
                     \* TRUE = the N1 fix: Clear changes nothing locally, and
                     \* its votesCleared echo resets the hand like anyone else's

None == "none"
VoteVals == Votes \cup {None}

VARIABLES
  srvVote, srvVoteRound, srvLocked, srvRound,   \* server
  cliVote, cliLocked, cliRound,                 \* voter's Room state
  c2s, s2c                                      \* FIFO channels (one socket)

vars == <<srvVote, srvVoteRound, srvLocked, srvRound,
          cliVote, cliLocked, cliRound, c2s, s2c>>

Max(a, b) == IF a > b THEN a ELSE b

TypeOK ==
  /\ srvVote \in VoteVals /\ cliVote \in VoteVals
  /\ srvLocked \in BOOLEAN /\ cliLocked \in BOOLEAN
  /\ srvRound \in 0..MaxRounds /\ cliRound \in 0..MaxRounds
  /\ srvVoteRound \in 0..MaxRounds

Init ==
  /\ srvVote = None /\ srvVoteRound = 0 /\ srvLocked = FALSE /\ srvRound = 0
  /\ cliVote = None /\ cliLocked = FALSE /\ cliRound = 0
  /\ c2s = <<>> /\ s2c = <<>>

\* castOwnVote: refused locally while locked; same card again withdraws.
Cast(v) ==
  /\ ~cliLocked
  /\ Len(c2s) < MaxChan
  /\ LET nv == IF v = cliVote THEN None ELSE v IN
       /\ cliVote' = nv
       /\ c2s' = Append(c2s, [t |-> "vote", v |-> nv, round |-> cliRound])
  /\ UNCHANGED <<srvVote, srvVoteRound, srvLocked, srvRound, cliLocked, cliRound, s2c>>

\* The admin-voter clicks Clear: clearRound() resets the hand locally (and
\* unlocks), the round stays put, clearVotes goes out on the same socket.
ClientClear ==
  /\ AdminIsVoter
  /\ Len(c2s) < MaxChan
  /\ IF ClearWaitsForEcho THEN UNCHANGED <<cliVote, cliLocked>>
                         ELSE cliVote' = None /\ cliLocked' = FALSE
  /\ c2s' = Append(c2s, [t |-> "clear", v |-> None, round |-> 0])
  /\ UNCHANGED <<srvVote, srvVoteRound, srvLocked, srvRound, cliRound, s2c>>

ServerRecv ==
  /\ c2s # <<>>
  /\ Len(s2c) < MaxChan - 1
  /\ LET m == Head(c2s) IN
     /\ c2s' = Tail(c2s)
     /\ IF m.t = "vote"
          THEN LET stale == m.round < srvRound
                   accept == ~stale /\ ~srvLocked
                   nv == IF accept THEN m.v ELSE srvVote
               IN /\ srvVote' = nv
                  /\ srvVoteRound' = IF accept THEN m.round ELSE srvVoteRound
                  /\ s2c' = IF ~stale /\ srvLocked
                              THEN s2c \o <<[t |-> "error", v |-> None, round |-> 0, me |-> FALSE],
                                            [t |-> "own", v |-> nv, round |-> srvRound, me |-> FALSE]>>
                              ELSE Append(s2c, [t |-> "own", v |-> nv, round |-> srvRound, me |-> FALSE])
                  /\ UNCHANGED <<srvLocked, srvRound>>
        ELSE \* clearVotes from the admin-voter: done, or refused (no longer admin)
             \/ /\ srvRound < MaxRounds
                /\ srvVote' = None /\ srvLocked' = FALSE /\ srvRound' = srvRound + 1
                /\ s2c' = Append(s2c, [t |-> "cleared", v |-> None, round |-> srvRound + 1, me |-> TRUE])
                /\ UNCHANGED srvVoteRound
             \/ /\ s2c' = Append(s2c, [t |-> "error", v |-> None, round |-> 0, me |-> FALSE])
                /\ UNCHANGED <<srvVote, srvVoteRound, srvLocked, srvRound>>
  /\ UNCHANGED <<cliVote, cliLocked, cliRound>>

\* Another admin's clear (only when the voter is not the admin).
AdminClear ==
  /\ ~AdminIsVoter
  /\ srvRound < MaxRounds
  /\ Len(s2c) < MaxChan
  /\ srvVote' = None /\ srvLocked' = FALSE /\ srvRound' = srvRound + 1
  /\ s2c' = Append(s2c, [t |-> "cleared", v |-> None, round |-> srvRound + 1, me |-> FALSE])
  /\ UNCHANGED <<srvVoteRound, cliVote, cliLocked, cliRound, c2s>>

\* changeDeck to a different deck: votes reset, unlocked, new round.
AdminDeck ==
  /\ srvRound < MaxRounds
  /\ Len(s2c) < MaxChan
  /\ srvVote' = None /\ srvLocked' = FALSE /\ srvRound' = srvRound + 1
  /\ s2c' = Append(s2c, [t |-> "deck", v |-> None, round |-> srvRound + 1, me |-> FALSE])
  /\ UNCHANGED <<srvVoteRound, cliVote, cliLocked, cliRound, c2s>>

AdminLock(l) ==
  /\ srvLocked # l
  /\ Len(s2c) < MaxChan
  /\ srvLocked' = l
  /\ s2c' = Append(s2c, [t |-> IF l THEN "locked" ELSE "unlocked", v |-> None, round |-> 0, me |-> FALSE])
  /\ UNCHANGED <<srvVote, srvVoteRound, srvRound, cliVote, cliLocked, cliRound, c2s>>

\* reveal / hide -> personalized voteStatus carrying the round.
AdminSnapshot ==
  /\ Len(s2c) < MaxChan
  /\ s2c' = Append(s2c, [t |-> "snapshot", v |-> srvVote, round |-> srvRound, me |-> FALSE])
  /\ UNCHANGED <<srvVote, srvVoteRound, srvLocked, srvRound, cliVote, cliLocked, cliRound, c2s>>

ClientRecv ==
  /\ s2c # <<>>
  /\ LET m == Head(s2c) IN
       /\ s2c' = Tail(s2c)
       /\ CASE m.t = "cleared"  ->
                 \* roundCleared: advance; our own clear's echo does not reset again
                 /\ cliRound' = Max(cliRound, m.round)
                 /\ IF m.me /\ ~ClearWaitsForEcho THEN UNCHANGED <<cliVote, cliLocked>>
                            ELSE cliVote' = None /\ cliLocked' = FALSE
            [] m.t = "deck"     -> cliVote' = None /\ cliLocked' = FALSE
                                   /\ cliRound' = Max(cliRound, m.round)
            [] m.t = "locked"   -> cliLocked' = TRUE  /\ UNCHANGED <<cliVote, cliRound>>
            [] m.t = "unlocked" -> cliLocked' = FALSE /\ UNCHANGED <<cliVote, cliRound>>
            [] m.t = "snapshot" -> cliVote' = m.v /\ cliRound' = Max(cliRound, m.round)
                                   /\ UNCHANGED cliLocked
            [] m.t = "own"      -> /\ cliVote' = IF m.round = cliRound THEN m.v ELSE cliVote
                                   /\ UNCHANGED <<cliLocked, cliRound>>
            [] m.t = "error"    -> UNCHANGED <<cliVote, cliLocked, cliRound>>
  /\ UNCHANGED <<srvVote, srvVoteRound, srvLocked, srvRound, c2s>>

Next ==
  \/ \E v \in Votes : Cast(v)
  \/ ClientClear
  \/ ServerRecv
  \/ AdminClear
  \/ AdminDeck
  \/ \E l \in BOOLEAN : AdminLock(l)
  \/ AdminSnapshot
  \/ ClientRecv

Spec == Init /\ [][Next]_vars

Quiescent == c2s = <<>> /\ s2c = <<>>

\* Once nothing is in flight, the voter sees the vote the room sees.
ReplicaConverges == Quiescent => cliVote = srvVote

\* A recorded vote was cast for the round it is counted in.
VoteBelongsToRound == srvVote # None => srvVoteRound = srvRound

\* The replica's round never runs ahead of the room's (review finding).
RoundNeverAhead == cliRound <= srvRound

\* Once nothing is in flight, the replica is in the room's round.
RoundConverges == Quiescent => cliRound = srvRound
=============================================================================
