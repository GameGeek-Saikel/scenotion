import { statSync, readFileSync, readdirSync } from "node:fs";
import ts from "@typescript/typescript6";

function source(file) {
  return ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest);
}

// Discover trusted packages without executing their entry points.
export function plugins() {
  const keys = new Set(), orders = new Set();
  return readdirSync("plugins", { withFileTypes: true }).filter(file => file.isDirectory()).map(({ name: slug }) => {
    const dir = "plugins/" + slug + "/";
    const { builtin: { key, order }, ...manifest } = JSON.parse(readFileSync(dir + "plugin.json", "utf8"));
    if (!/^[a-z][a-z0-9-]*$/.test(slug) || manifest.id !== "scenotion." + slug ||
        !/^[a-z]\w*$/.test(key) || keys.has(key) || !Number.isInteger(order) || orders.has(order))
      throw Error("Invalid builtin identity in " + dir);
    keys.add(key);
    orders.add(order);
    if (!manifest.previews.length || !Object.keys(manifest.entries).length) throw Error("Incomplete package " + dir);
    for (const [role, path] of Object.entries(manifest.entries)) {
      const valid = role === "server" ? /^src\/server\/index\.ts$/.test(path)
        : /^(shared|editor|render|mix|worklet)$/.test(role) && (path === "src/" + role + ".ts" ||
          (role === "editor" && path === "src/editor.tsx"));
      if (!valid) throw Error("Invalid " + role + " entry in " + dir);
    }
    if (manifest.icon !== "icon.svg" || (manifest.iconLight && manifest.iconLight !== "icon-light.svg") ||
        manifest.previews.some(path => !/^previews\/[\w-]+\.png$/.test(path))) throw Error("Invalid assets in " + dir);
    for (const path of ["README.md", manifest.icon, manifest.iconLight, ...manifest.previews, ...Object.values(manifest.entries)])
      if (path && !statSync(dir + path).isFile()) throw Error("Missing " + dir + path);
    const labels = ["name", "category", "group", "description", ...Object.keys(manifest.settings ?? {}).map(k => "setting_" + k)];
    return { key, slug, labels, order, manifest };
  }).sort((a, b) => a.order - b.order);
}

const routes = [
  ["cover", /^cv[A-Z_]/],
  ["color", /^(cg[A-Z_]|ps_(color|gamut|hdrMode|defaultSpace|sourceTransfer|defaultRange|outputRange|detectColor|wideNote|autoOutput|managedLut|space|lut|lutMix|importLut|chooseLut|warm|bw|contrast|badLut|adobeOutput|outputSpace|sourceColors|unspecified)$)/],
  ["storyboard", /^sb[A-Z_]/],
  ["effects", /^fx[A-Z_]/],
  ["mixer", /^(mx_|ps_(loudness|standard|target|targetRange|audioNote)$)/],
  ["video-tracks", /^vt[A-Z_]/],
  ["appearance", /^style_/],
  ["ai", /^ai[A-Z_]/],
  ["cliff", /^(cliff[A-Z_]|ps_languageTag$)/],
  ["ui-locales", /^(ps_uiLanguages|lib_lang)$/],
  ["video-locales", /^(compare|videoLanguage$|workflow$|picturePlan$|voicePlan$|scriptPlan$|ps_(local|sourceLanguage|languageExample|addLanguage|removeLanguage|languageExists|invalidLanguageTag|texts|takes|burn)$)/],
  ["hardware", /^(ps_(resources|gpuSelection|automatic|adapter|vram|displayActive|decoding|encoding|gpuHint|hardware|systemMemory|memoryPreset|cpuOnly|decodeMode|decodeScope|oldDecoders|noGpu|ramHint|missingDevice|reselect)|pluginHardwareOff)$/],
  ["formats", /^(ps_(codecs|videoFormat|exportEncoder|exportDecoder|previewDecoder|importDecoder|importEncoder|proxyDecoder|proxyEncoder|browser|software|probing|refresh|intermediate|codecNote|probeFailed|decodeFailed|transcodeFailed|processing)|pluginFormatsOff|pluginExtendedSettings|pluginFormatSettings)$/],
  ["code", /^pluginCodeSettings$/],
  ["three", /^motion(_(mesh|light|box|sphere|cone|cylinder|torus|torusKnot|plane|icosahedron)|Param_(dimensions|roughness|metalness|wireframe|intensity|cameraPosition|lookAt|fov)|Choice_(ambient|directional|point))$/],
  ["math", /^motion(Math|_(formula|axes|function|plot|vector|circle|matrix|array|fft|ray|voxels)|Param_(unit|grid|fn|domain|coefficients|frequency|amplitude|phase|values|samples|origin|direction|spheres|bounces)|Choice_(sin|cos|exp|polynomial))$/],
];

