/** @jsxImportSource preact */
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { useApplication } from "@scenotion/ui";
import { CodeXml, Plus, SlidersHorizontal } from "lucide-preact";
import { motionSchema, type MotionObject, type MotionScene, type MotionStep, type ProjectMotion } from "../../src/motion/schema";
import { motionPrefix, motionRequirements } from "../../src/motion/project";
import { ids } from "../../src/plugins/catalog";
import { coverMotions } from "../../src/narration/cover";
import { Modal } from "../workspace/LibraryTools";
import { locked } from "../workspace/shared";
import { previewMotion, releaseMotionPreview } from "../narration/sources";
import { action, deferRefreshWhile, edit, state } from "../narration/studio";
import { t } from "../i18n/messages";
import { enabled } from "./state";
import { MotionProperties } from "./MotionProperties";
import { mediaLanguage } from "../narration/mediaLanguages";
import "./motion.css";

function primitives(): MotionObject[] {
  const objects: MotionObject[] = [];
  if (enabled(ids.three)) objects.push(
    { kind: "mesh", shape: "box", rotation: [20, -32, 0], dimensions: [1, 1, 1], roughness: .35, metalness: .1 },
    { kind: "light", type: "directional", position: [2, 4, 3], intensity: 3, color: "#ffffff" },
  );
  if (enabled(ids.math)) objects.push(
    { kind: "formula", lines: ["x^2"], fontSize: 90 },
    { kind: "axes", x: [-6, 6], y: [-3, 3], unit: 122, color: "#8ca1b6" },
    { kind: "function", fn: "sin", domain: [-6, 6], unit: 122, frequency: 1, amplitude: 1 },
    { kind: "plot", points: [[-2, -1], [0, 2], [2, -1]], unit: 120 },
    { kind: "vector", from: [0, 0], to: [2, 1], unit: 122 },
    { kind: "circle", radius: 200 },
    { kind: "matrix", values: [[1, 0], [0, 1]] },
    { kind: "array", values: [0, 1, 2, 3] },
    { kind: "fft", samples: [0, 1, 0, -1] },
  );
  if (enabled(ids.math) && enabled(ids.three)) objects.push(
    { kind: "ray", origin: [-2, .3, 0], direction: [1, 0, 0], spheres: [{ center: [0, 0, 0], radius: .7 }], bounces: 2 },
    { kind: "voxels", size: [4, 4, 4], origin: [-1, .4, .4], direction: [1, .41, .65], scale: .5, position: [-1, -1, -1] },
  );
  objects.push({ kind: "text", text: t("motion_text"), fontSize: 52, color: "#ffffff" });
  return objects;
}
function encode(scene: ProjectMotion) { return JSON.stringify(scene, null, 2); }
const unique = (kind: string, existing: object) => {
  let i = 1;
  while (kind + i in existing) i++;
  return kind + i;
};
function parse(json: string) {
  try {
    const result = motionSchema.safeParse(JSON.parse(json));
    if (!result.success) {
      const issue = result.error.issues[0];
      return { error: issue.path.join(".") + " · " + issue.message };
    }
    const missing = motionRequirements(result.data).filter(id => !enabled(id));
    if (missing.length) return { error: t("missingMotion") + " · " + missing.join(", ") };
    return { scene: result.data };
  } catch (e) { return { error: String(e) }; }
}

