// Generated from plugins/*/plugin.json and CLIFF by scripts/build/catalogs.mjs.
export const servers = {
  ai: () => import("../plugins/ai/src/server/index.ts"),
};
export const mixers = new Map([
  ["scenotion.mixer/src/mix.ts", () => import("../plugins/mixer/src/mix.ts")],
]);
