import { createApp, createSSRApp } from "vue";
import { createPinia } from "pinia";
import App from "@/App.vue";
import { createPokerRouter } from "@/router";

import PrimeVue from "primevue/config";
import { laraPreset } from "@/modules/themePreset";
import FloatLabel from "primevue/floatlabel";
import InputText from "primevue/inputtext";
import Button from "primevue/button";
import ToastService from "primevue/toastservice";

export function createPokerApp() {
  const app = import.meta.env.SSR ? createSSRApp(App) : createApp(App);
  const router = createPokerRouter();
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

  return { app, router };
}
