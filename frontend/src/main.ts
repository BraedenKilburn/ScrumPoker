import { createApp } from "vue";
import { createPinia } from "pinia";
import App from "@/App.vue";
import router from "@/router";
import { prefetchRoomViews } from "@/router/routes";
import { bootAppearance } from "@/composables/useAppearance";

import PrimeVue from "primevue/config";
import { laraPreset } from "@/modules/themePreset";
// Let the browser synthesize italic emphasis from the normal face. A dedicated
// italic face costs another 50 kB on first load for one word in the headline.
import "@fontsource-variable/open-sans/wght.css";
import FloatLabel from "primevue/floatlabel";
import InputText from "primevue/inputtext";
import Button from "primevue/button";
import ToastService from "primevue/toastservice";

import "@/assets/base.css";

// Appearance lives for the app's lifetime, not a room session: boot it once here.
bootAppearance();

const app = createApp(App);
app.use(router);

const pinia = createPinia();
app.use(pinia);

app.use(PrimeVue, {
  license: import.meta.env.VITE_PRIMEVUE_LICENSE_KEY,
  theme: {
    preset: laraPreset,
    options: {
      darkModeSelector: ".p-dark",
    },
  },
});
app.use(ToastService);

app.component("FloatLabel", FloatLabel);
app.component("InputText", InputText);
app.component("VButton", Button);

// Mounting replaces the HTML loader. Keep it through lazy route downloads.
router.isReady().then(() => {
  app.mount("#app");
  prefetchRoomViews();
});
