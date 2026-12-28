import { describe, expect, it } from "vitest";
import { languageName, localeFolder, normalizeLanguageTag } from "../src/narration/model";
import { videoLanguage } from "../server/videoLanguage";
import { languageCode } from "../server/subtitleExport";

describe("video language tags", () => {
  it.each([
    ["ES-419", "es-419"],
    ["SR-latn-rs", "sr-Latn-RS"],
    ["ca-ES-valencia", "ca-ES-valencia"],
    ["zh-yue-HK", "zh-yue-HK"],
    ["en-GB-oed", "en-GB-oed"],
    ["de-DE-u-co-phonebk", "de-DE-u-co-phonebk"],
    ["x-studio", "x-studio"],
    ["all", "all"],
    ["qaa-Qaaa-QM", "qaa-Qaaa-QM"],
  ])("accepts %s and normalizes its casing", (input, expected) => {
    expect(videoLanguage(input)).toBe(expected);
  });

  it.each([
    "en_US", "../en", "notregistered", "zz-ZZ", "de-1901-1901",
    "en-u-ca-gregory-u-nu-latn", "en-a-hello", "en-yue", "x-",
  ])("rejects %s", (tag) => {
    expect(videoLanguage(tag)).toBeUndefined();
  });

  it("uses safe media folder names and maps language metadata for export", () => {
    expect(videoLanguage("con")).toBe("con");
    expect(localeFolder("con")).toBe("locale-con");
    expect(localeFolder("zh-CN")).toBe("zh-CN");
    expect(normalizeLanguageTag("ZH-cn")).toBe("zh-CN");
    expect(languageName("x-studio")).toBe("x-studio");
    expect(languageCode("es-419")).toBe("spa");
    expect(languageCode("x-studio")).toBe("und");
  });
});
