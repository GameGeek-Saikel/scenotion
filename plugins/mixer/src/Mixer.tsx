/** @jsxImportSource preact */
import type { Mix, MixerProps } from "../../../src/plugins/sdk";
import { host } from "./editor";
import { VOICE_LANE } from "../../../src/narration/lanes";
import { useEffect, useLayoutEffect, useMemo, useState, useRef } from "preact/hooks";
import { BookmarkPlus, RotateCcw } from "lucide-preact";
import { effectOrder, channel, trackChannels, type Channel } from "../../../src/narration/mixer";
import { targetFor } from "../../../src/narration/loudness";
import { applyPreset, sections, type Preset, type Section } from "../../../src/narration/presets";
import { ChannelMeter, label } from "./MixerControls";
import { EffectWindow } from "./MixerEffects";
import { EffectList } from "../../../editor/workspace/EffectList";
import "./mixer.css";

const {
  engine, mixOf, action, phase, busy, changeMix, current, error, progress, pendingMix,
  mixError, saveMix, trackLocked, presetsUrl, readJson, mixerMute, showInspector,
} = host;
const blank = channel();
const rowAt = (mix: Mix, i: number) => i === VOICE_LANE ? mix.voice : mix.tracks[i];

function summary(kind: Section, c: Channel) {
  switch (kind) {
    case "deEss":
      return (c.frequency / 1000).toFixed(2) + " kHz · " + c.amount + "%";
    case "eq":
      return (
        c.bands.filter((b) => b.on).length + " / " + c.bands.length + " · " + c.trim + " dB"
      );
    case "dynamics":
      return c.compressor
        ? c.threshold + " dB · " + c.ratio + "∶1"
        : [c.gate && label("gate"), c.limiter && label("limiter")].filter(Boolean).join(" · ");
    case "normalize":
      return targetFor(current()?.settings) + " LUFS";
    case "pan":
      return (
        (c.pan ? (c.pan < 0 ? "L " : "R ") + Math.abs(c.pan) : "C") + " · " + c.width + "%"
      );
  }
}

