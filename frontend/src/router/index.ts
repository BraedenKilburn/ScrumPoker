import { createRouter, createMemoryHistory, createWebHistory, type Router } from "vue-router";
import { claimReload, releaseReload } from "@/modules/staleTab";
import routes from "@/router/routes";

export function createPokerRouter() {
  const router = createRouter({
    history: import.meta.env.SSR
      ? createMemoryHistory()
      : createWebHistory(import.meta.env.BASE_URL),
    routes,
    // A new page starts at its top; Back and Forward return to where you were.
    scrollBehavior: (_to, _from, saved) => saved ?? { top: 0 },
  });
  if (!import.meta.env.SSR) recoverStaleTab(router);
  return router;
}

// Not on `vite:preloadError`: the prefetch on Home's first keystroke fires
// that, and would reload the page under someone typing their name.
function recoverStaleTab(router: Router) {
  const storage = () => sessionStorage;
  router.onError((error, to) => {
    // The origin keeps a path that starts with "//" on this site.
    if (claimReload(error, to.fullPath, navigator.onLine, storage))
      location.assign(location.origin + to.fullPath);
    // With a listener here, the router no longer logs the error itself.
    else console.error(error);
  });
  router.afterEach((_to, _from, failure) => {
    if (!failure) releaseReload(storage);
  });
}
