/** @jsxImportSource preact */
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { ClipboardPaste, ChevronDown, X } from "lucide-preact";
import { audioAttributes, videoAttributes, type Attribute } from "../../src/narration/clipAttributes";
import { laneSpan } from "../../src/narration/clipClipboard";
import type { VideoClip } from "../../src/narration/video";
import { t } from "../i18n/messages";
import { current, state, trackLocked } from "../narration/studio";
import { runCommand } from "../plugins/extensions";
import { dismissBackdrop, Dropdown } from "./Controls";
import { keyLabel } from "./keymap";
import { activeAudioLane, activeVideoLane, locked } from "./shared";
import { clipboard, pasteRequest, useClipClipboard } from "./useClipClipboard";

export function ClipboardTools({ video, inline }: { video: VideoClip[]; inline?: boolean }) {
  const commands = useClipClipboard(video);
  const available = !!clipboard.value && clipboard.value.project === state.value?.script.project;
  const items = (Object.keys(commands) as (keyof typeof commands)[]).map(name => (
    <button key={name} role="menuitem" data-command={name}
      disabled={!available && name !== "copyClips" && name !== "cutClips"} onClick={() => runCommand(name, commands[name])}>
      {t(name)}<kbd>{keyLabel(name)}</kbd>
    </button>
  ));
  if (inline) return <>{items}</>;
  return <Dropdown name="clip-menu" label={t("clipClipboard")} role="menu" disabled={locked()}
    trigger={<><ClipboardPaste /><ChevronDown /></>}>
    {items}
  </Dropdown>;
}

type Request = NonNullable<typeof pasteRequest.value>;

function LaneSelect({ kind, request }: { kind: "video" | "audio"; request: Request }) {
  const track = current()!;
  const video = kind === "video";
  const span = laneSpan(request.source.items, video ? "video" : "original");
  if (!span.count) return null;
  const total = video ? track.videoCount : track.audioCount;
  const active = video ? activeVideoLane.value : activeAudioLane.value;
  const prefix = video ? "V" : "A";
  const choices = Array.from({ length: Math.max(0, total - span.count + 1) }, (_, i) => i);
  const blocked = (i: number) => request.source.items.some(item =>
    item.key.startsWith(video ? "video:" : "original:") && trackLocked(kind, i + item.lane - span.first));
  const selected = [active, span.first, ...choices].find(i => choices.includes(i) && !blocked(i));
  return <label>{t(video ? "videoTrack" : "audioTrack")}
    <select required name={kind} defaultValue={selected === undefined ? "" : String(selected)}>
      {selected === undefined && <option value="">{t("pasteNoTrack")}</option>}
      {choices.map(i => <option key={i} value={i} disabled={blocked(i)}>
        {prefix}{i + 1}{span.count > 1 ? " – " + prefix + (i + span.count) : ""}
        {blocked(i) ? " · " + t("pasteLocked") : ""}
      </option>)}
    </select>
  </label>;
}

export function PasteDialog() {
  const request = pasteRequest.value;
  return request && <Options request={request} />;
}

function Options({ request }: { request: Request }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => { ref.current!.showModal(); }, []);
  const { source, targets } = request;
  const attributes = request.kind === "attributes";
  const hasMedia = source.pictures.length > 0 || source.sounds.length > 0;
  const hasVoice = source.captions?.some(c => Object.values(c.timing).some(t => t.voice));
  const video = source.pictures.length === 1 && [...targets].some(key => key.startsWith("video:"));
  const audio = source.sounds.length && [...targets].some(key => key.startsWith("original:"));
  const [fields, setFields] = useState(new Set<Attribute>(video ? ["transform", "attributeKeys"] : audio ? ["gain"] : []));
  function field(key: Attribute) {
    return <label key={key}><input type="checkbox" name={key} checked={fields.has(key)}
      onChange={e => {
        const next = new Set(fields);
        if (e.currentTarget.checked) next.add(key);
        else next.delete(key);
        setFields(next);
      }} />{t(key)}</label>;
  }
  const close = () => ref.current?.close();
  return <dialog class="paste-options" ref={ref} aria-labelledby="paste-heading" onClick={dismissBackdrop}
    onClose={() => { pasteRequest.value = null; }}>
    <header><h2 id="paste-heading">{t(attributes ? "pasteAttributes" : "pasteTo")}</h2>
      <button class="icon" aria-label={t("close")} onClick={close}><X /></button>
    </header>
    <form onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const lane = (kind: string) => data.has(kind) ? Number(data.get(kind)) : undefined;
      close();
      request.apply({ linkVoice: data.has("linkVoice"), insert: data.get("mode") === "insert", videoLane: lane("video"), audioLane: lane("audio") },
        fields, Number(data.get("stream") ?? 0));
    }}>
      {attributes ? <>
        <p>{t(video || audio ? "attributeHint" : "attributeSelection")}</p>
        {video && <fieldset><legend>{t("video")}</legend>
          {videoAttributes.map(field)}{field("attributeKeys")}
        </fieldset>}
        {!!audio && <fieldset><legend>{t("audio")}</legend>
          {source.sounds.length > 1 && <label>{t("attributeSource")}
            <select name="stream">{source.sounds.map((c, i) =>
              <option key={c.id} value={i}>A{(c.lane ?? 0) + 1} · {t("gain")} {c.gainDb ?? 0}</option>)}</select>
          </label>}
          {audioAttributes.map(field)}
        </fieldset>}
      </> : <>
        {hasMedia && <p>{t("pasteTrackHint")}</p>}
        {!!source.captions?.length && <p>{t("pasteCaptionHint")}</p>}
        {hasVoice && <label><input name="linkVoice" type="checkbox" />{t("pasteLinkVoice")}</label>}
        <LaneSelect kind="video" request={request} />
        <LaneSelect kind="audio" request={request} />
        {hasMedia && <label>{t("pasteMethod")}<select name="mode">
          <option value="insert">{t("insertEdit")}</option>
          <option value="overwrite">{t("overwriteEdit")}</option>
        </select></label>}
      </>}
      <footer>
        <button type="button" onClick={close}>{t("cancel")}</button>
        <button type="submit" class="primary" disabled={locked() || (attributes && ![...fields].some(f => f !== "attributeKeys"))}>
          {t("pasteConfirm")}
        </button>
      </footer>
    </form>
  </dialog>;
}
