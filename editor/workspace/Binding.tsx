/** @jsxImportSource preact */
import { signal } from "@preact/signals";
import { Dropdown } from "./Controls";
import { useEffect } from "preact/hooks";
import { Link2, Unlink } from "lucide-preact";
import { bindCaption, type Sound } from "../../src/narration/links";
import { action, current, edit, locale, selected } from "../narration/studio";
import { comparison } from "../narration/compare";
import { t } from "../i18n/messages";
import { boxSelection, locked, openPanel } from "./shared";

type Part = Sound | { kind: "caption"; id: string };
export const selection = signal<{ caption?: string; sound?: Sound }>({});
export function isPicked(part: Part) {
  const { caption, sound } = selection.value;
  return part.kind === "caption"
    ? part.id === caption
    : sound?.kind === part.kind && sound.id === part.id;
}
export function pick(part: Part, additive = false) {
  const previous = additive ? selection.peek() : {};
  selection.value =
    part.kind === "caption" ? { ...previous, caption: part.id } : { ...previous, sound: part };
}
export function BindingMenu() {
  const track = current();
  const keys = boxSelection.value;
  const parts: typeof selection.value = keys.size ? {} : { ...selection.value };
  if (keys.size <= 2) for (const key of keys) {
    const id = key.slice(key.indexOf(":") + 1);
    if (key.startsWith("caption:")) parts.caption = id;
    else if (key.startsWith("voice:")) parts.sound = { kind: "voice", id };
    else if (key.startsWith("original:")) parts.sound = { kind: "original", id };
  }
  const { caption, sound } = parts;
  useEffect(() => { selection.value = {}; }, [comparison.value ?? locale.value]);
  if (!track || keys.size > 2 || (keys.size === 2 && (!caption || !sound))) return null;
  const clip =
    track.clips.find((c) => c.id === caption) ??
    (!caption && sound
      ? track.clips.find((c) => c.link?.kind === sound.kind && c.link.id === sound.id)
      : undefined);
  function apply(target?: Sound, atCaption = false) {
    if (!clip || !track || locked()) return;
    void action(async () => {
      await edit((script) => bindCaption(script, track, clip, target, atCaption));
      boxSelection.value = new Set();
      selected.value = clip.id;
      pick({ kind: "caption", id: clip.id });
      openPanel("script");
    });
  }
  if (!clip || (!clip.link && (!sound || !caption))) return null;
  return <Dropdown name="binding-menu" role="menu" label={t("captionBinding")} buttonClass="icon"
    disabled={locked()} trigger={<Link2 />}>
    {caption && sound && <>
      <button role="menuitem" onClick={() => apply(sound, true)}><Link2 />{t("linkCaption")}</button>
      <button role="menuitem" onClick={() => apply(sound)}><Link2 />{t("linkVoice")}</button>
    </>}
    {clip.link && <button role="menuitem" onClick={() => apply()}><Unlink />{t("unlink")}</button>}
  </Dropdown>;
}
