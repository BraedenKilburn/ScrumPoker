import { plugin } from "bun";
import { compileScript, parse } from "vue/compiler-sfc";

// Lets `bun test` import .vue files. Templates compile for server rendering,
// since tests run without a DOM. Styles are left out.
plugin({
  name: "vue",
  setup(build) {
    build.onLoad({ filter: /\.vue$/ }, async ({ path }) => {
      const { descriptor, errors } = parse(await Bun.file(path).text(), { filename: path });
      if (errors[0]) throw errors[0];
      const { content } = compileScript(descriptor, {
        id: path,
        inlineTemplate: true,
        templateOptions: { ssr: true, ssrCssVars: descriptor.cssVars },
      });
      return { contents: content, loader: "ts" };
    });
  },
});
