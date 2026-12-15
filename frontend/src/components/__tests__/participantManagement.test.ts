import { h, type Slots } from "vue";
import { renderToString } from "vue/server-renderer";
import { describe, expect, it, vi } from "vitest";
import ParticipantManageList from "../ParticipantManageList.vue";
import RoomSettingsDialog from "../RoomSettingsDialog.vue";

// Render the dialog content inline without PrimeVue's browser portal.
vi.mock("primevue/dialog", () => ({
  default: {
    render(this: { $slots: Slots }) {
      return this.$slots.default?.();
    },
  },
}));

function settings(isAdmin: boolean, disabled = false) {
  const member = (name: string, self = false) => ({ name, isAdmin: self, isCurrentUser: self });
  return renderToString(
    h(
      RoomSettingsDialog,
      {
        visible: true,
        isAdmin,
        currentDeck: "fibonacci",
        hideAppearance: true,
        soundEnabled: false,
        notificationsEnabled: false,
        notificationsUnavailable: false,
        notificationDescription: "",
      },
      {
        participants: () =>
          h(ParticipantManageList, {
            members: [member("Alice", true), member("Bob")],
            spectators: [member("Chris")],
            disabled,
          }),
      },
    ),
  );
}

describe("participant management in settings", () => {
  it("only offers actions for other voters and spectators", async () => {
    const html = await settings(true);
    expect(html).toContain("Manage participants");
    expect(html).not.toContain("Alice");
    for (const name of ["Bob", "Chris"]) {
      expect(html).toContain(`Make ${name} admin`);
      expect(html).toContain(`Remove ${name} from the room`);
    }
    expect(html).toContain('aria-label="Spectating"');
  });

  it("hides the entire section from non-admins", async () => {
    const html = await settings(false);
    expect(html).not.toContain("Manage participants");
    expect(html).not.toContain("Make Bob admin");
  });

  it("disables all management actions while reconnecting", async () => {
    const html = await settings(true, true);
    expect(html.match(/<button[^>]*class="icon-btn[^"]*"[^>]*disabled[^>]*>/g)).toHaveLength(4);
  });
});