export default function MotionEditor({ id, startMath, close }: { id: string; startMath: boolean; close(): void }) {
  const { player, project } = useApplication();
  const [original] = useState(() => state.peek()!);
  const choices = useMemo(primitives, []);
  const first = (startMath && choices.find(o => o.kind === "formula")) || choices[0];
  const [raw, setRaw] = useState(() => encode(original.script.motionScenes?.[id] ?? {
    name: t("motionNew"), duration: 4, background: "#10182a",
    ...(!startMath && { camera: { position: [0, 0, 4] as [number, number, number], fov: 45 } }),
    objects: { [first.kind + "1"]: first },
  }));
  const { scene, error } = useMemo(() => parse(raw), [raw]);
  const [seconds, seek] = useState(0);
  const [code, toggle] = useState(false);
  const [choice, select] = useState(first.kind);
  const [target, focus] = useState("");
  const [failure, fail] = useState("");
  const [problem, report] = useState("");
  const [backend, showBackend] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null);
  const ref = motionPrefix + id;
  const used = new Set([original.script, ...Object.values(original.script.languageCuts ?? {})]
    .flatMap(cut => cut.video?.filter(c => c.source === ref).map(c => c.id) ?? [])).size;
  const inCover = coverMotions(original.script).has(ref);
  const key = scene && target in scene.objects ? target : Object.keys(scene?.objects ?? {})[0];
  const object = scene?.objects[key];

  useEffect(() => {
    player.togglePlayback(false);
    const resume = deferRefreshWhile(() => true);
    return () => { resume(); releaseMotionPreview(); };
  }, []);
  useEffect(() => {
    if (!scene) return;
    let current = true;
    const timer = setTimeout(() => {
      if (canvas.current) void previewMotion(scene, Math.min(seconds, scene.duration), canvas.current, project)
        .then(active => {
          if (current) { report(""); showBackend(active ?? ""); }
        }, e => { if (current) { report(String(e)); showBackend(""); } });
    }, 110);
    return () => { current = false; clearTimeout(timer); };
  }, [scene, seconds]);

  function change(patch: Partial<MotionScene>) {
    if (!scene) return;
    const next = encode({ ...scene, ...patch });
    const result = parse(next);
    if (!result.error) setRaw(next);
    fail(result.error ?? "");
  }
  function patch(values: Partial<MotionObject>) {
    if (scene && object) change({ objects: { ...scene.objects, [key]: { ...object, ...values } as MotionObject } });
  }
  function insert() {
    if (!scene) return;
    const next = choices.find(o => o.kind === choice)!;
    const name = unique(next.kind, scene.objects);
    const spatial = ["mesh", "light", "ray", "voxels"].includes(next.kind);
    change({ objects: { ...scene.objects, [name]: next },
      ...(!scene.camera && spatial && { camera: { position: [0, 0, 4] as [number, number, number], fov: 45 } }) });
    focus(name);
  }
  function animate() {
    if (!scene || !object) return;
    let to: MotionStep["to"];
    let from = object;
    if (object.kind === "mesh") {
      const [x, y, z] = object.rotation ?? [0, 0, 0];
      to = { rotation: [x, y + 360, z] };
    } else if (object.kind === "light") {
      to = { intensity: object.intensity };
      from = { ...object, intensity: 0 };
    } else if (object.kind === "text" || (object.kind === "formula" && object.lines.length === 1)) {
      to = { opacity: object.opacity ?? 1 };
      from = { ...object, opacity: 0 };
    } else {
      to = { progress: 1 };
      from = { ...object, progress: 0 };
    }
    const step: MotionStep = { target: key, at: 0, duration: scene.duration, ease: "smooth", to };
    change({
      objects: { ...scene.objects, [key]: from },
      steps: { ...scene.steps, [unique("step", scene.steps ?? {})]: step },
    });
  }
  function save(mode: "save" | "copy" | "remove") {
    if (mode === "remove" && !confirm(t("motionRemoveConfirm"))) return;
    void action(async () => {
      try {
        await edit(script => {
          const scenes = script.motionScenes ??= {};
          if (mode === "remove") {
            delete scenes[id];
            if (script.mediaLocales) delete script.mediaLocales[ref];
          } else if (scene) {
            const key = mode === "save" && id ? id : crypto.randomUUID();
            scenes[key] = scene;
            if (key !== id && mediaLanguage.peek()) (script.mediaLocales ??= {})[motionPrefix + key] = mediaLanguage.peek()!;
          }
        }, original);
        close();
      } catch (e) { fail(String(e)); }
    });
  }
  const canSave = !!scene && !locked();
  return <Modal title={t(id ? "motionEdit" : "motionNew")} close={close}>
    <div class="motion-author">
      <section>
        <canvas ref={canvas} aria-label={t("preview")} />
        <div class="row">
          <input type="range" aria-label={t("motionTime")} name="motionTime" min="0" max={scene?.duration ?? 1}
            step=".01" value={Math.min(seconds, scene?.duration ?? 0)} onInput={e => seek(e.currentTarget.valueAsNumber)} />
          {scene && backend && <small data-renderer={backend}>{backend}</small>}
          <output>{Math.min(seconds, scene?.duration ?? 0).toFixed(2)} / {scene?.duration ?? 0} s</output>
        </div>
        <small>{t("motionShared")} {used}{inCover && " · " + t("cvPreview")}</small>
        {id && <code>{ref}</code>}
        <small>{t("motionHint")}</small>
        {(error || failure || problem) && <div role="alert">{error || failure || problem}</div>}
      </section>
      <section>
        <div class="row">
          <button aria-pressed={!code} disabled={!scene} onClick={() => toggle(false)}><SlidersHorizontal />{t("motionParameters")}</button>
          <button aria-pressed={code} onClick={() => toggle(true)}><CodeXml />JSON</button>
        </div>
        {code || !scene || !object ?
          <textarea aria-label={t("motionJSON")} name="motionJSON" spellcheck={false} value={raw}
            onInput={e => { setRaw(e.currentTarget.value); fail(""); }} /> :
          <div class="motion-fields-edit">
            <label>{t("motionName")}<input name="motionName" maxLength={96} value={scene.name}
              onChange={e => change({ name: e.currentTarget.value })} /></label>
            <label>{t("motionDuration")}<input name="motionDuration" type="number" min=".04" max="600" step=".1"
              value={scene.duration} onChange={e => change({ duration: e.currentTarget.valueAsNumber })} /></label>
            {scene.camera && <label>{t("cameraFov")}<input name="motionFov" type="number" min="5" max="150"
              value={scene.camera.fov ?? 45} onChange={e => change({ camera: { ...scene.camera!, fov: e.currentTarget.valueAsNumber } })} /></label>}
            <div class="row">
              <select name="motionKind" aria-label={t("motionKind")} value={choice}
                onChange={e => select(e.currentTarget.value as MotionObject["kind"])}>
                {choices.map(o => <option value={o.kind}>{t("motion_" + o.kind)}</option>)}
              </select>
              <button data-add-object onClick={insert}><Plus />{t("motionObject")}</button>
            </div>
            <label>{t("motionObject")}<select name="motionTarget" value={key} onChange={e => focus(e.currentTarget.value)}>
              {Object.entries(scene.objects).map(([id, obj]) => <option value={id}>{id} · {t("motion_" + obj.kind)}</option>)}
            </select></label>
            {object.kind === "mesh" && <label>{t("motionShape")}<select name="motionShape" value={object.shape}
              onChange={e => patch({ shape: e.currentTarget.value as typeof object.shape })}>
              {["box", "sphere", "cone", "cylinder", "torus", "torusKnot", "plane", "icosahedron"].map(shape =>
                <option value={shape}>{t("motion_" + shape)}</option>)}
            </select></label>}
            {object.kind === "text" && <label>{t("motion_text")}<input name="motionLabel" maxLength={240} value={object.text}
              onChange={e => patch({ text: e.currentTarget.value })} /></label>}
            {object.kind === "formula" && <label>{t("motionLines")}<textarea name="motionLines"
              value={object.lines.join("\n")} onChange={e => patch({ lines: e.currentTarget.value.split("\n") })} /></label>}
            <label>{t("motion_color")}<input name="motionColor" type="color" value={object.color ?? "#62ded3"}
              onInput={e => patch({ color: e.currentTarget.value })} /></label>
            <div class="row">
              {(["mesh", "light", "ray", "voxels"].includes(object.kind) ? ["X", "Y", "Z"] : ["X", "Y"]).map((axis, i) => <label>{axis}<input type="number" name={"motion" + axis}
                step=".1" value={object.position?.[i] ?? 0} onChange={e => {
                  const position: [number, number, number] = [...object.position ?? [0, 0, 0]];
                  position[i] = e.currentTarget.valueAsNumber;
                  patch({ position });
                }} /></label>)}
            </div>
            {object.kind !== "light" && <label>{t("motion_scale")}<input name="motionScale" type="number" min=".001" max="100"
              step=".1" value={object.scale ?? 1} onChange={e => patch({ scale: e.currentTarget.valueAsNumber })} /></label>}
            {object.kind === "mesh" && <div class="row">
              {["X", "Y", "Z"].map((axis, i) => <label>{axis}°<input type="number" name={"rotation" + axis}
                value={object.rotation?.[i] ?? 0} onChange={e => {
                  const rotation: [number, number, number] = [...object.rotation ?? [0, 0, 0]];
                  rotation[i] = e.currentTarget.valueAsNumber;
                  patch({ rotation });
                }} /></label>)}
            </div>}
            <MotionProperties key={key} scene={scene} target={key} change={change} invalid={fail} />
            <div class="row">
              <button onClick={animate} disabled={Object.values(scene.steps ?? {}).some(s => s.target === key)}>
                <Plus />{t("motionStep")}</button>
              <button disabled={Object.keys(scene.objects).length < 2} onClick={() => {
                const objects = { ...scene.objects };
                delete objects[key];
                change({ objects, steps: Object.fromEntries(Object.entries(scene.steps ?? {}).filter(([, s]) => s.target !== key)) });
              }}>{t("motionDropObject")}</button>
            </div>
          </div>}
      </section>
    </div>
    <footer>
      {id && <button class="danger" disabled={locked() || !!used || inCover} onClick={() => save("remove")}>{t("motionRemove")}</button>}
      <div class="grow" />
      <button onClick={close}>{t("cancel")}</button>
      {id && <button disabled={!canSave} onClick={() => save("copy")}>{t("motionCopy")}</button>}
      <button class="primary" data-save-motion disabled={!canSave} onClick={() => save("save")}>{t("save")}</button>
    </footer>
  </Modal>;
}
