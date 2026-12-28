import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { interfaceLanguages } from "../../plugins/ui-locales/src/editor";
import { translateUiString } from "../../editor/i18n";
import { activatePlugin } from "../../editor/plugins/activate";
import { builtins, ids } from "../../src/plugins/catalog";
import { messages } from "../../editor/i18n/messages";
import { parse, validate } from "@cliff-format/core";
import catalog from "../../locales/zh-CN/editor.cliff?raw";

describe("editor UI translation", () => {
  it.each(["zh-CN", "en-US", ...Object.keys(interfaceLanguages)])("checks the %s workspace catalog", locale => {
    const raw = readFileSync(`locales/${locale}/editor.cliff`, "utf8");
    expect(validate(raw)).toEqual([]);
    const doc = parse(raw);
    expect(doc.header).toMatchObject({
      namespace: "scenotion", clan: "editor", sourceLanguage: "en-US", targetLanguage: locale, format: "mf2",
    });
    expect(doc.groups.map(group => group.path)).toEqual(["Workspace"]);
    const sources = (text: string) => parse(text).groups[0].entries.map(({ id, source }) => [id, source]);
    expect(sources(raw)).toEqual(sources(catalog));
  });

  it("resolves the workspace through the CLIFF catalog in both languages", async () => {
    expect(validate(catalog)).toEqual([]);
    const zh = messages();
    expect(messages("en-US")("materials")).toBe("项目素材");
    for (const id of [ids.cliff, ids.ui]) await activatePlugin(builtins.find(p => p.id === id)!, false);
    const en = messages("en-US");
    const coreIds = new Set(parse(catalog).groups[0].entries.map(e => e.id));
    for (const plugin of builtins) {
      const slug = plugin.id.slice("scenotion.".length);
      for (const [tag, translate] of [["en-US", en], ["zh-CN", zh]] as const) {
        const doc = parse(readFileSync(`plugins/${slug}/locales/${tag}/${slug}.cliff`, "utf8"));
        expect(doc.header).toMatchObject({ clan: slug, format: "mf2", targetLanguage: tag });
        for (const group of doc.groups) for (const entry of group.entries) {
          if (group.path === "Scenes") continue;
          if (group.path === "Workspace") expect(coreIds.has(entry.id)).toBe(false);
          const key = group.path === "Manifest" ? "plugin:" + plugin.id + ":" + entry.id : entry.id;
          expect(translate(key), key).toBe(entry.target ?? entry.source);
        }
      }
    }
    expect(zh("lib_style")).toBe("风格");
    expect(en("lib_style")).toBe("Style");
    expect(zh("materials")).toBe("项目素材");
    for (const tag of Object.keys(interfaceLanguages)) {
      const raw = readFileSync(`locales/${tag}/editor.cliff`, "utf8");
      const entry = parse(raw).groups[0].entries.find(e => e.id === "materials")!;
      expect(messages(tag)("materials")).toBe(entry.target ?? zh("materials"));
    }
    for (const entry of parse(catalog).groups[0].entries) {
      expect(zh(entry.id)).toBe(entry.target);
      expect(en(entry.id)).toBe(entry.source);
    }
  });

  it("translates common chrome labels", () => {
    expect(translateUiString("Video Settings")).toBe("视频设置");
    expect(translateUiString("General")).toBe("常规");
    expect(translateUiString("PAUSED")).toBe("已暂停");
  });

  it("translates dynamic console counts", () => {
    expect(translateUiString("Console (3)")).toBe("控制台 (3)");
  });

  it("keeps native timing values and literal replacement characters intact", () => {
    expect(translateUiString("Elapsed: 00:03")).toBe("已用时间：00:03");
    expect(translateUiString("ETA: $&")).toBe("预计剩余：$&");
    expect(translateUiString("constructor")).toBe("constructor");
  });

  it("leaves unknown user content untouched", () => {
    expect(translateUiString("CodeWorkflow")).toBe("CodeWorkflow");
    expect(translateUiString("const answer = 42;")).toBe("const answer = 42;");
  });
});