export function routing(list) {
  const about = new Map(list.map(p => ["pluginAbout_" + p.key, p.slug]));
  for (const { slug, manifest } of list)
    for (const shot of manifest.previews) about.set("pluginShot_" + shot.slice(9, -4).replaceAll("-", "_"), slug);
  return (group, id) => {
    if (group === "Scenes") return /^(code[A-Z]|status__)/.test(id) ? "code" : undefined;
    return about.get(id) ?? routes.find(([, pattern]) => pattern.test(id))?.[0];
  };
}

const fileOwners = { InterfacePreferences: "appearance", Comparison: "video-locales" };

export function extract(list) {
  const refs = [];
  const slugs = new Set(list.map(p => p.slug));
  for (const root of ["editor", "src", "plugins"]) {
    for (const path of readdirSync(root, { recursive: true }).sort()) {
      if (!/\.tsx?$/.test(path) || /(?:\.d|\.generated)\.ts$/.test(path)) continue;
      const file = root + "/" + path.replaceAll("\\", "/");
      if (root === "plugins" && !slugs.has(file.split("/")[1])) continue;
      const tree = source(file);
      const part = file.split("/")[root === "editor" ? 2 : 1]?.split(".")[0];
      const owner = fileOwners[part] ?? (slugs.has(part) ? part : undefined);
      const scene = root === "src" || /^plugins\/code\/src\/(core|scenes)\//.test(file);
      const aliases = new Map();
      for (const node of tree.statements) {
        if (!ts.isImportDeclaration(node)) continue;
        const module = node.moduleSpecifier.text.split("/").pop();
        const helpers = { DeliveryEncoding: ["dl", "dl_"], PluginDetails: ["label", "plugin"],
          MixerControls: ["label", "mx_"], libraryApi: ["lib", "lib_"] };
        for (const item of node.importClause?.namedBindings?.elements ?? []) {
          const symbol = (item.propertyName ?? item.name).text;
          if (symbol === "t" && /\/i18n(?:\/messages|\/catalog)?$/.test(node.moduleSpecifier.text))
            aliases.set(item.name.text, "");
          if (helpers[module]?.[0] === symbol) aliases.set(item.name.text, helpers[module][1]);
        }
      }
      if (!aliases.size && !/\b(?:t|translateUiString)\(/.test(tree.text)) continue;
      function visit(node) {
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
          const name = node.expression.text;
          const [arg] = node.arguments;
          const line = tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1;
          if (name === "translateUiString" && arg && ts.isStringLiteralLike(arg)) {
            refs.push({ file, line, group: "MotionCanvas", owner: "native", text: arg.text });
          } else if (arg && (aliases.has(name) || (!scene && name === "t"))) {
            const prefix = aliases.get(name) ?? "";
            const fallback = !prefix && node.arguments[scene ? 2 : 1];
            const text = fallback && ts.isStringLiteralLike(fallback) ? fallback.text : undefined;
            const group = scene ? "Scenes" : "Workspace";
            if (ts.isStringLiteralLike(arg)) {
              const id = scene ? arg.text.replaceAll(".", "__") : prefix + arg.text;
              refs.push({ file, line, group, id, text, owner });
            } else refs.push({ file, line, group, prefix, expression: arg.getText(tree), owner });
          }
        }
        ts.forEachChild(node, visit);
      }
      visit(tree);
    }
  }
  return refs;
}
