/** @jsxImportSource preact */
import { RotateCcw } from "lucide-preact";
import { captionFonts, defaultCaptionStyle, type CaptionStyle } from "../../src/narration/model";
import { t } from "../i18n/messages";
import { LineEditor, useAddLine } from "../narration/BilingualPane";
import { action, edit, locale, state, target } from "../narration/studio";
import { Numeric } from "./ClipEditor";
import { locked, openPanel } from "./shared";
import { independent, peer } from "../narration/compare";

export function CaptionEditor() {
  const add = useAddLine();
  const data = state.value;
  const clip = target();
  const line = data?.script.lines.find((l) => l.id === clip?.id);
  if (!data || !line || !clip)
    return (
      <button disabled={locked()} onClick={add}>
        {t("addCaption")}
      </button>
    );
  const tag = locale.value;
  const own = line.styles?.[tag] ?? line.style;
  const style = { ...defaultCaptionStyle, ...own };
  function update(patch?: Partial<CaptionStyle>) {
    if (locked() || !line) return;
    void action(() =>
      edit((script) => {
        const item = script.lines.find((l) => l.id === line.id)!;
        const other = peer.peek();
        if (independent.peek() || item.styles?.[tag] || (other && item.styles?.[other])) {
          for (const code of other && !independent.peek() ? [tag, other] : [tag])
            (item.styles ??= {})[code] = patch ? { ...item.styles?.[code] ?? item.style, ...patch } : {};
        } else if (patch) item.style = { ...item.style, ...patch };
        else delete item.style;
      }),
    );
  }
  const numeric = (
    name: "size" | "outline" | "bottom" | "backgroundOpacity",
    min: number,
    max: number,
  ) => (
    <label>
      {t("caption_" + name)}
      <Numeric
        name={name}
        label={t("caption_" + name)}
        value={style[name]}
        min={min}
        max={max}
        step={1}
        change={(value) => update({ [name]: value })}
      />
    </label>
  );
  const color = (name: "color" | "outlineColor" | "background") => (
    <label>
      {t("caption_" + name)}
      <input
        type="color"
        disabled={locked()}
        name={name}
        value={style[name]}
        onChange={(e) => update({ [name]: e.currentTarget.value })}
      />
    </label>
  );
  return (
    <div class="caption-editor">
      {!clip.take && (
        <button class="voice-settings" disabled={locked()} onClick={() => openPanel("voice")}>
          {t("voiceSettings")}
        </button>
      )}
      <details open class="caption-style">
        <summary>{t("captionStyle")}</summary>
        <div class="narration-fields">
          <label>
            {t("captionFont")}
            <select
              name="font"
              value={style.font}
              disabled={locked()}
              onChange={(e) => update({ font: e.currentTarget.value as CaptionStyle["font"] })}
            >
              {captionFonts.map((font) => (
                <option key={font} value={font}>
                  {font}
                </option>
              ))}
            </select>
          </label>
          {numeric("size", 10, 180)}
          {color("color")}
          {numeric("bottom", 0, 80)}
          {color("outlineColor")}
          {numeric("outline", 0, 20)}
          {color("background")}
          {numeric("backgroundOpacity", 0, 100)}
        </div>
        <button disabled={locked() || !own} onClick={() => update()}>
          <RotateCcw />
          {t("resetStyle")}
        </button>
      </details>
      <LineEditor key={line.id + locale.value} data={data} />
    </div>
  );
}
