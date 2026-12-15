import { ref } from "vue";

const LIFETIME_MS = 4200;
const MAX_ITEMS = 4;

/**
 * The 3D table's running commentary: short lines that show up beside the
 * table and fade on their own. Takes the place of info toasts there.
 */
export function useTableFeed() {
  const items = ref<{ id: number; text: string }[]>([]);
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let nextId = 0;

  function push(text: string) {
    const id = ++nextId;
    items.value = [...items.value, { id, text }].slice(-MAX_ITEMS);
    const timer = setTimeout(() => {
      timers.delete(timer);
      items.value = items.value.filter((item) => item.id !== id);
    }, LIFETIME_MS);
    timers.add(timer);
  }

  function dispose() {
    timers.forEach(clearTimeout);
    timers.clear();
    items.value = [];
  }

  return { items, push, dispose };
}
