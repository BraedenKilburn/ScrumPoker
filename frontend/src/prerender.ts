import { renderToString } from "vue/server-renderer";
import BaseStyle from "primevue/base/style";
import ButtonStyle from "primevue/button/style";
import FloatLabelStyle from "primevue/floatlabel/style";
import InputTextStyle from "primevue/inputtext/style";
import { createPokerApp } from "./createPokerApp";

export async function renderHome() {
  const { app, router } = createPokerApp();
  await router.push("/");
  await router.isReady();
  const html = await renderToString(app);
  const styles = [
    BaseStyle.getCommonThemeStyleSheet(),
    ...[BaseStyle, ButtonStyle, FloatLabelStyle, InputTextStyle].map(
      (style) => style.getStyleSheet() + style.getThemeStyleSheet(),
    ),
  ].join("");
  return styles + html;
}