export function Mixer({ lane, channel: c, locked: sealed, change }: MixerProps) {
  const track = current()!;
  const pending = pendingMix.value;
  const mix = useMemo(() => ({ ...mixOf(track), ...pending }), [track, pending]);
  const sourceChannels = trackChannels(rowAt(mix, lane), track.settings?.channels);
  const order = effectOrder(c);
  const [opened, show] = useState<{ kind: Section; before: Channel; lane: number } | null>(null);
  const editor = !sealed && opened?.lane === lane && order.includes(opened.kind) ? opened : null;
  const kind = editor?.kind;
  const close = () => {
    setListen(false);
    show(null);
  };
  const [listen, setListen] = useState(false);
  const [library, setLibrary] = useState<Preset[]>([]);
  const [preferred, setPreferred] = useState<Record<string, string>>({});
  function rememberPreset({ type, name }: Preset) {
    setPreferred((previous) => ({ ...previous, [lane + ":" + type]: name }));
  }
  const [notice, setNotice] = useState("");
  const visible = showInspector.value;
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(presetsUrl, { signal: controller.signal })
      .then((r) => readJson<Preset[]>(r))
      .then(setLibrary)
      .catch((e) => {
        if (!controller.signal.aborted) error.value = String(e);
      });
    return () => controller.abort();
  }, []);
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
    setListen(false);
    setNotice("");
  }, [lane]);
  useLayoutEffect(() => {
    if (opened && !editor) {
      show(null);
      setListen(false);
    }
  }, [opened, editor]);
  useLayoutEffect(() => {
    if (!visible) {
      setListen(false);
    }
    engine.configure(
      mix,
      visible && listen && kind === "deEss" && c.deEss && !c.bypass ? lane : -2,
      visible &&
        listen &&
        kind === "dynamics" &&
        c.sidechain !== undefined &&
        c.dynamics &&
        !c.bypass
        ? lane
        : -2,
    );
  }, [mix, listen, kind, lane, visible]);
  useLayoutEffect(
    () => () => {
      const saved = current();
      if (saved) engine.configure({ ...mixOf(saved), ...pendingMix.peek() });
      saveMix();
    },
    [],
  );
  const update = (change: Partial<Mix>) => {
    changeMix(change);
    setNotice("");
  };
  useLayoutEffect(() => {
    mixerMute.value = {
      muted: (index) => !!rowAt(mix, index)?.disabled,
      toggle: (index) => {
        if (trackLocked("audio", index)) return;
        const row = rowAt(mix, index);
        const next = { ...row, disabled: !row.disabled };
        update(index === VOICE_LANE
          ? { voice: next }
          : { tracks: mix.tracks.map((a, i) => i === index ? next : a) });
      },
    };
    return () => {
      mixerMute.value = null;
    };
  }, [mix]);
  const patch = (p: Partial<Channel>) => {
    if (trackLocked("audio", lane)) return;
    const next = { ...c, order, ...p };
    if (
      next.bypass ||
      (kind === "dynamics" ? !next.dynamics || next.sidechain === undefined : !next.deEss)
    )
      setListen(false);
    change(next);
    setNotice("");
  };
  const notifyPreset = (message: string) => {
    if (editor) setNotice(message);
    else progress.value = message;
  };
  const savePreset = async (type: Preset["type"]) => {
    const name = prompt(label("name"))?.trim();
    if (!name) return;
    if (library.some((p) => p.name === name && p.type === type) && !confirm(label("replace")))
      return;
    const list = await readJson<Preset[]>(
      await fetch(presetsUrl, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, type, mix: c }),
      }),
    );
    setLibrary(list);
    rememberPreset({ type, name, mix: c });
    notifyPreset(label("saved") + " · " + name);
  };
  function presets(type: Preset["type"]) {
    const options: Preset[] = [
      { type, name: label("vo"), mix: channel(true) },
      ...library.filter((p) => p.type === type),
    ];
    const title = label(type) + " · " + label("library");
    const keys = type === "chain" ? Object.values(sections).flat() : sections[type];
    // Chain presets preserve the track fader and can omit the default effect order.
    const signature = (mix: Channel) => JSON.stringify([
      ...(type === "chain" ? [!!mix.bypass, effectOrder(mix)] : []),
      ...keys.map((key) => mix[key]),
    ]);
    const currentSettings = signature(c);
    const matches = (p: Preset) => signature(p.mix) === currentSettings;
    const name = preferred[lane + ":" + type];
    const selected = options.find((p) => p.name === name && matches(p)) ?? options.find(matches);
    return (
      <div class="mx-presets">
        <select
          class="mx-library"
          aria-label={title}
          title={selected?.name ?? title}
          value={selected ? String(options.indexOf(selected)) : ""}
          onChange={(e) => {
            const preset = options[+e.currentTarget.value];
            rememberPreset(preset);
            patch({
              ...applyPreset(c, preset),
              order: type === "chain" ? effectOrder(preset.mix) : order,
            });
            notifyPreset(label("applied") + " · " + preset.name);
          }}
        >
          <option value="" disabled>
            {type === "chain" ? label("chain") : label("library")}
          </option>
          {options.map((p, i) => (
            <option key={i} value={i}>
              {p.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          class="icon"
          title={label("saveAs") + " · " + label(type)}
          onClick={() => void action(() => savePreset(type))}
        >
          <BookmarkPlus />
        </button>
        <button
          type="button"
          class="icon"
          title={label("reset") + " · " + label(type)}
          onClick={() =>
            patch({
              ...applyPreset(c, { type, name: "", mix: blank }),
              order: type === "chain" ? [] : order,
            })
          }
        >
          <RotateCcw />
        </button>
      </div>
    );
  }
  return (
    <>
      <div class="mixer" data-lane={lane} aria-label={label("mixer")} aria-busy={!!pending}>
        <fieldset disabled={sealed || busy.value || phase.value !== "idle"} key={lane}>
          <ChannelMeter lane={lane} db={c.db} change={(db) => patch({ db })} />
          <div class="mx-scroll" ref={scroll}>
            {presets("chain")}
            <EffectList
              sourceChannels={sourceChannels}
              items={order.map((kind) => {
                const enabled = kind === "pan" ? c.panEnabled !== false : c[kind];
                return {
                  key: kind,
                  kind,
                  c,
                  enabled,
                  active: enabled && !c.bypass,
                };
              })}
              library={library}
              summary={summary}
              bypass={c.bypass}
              toggleBypass={() => patch({ bypass: !c.bypass })}
              toggleEffect={(kind, enabled) =>
                patch({ [kind === "pan" ? "panEnabled" : kind]: enabled })
              }
              add={(k, preset) => {
                if (preset) rememberPreset(preset);
                patch({
                  ...applyPreset(c, preset ?? { type: k, name: "", mix: blank }),
                  order: [...order, k],
                  [k === "pan" ? "panEnabled" : k]: true,
                });
              }}
              move={(from, to) => {
                const next = order.slice();
                next.splice(to, 0, ...next.splice(from, 1));
                patch({ order: next });
              }}
              remove={(i) =>
                patch({
                  ...applyPreset(c, { type: order[i], name: "", mix: blank }),
                  order: order.filter((_, j) => j !== i),
                })
              }
              edit={(i) => {
                if (editor?.kind === order[i]) return;
                setListen(false);
                setNotice("");
                show({ kind: order[i], before: c, lane });
              }}
            />
          </div>
        </fieldset>
        {mixError.value && (
          <div class="mx-save-error" role="alert">
            <small class="danger">{mixError.value}</small>
            <button type="button" onClick={saveMix}>
              {label("retry")}
            </button>
          </div>
        )}
      </div>
      {editor && (
        <EffectWindow
          key={editor.kind}
          sourceChannels={sourceChannels}
          kind={editor.kind}
          lane={lane}
          c={c}
          patch={patch}
          listen={listen}
          setListen={setListen}
          presets={presets(editor.kind)}
          notice={notice}
          close={close}
          restore={
            sections[editor.kind].every(
              (key) => JSON.stringify(c[key]) === JSON.stringify(editor.before[key]),
            )
              ? undefined
              : () => {
                  setListen(false);
                  patch(applyPreset(c, { type: editor.kind, name: "", mix: editor.before }));
                }
          }
        />
      )}
    </>
  );
}
