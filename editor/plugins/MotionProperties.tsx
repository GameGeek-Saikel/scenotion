/** @jsxImportSource preact */
import type { MotionObject, MotionScene, MotionStep } from "../../src/motion/schema";
import { t } from "../i18n/messages";

const choices: Record<string, string[]> = {
  type: ["ambient", "directional", "point"],
  fn: ["sin", "cos", "exp", "polynomial"],
  ease: ["linear", "smooth", "in", "out", "hold"],
};
type Field = number | string | boolean | unknown[];
type Values = Record<string, Field>;

function fieldsFor(object: MotionObject): Values {
  const progress = { progress: 1 };
  const stroke = { ...progress, stroke: 5 };
  const font = { fontSize: 42 };
  const values: Values = {};
  switch (object.kind) {
    case "mesh": return { dimensions: [1, 1, 1], roughness: .36, metalness: .12, wireframe: false };
    case "light": return { type: object.type, intensity: object.intensity };
    case "text": return { fontSize: 52 };
    case "formula": return { fontSize: 72, ...progress };
    case "axes": return { x: object.x, y: object.y, unit: object.unit, grid: true, stroke: 2, ...progress };
    case "plot": return { points: object.points, unit: object.unit, closed: false, ...stroke };
    case "function":
      if (object.fn === "polynomial") values.coefficients = object.coefficients!;
      return { fn: object.fn, ...values, domain: object.domain, unit: object.unit,
        frequency: 1, amplitude: 1, phase: 0, ...stroke };
    case "vector": return { from: [0, 0], to: object.to, unit: object.unit, ...stroke };
    case "circle": return { radius: object.radius, ...stroke };
    case "matrix": case "array": return { values: object.values, ...font, ...progress };
    case "fft": return { samples: object.samples, ...progress };
    case "ray": return { origin: object.origin, direction: object.direction, spheres: object.spheres,
      bounces: 4, length: 5, ...progress };
    case "voxels": return { origin: object.origin, direction: object.direction, size: object.size, ...progress };
  }
}

function FieldInput({ name, value, update, invalid }: {
  name: string; value: Field; update(v: Field): void; invalid(message: string): void;
}) {
  const label = t("motionParam_" + name);
  const attr = { name: "param_" + name, "aria-label": label };
  if (Array.isArray(value)) {
    if (["values", "coefficients", "samples", "points", "spheres"].includes(name)) {
      return <label>{label}<textarea {...attr} rows={2} spellcheck={false} value={JSON.stringify(value)}
        onChange={e => {
          try { update(JSON.parse(e.currentTarget.value)); }
          catch { invalid(t("motionInvalidData")); }
        }} /></label>;
    }
    return <label>{label}<span class="motion-vector">{value.map((n, i) =>
      <input type="number" step="any" name={attr.name + i} aria-label={label + " " + (i + 1)} value={String(n)}
        onChange={e => update(value.map((v, j) => j === i ? e.currentTarget.valueAsNumber : v))} />
    )}</span></label>;
  }
  if (typeof value === "boolean") return <label>{label}<input {...attr} type="checkbox" checked={value}
    onChange={e => update(e.currentTarget.checked)} /></label>;
  if (typeof value === "number") return <label>{label}<input {...attr} type="number" step="any" value={value}
    onChange={e => update(e.currentTarget.valueAsNumber)} /></label>;
  if (name === "color") return <label>{label}<input {...attr} type="color" value={value}
    onInput={e => update(e.currentTarget.value)} /></label>;
  return <label>{label}<select {...attr} value={value} onChange={e => update(e.currentTarget.value)}>
    {choices[name].map(item => <option value={item}>{t("motionChoice_" + item)}</option>)}
  </select></label>;
}

export function MotionProperties({ scene, target, change, invalid }: {
  scene: MotionScene; target: string; change(patch: Partial<MotionScene>): void; invalid(message: string): void;
}) {
  const object = scene.objects[target];
  const base = object.kind === "light" ? {} : { opacity: 1 };
  const defaults = { ...fieldsFor(object), ...base };
  const steps = Object.entries(scene.steps ?? {}).filter(([, s]) => s.target === target || s.target === "camera");
  function patch(id: string, step: MotionStep) { change({ steps: { ...scene.steps, [id]: step } }); }
  return <>
    <details>
      <summary>{t("motionDetails")}</summary>
      {scene.camera && (["position", "lookAt"] as const).map(name =>
        <FieldInput name={name === "position" ? "cameraPosition" : name} value={scene.camera![name] ?? [0, 0, 0]}
          invalid={invalid} update={v => change({ camera: { ...scene.camera!, [name]: v } })} />)}
      {Object.entries(defaults).map(([name, fallback]) =>
        <FieldInput key={name} name={name} value={Reflect.get(object, name) ?? fallback} invalid={invalid}
          update={v => {
            const next = { ...object, [name]: v };
            if (next.kind === "function" && next.fn === "polynomial") next.coefficients ??= [0, 0, 1];
            change({ objects: { ...scene.objects, [target]: next } });
          }} />)}
    </details>
    {steps.map(([id, step]) => <details key={id}>
      <summary>{t("motionStep")} · {id} → {step.target}</summary>
      {(["at", "duration", "ease"] as const).map(name =>
        <FieldInput name={name} value={step[name] ?? "linear"} invalid={invalid}
          update={v => patch(id, { ...step, [name]: v })} />)}
      {Object.entries(step.to).map(([name, value]) =>
        <FieldInput name={name} value={value} invalid={invalid}
          update={v => patch(id, { ...step, to: { ...step.to, [name]: v } })} />)}
      <button onClick={() => {
        const next = { ...scene.steps };
        delete next[id];
        change({ steps: next });
      }}>{t("remove")} · {id}</button>
    </details>)}
  </>;
}
