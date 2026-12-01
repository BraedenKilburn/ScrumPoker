import type { Preset } from "@primeuix/themes/types";
import base from "@primeuix/themes/lara/base";
import button from "@primeuix/themes/lara/button";
import card from "@primeuix/themes/lara/card";
import dialog from "@primeuix/themes/lara/dialog";
import drawer from "@primeuix/themes/lara/drawer";
import floatlabel from "@primeuix/themes/lara/floatlabel";
import inputtext from "@primeuix/themes/lara/inputtext";
import message from "@primeuix/themes/lara/message";
import toast from "@primeuix/themes/lara/toast";

/**
 * Lara, limited to the components this app renders. The stock
 * `@primeuix/themes/lara` preset bundles design tokens for ~100 components
 * into the entry chunk; this keeps only ours. Using a PrimeVue component
 * not listed here renders it unstyled: add its `lara/<name>` tokens.
 */
export const laraPreset: Preset = {
  ...base,
  components: { button, card, dialog, drawer, floatlabel, inputtext, message, toast },
};
