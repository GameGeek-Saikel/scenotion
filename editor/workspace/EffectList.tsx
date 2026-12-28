/** @jsxImportSource preact */
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { ChevronDown, GripVertical, Plus, Power, PowerOff, Trash2 } from "lucide-preact";
import type { AudioChannels, Channel } from "../../src/narration/mixer";
import { sections, type Section, type Preset } from "../../src/narration/presets";
import { label } from "../../plugins/mixer/src/MixerControls";
import { EffectThumbnail } from "../../plugins/mixer/src/MixerEffects";
import { Dropdown } from "./Controls";
import { EffectPreview } from "./EffectPreview";

const types = Object.keys(sections) as Section[];

export function EffectList({
  items,
  sourceChannels,
  library,
  summary,
  bypass,
  toggleBypass,
  toggleEffect,
  add,
  move,
  remove,
  edit,
}: {
  items: { key: string; kind: Section; c: Channel; enabled: boolean; active: boolean }[];
  sourceChannels: AudioChannels;
  library: Preset[];
  summary: (kind: Section, c: Channel) => string;
  bypass: boolean;
  toggleBypass: () => void;
  toggleEffect: (kind: Section, enabled: boolean) => void;
  add: (kind: Section, preset?: Preset) => void;
  move: (from: number, to: number) => void;
  remove: (index: number) => void;
  edit: (index: number) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const previous = useRef(items.length);
  const [drag, setDrag] = useState(-1);
  const [over, setOver] = useState(-1);
  useLayoutEffect(() => {
    if (items.length > previous.current)
      list.current?.lastElementChild?.scrollIntoView({ block: "nearest" });
    previous.current = items.length;
  }, [items.length]);
  const available = types.filter((k) => !items.some((item) => item.kind === k));
  const presets = library.filter(
    (preset): preset is Preset & { type: Section } =>
      preset.type !== "chain" && available.includes(preset.type),
  );
  function option(kind: Section, preset?: Preset) {
    const name = preset?.name ?? label(kind);
    const description = preset
      ? [label(kind), summary(kind, preset.mix)].filter(Boolean).join(" · ")
      : label(kind + "Description");
    return (
      <button
        key={preset ? kind + ":" + name : kind}
        type="button"
        role="menuitem"
        data-tip={name + "\n" + description}
        tabIndex={-1}
        data-add={preset ? undefined : kind}
        data-preset={preset?.name}
        onClick={() => add(kind, preset)}
      >
        <span
          class={preset ? "mx-art mx-live-art" : "mx-art"}
          data-preview={kind}
          aria-hidden="true"
        >
          {preset ? (
            <EffectThumbnail kind={kind} c={preset.mix} sourceChannels={sourceChannels} />
          ) : (
            <EffectPreview kind={kind} />
          )}
        </span>
        <span class="mx-option-copy">
          <strong>{name}</strong>
        </span>
        <Plus aria-hidden="true" />
      </button>
    );
  }
  return (
    <div class="mx-list" ref={list}>
      <div class="mx-list-title">
        <strong>{label("list")}</strong>
        {(items.length > 0 || bypass) && (
          <button type="button" class="mx-bypass" data-bypassed={bypass} onClick={toggleBypass}>
            {label(bypass ? "enableEffects" : "disableEffects")}
          </button>
        )}
        <Dropdown
          name="mx-add"
          label={label("add")}
          role="menu"
          align="end"
          buttonClass={items.length ? "icon" : "mx-empty"}
          disabled={!available.length}
          trigger={
            <>
              <Plus />
              {!items.length && (
                <>
                  <span>{label("add")}</span>
                  <ChevronDown />
                </>
              )}
            </>
          }
        >
          <div class="mx-option-group" role="group" aria-label={label("builtin")}>
            <div class="mx-group-title" aria-hidden="true">
              {label("builtin")}
            </div>
            {available.map((kind) => option(kind))}
          </div>
          {presets.length > 0 && (
            <div class="mx-option-group" role="group" aria-label={label("savedPresets")}>
              <div class="mx-group-title" aria-hidden="true">
                {label("savedPresets")}
              </div>
              {presets.map((preset) => option(preset.type, preset))}
            </div>
          )}
        </Dropdown>
      </div>
      {items.map(({ key, kind, c, enabled, active }, i) => (
        <div
          key={key}
          class="mx-unit mx-heading"
          data-effect={kind}
          data-enabled={active}
          data-drop={over === i && drag !== i ? (drag < i ? "below" : "above") : undefined}
          onDragOver={(e) => {
            if (drag < 0) return;
            e.preventDefault();
            setOver(i);
          }}
          onDrop={(e) => {
            if (drag < 0) return;
            e.preventDefault();
            if (i !== drag) move(drag, i);
            setDrag(-1);
            setOver(-1);
          }}
        >
          <button
            type="button"
            class="icon mx-grip"
            draggable
            title={label("reorder")}
            onDragStart={(e) => {
              e.dataTransfer!.setData("application/x-scenotion-effect", key);
              e.dataTransfer!.effectAllowed = "move";
              setDrag(i);
            }}
            onDragEnd={() => {
              setDrag(-1);
              setOver(-1);
            }}
            onKeyDown={(e) => {
              const next = i + (e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0);
              if (next !== i) {
                e.preventDefault();
                if (next >= 0 && next < items.length) move(i, next);
              }
            }}
          >
            <GripVertical />
          </button>
          <button type="button" class="mx-edit" aria-haspopup="dialog" onClick={() => edit(i)}>
            <span class="mx-art mx-live-art" data-preview={kind} aria-hidden="true">
              <EffectThumbnail c={c} kind={kind} sourceChannels={sourceChannels} />
            </span>
            <span class="mx-effect-copy">
              {label(kind)}
              <small>{active ? summary(kind, c) : label("effectDisabled")}</small>
            </span>
          </button>
          <button
            type="button"
            class="icon mx-power"
            data-on={enabled}
            title={label(enabled ? "disableEffect" : "enableEffect") + " · " + label(kind)}
            onClick={() => toggleEffect(kind, !enabled)}
          >
            {enabled ? <Power aria-hidden="true" /> : <PowerOff aria-hidden="true" />}
          </button>
          <button
            type="button"
            class="icon mx-remove"
            title={label("remove") + " · " + label(kind)}
            onClick={() => remove(i)}
          >
            <Trash2 />
          </button>
        </div>
      ))}
    </div>
  );
}
