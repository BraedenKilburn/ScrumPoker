import { createPokerApp } from "@/createPokerApp";
import { prefetchRoomViews } from "@/router/routes";
import { bootAppearance } from "@/composables/useAppearance";
// Let the browser synthesize italic emphasis from the normal face. A dedicated
// italic face costs another 50 kB on first load for one word in the headline.
import "@fontsource-variable/open-sans/wght.css";
import "@/assets/base.css";

// Appearance lives for the app's lifetime, not a room session: boot it once here.
bootAppearance();

const { app, router } = createPokerApp();

// Mounting replaces the HTML loader. Keep it through lazy route downloads.
router.isReady().then(() => {
  app.mount("#app");
  prefetchRoomViews();
});
