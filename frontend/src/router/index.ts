import { createRouter, createMemoryHistory, createWebHistory } from "vue-router";
import routes from "@/router/routes";

export function createPokerRouter() {
  return createRouter({
    history: import.meta.env.SSR
      ? createMemoryHistory()
      : createWebHistory(import.meta.env.BASE_URL),
    routes,
  });
}
