// Repro for finding N1 (VoteReplicaBranch_adminVoter_N1.cfg). Failed at 1d7f72a; passes with the fix.
// Vitest needs the frontend's aliases, so run it from a temporary copy:
//
//   cp audit/repro/adminClear.repro.test.ts frontend/src/modules/__tests__/zz-adminClear.repro.test.ts
//   (cd frontend && bunx vitest run src/modules/__tests__/zz-adminClear.repro.test.ts)
//   rm frontend/src/modules/__tests__/zz-adminClear.repro.test.ts
//
// Drives the real createRoomState with the exact message sequence the server
// sends (FIFO, one socket) when the admin, who also votes, clicks a card and
// then Clear before the vote's ownVote reply arrives.
import { expect, it } from "vitest";
import { ref } from "vue";
import { createRoomState } from "../roomState";

it("admin votes, clicks Clear before the ownVote reply: hand matches the room", () => {
  const room = createRoomState({ me: ref("admin") });
  room.adoptSnapshot({
    participants: { admin: null, bob: null },
    spectators: [],
    admin: "admin",
    locked: false,
    revealed: false,
    deck: "fibonacci",
    round: 0,
  });

  expect(room.castOwnVote("5")).toEqual({ vote: "5", round: 0 }); // sent
  // Clear: clearVotes sent. Before the N1 fix the session also called
  // room.clearRound() here, resetting the hand locally.

  // Server, in order: records "5" (round 0) -> ownVote(5, 0);
  // clearVotes -> round 1 -> votesCleared(by admin, 1).
  room.ownVoteConfirmed("5", 0);
  room.roundCleared("admin", 1);

  // The room recorded no vote for admin in round 1.
  expect(room.ownVote.value).toBeUndefined();
});
