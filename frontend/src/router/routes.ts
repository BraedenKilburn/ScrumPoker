import type { AsyncComponentLoader } from "vue";
import type { RouteRecordRaw } from "vue-router";
import { useRootStore } from "@/stores/root";
import HomeView from "@/views/HomeView.vue";

// Download the toast host alongside the view so even early socket errors
// have a listener. This also warms it during the classic room prefetch.
function withToast(load: AsyncComponentLoader): AsyncComponentLoader {
  return async () => {
    const [view] = await Promise.all([load(), import("primevue/toast")]);
    return view;
  };
}

const roomView = withToast(() => import("@/views/RoomView.vue"));
const deckChooserView: AsyncComponentLoader = () => import("@/views/DeckChooserView.vue");
const table3DView: AsyncComponentLoader = () => import("@/views/Table3DView.vue");
const table3DLobby: AsyncComponentLoader = () => import("@/views/Table3DLobby.vue");
const table3DRoom = withToast(() => import("@/views/Table3DRoom.vue"));
const privacyView: AsyncComponentLoader = () => import("@/views/PrivacyView.vue");
const NotFoundView: AsyncComponentLoader = () => import("@/views/NotFoundView.vue");

const intentEvents = ["pointerdown", "keydown"] as const;

/**
 * Fetch the views a join leads to on the visitor's first tap or keystroke,
 * so joining a room waits only on the room probe and the socket, not on a
 * chunk download. Typing a name and room code takes far longer than the
 * fetch. Waiting for intent (rather than load/idle) keeps the fetch off the
 * bandwidth first paint needs on slow connections, and visitors who never
 * interact never pay for it. The loaders are the routes' own, so the router
 * reuses the already-resolved modules.
 *
 * Under /3d a join leads to the 3D table; everywhere else, to the classic
 * room or its deck chooser. A visitor who starts in 3D and moves to a
 * classic page gets the classic views on their first tap there.
 */
export function prefetchRoomViews() {
  let tableFetched = false;
  const prefetch = () => {
    if (/^\/3d(\/|$)/.test(window.location.pathname)) {
      if (!tableFetched) prefetchTable();
      tableFetched = true;
      return;
    }
    for (const type of intentEvents) window.removeEventListener(type, prefetch, true);
    prefetchClassicRoom();
    deckChooserView().catch(() => {});
  };
  for (const type of intentEvents) {
    window.addEventListener(type, prefetch, { capture: true, passive: true });
  }
}

/** Fetch the classic room once a link to it is pointed at. */
export function prefetchClassicRoom() {
  // A failed prefetch is only a missed head start; navigation imports
  // the chunk itself and surfaces any error there.
  roomView().catch(() => {});
}

/** Fetch the 3D table, which is a heavy one, once a link to it is pointed at. */
export function prefetchTable() {
  for (const load of [table3DView, table3DLobby, table3DRoom]) load().catch(() => {});
}

const routes: RouteRecordRaw[] = [
  {
    path: "/",
    name: "Home",
    component: HomeView,
  },
  {
    path: "/room/:id",
    name: "Room",
    component: roomView,
    props: true,
    meta: { fullScreen: true },
  },
  {
    path: "/room/:id/deck",
    name: "DeckChooser",
    component: deckChooserView,
    props: true,
  },
  {
    // The 3D frontend: the same rooms and backend as the routes above,
    // under one canvas that stays up between its lobby and its room.
    path: "/3d",
    component: table3DView,
    meta: { fullScreen: true },
    children: [
      { path: "", name: "Table3DLobby", component: table3DLobby },
      {
        path: "room/:id",
        name: "Table3DRoom",
        component: table3DRoom,
        props: true,
        // A shared link or a refresh arrives without a confirmed name:
        // the lobby asks for it with the room already filled in.
        beforeEnter: ({ params, query }) =>
          !!useRootStore().username || {
            name: "Table3DLobby",
            query: { ...query, room: params.id },
          },
      },
    ],
  },
  {
    path: "/privacy",
    name: "Privacy",
    component: privacyView,
  },
  {
    path: "/:pathMatch(.*)*",
    component: NotFoundView,
  },
];

export default routes;
