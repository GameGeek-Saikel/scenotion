import {
  AmbientLight, BoxGeometry, BufferGeometry, ConeGeometry, CylinderGeometry, DirectionalLight,
  DoubleSide, EdgesGeometry, Group, IcosahedronGeometry, LineBasicMaterial, LineSegments, MathUtils,
  Mesh, MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry, PointLight,
  Scene, SphereGeometry, TorusGeometry, TorusKnotGeometry, Vector3, type Object3D,
} from "three/webgpu";
import { ThreeStage, disposeMeshes } from "./ThreeStage";
import type { MotionScene, MotionObject } from "../../../../src/motion/schema";
import type { MotionFrame, ReadFrame } from "../../../../src/motion/animation";
import type { rayTrace, voxelTrace } from "../../../math/src/core/algorithms";

type Traces = { rayTrace: typeof rayTrace; voxelTrace: typeof voxelTrace };
type MeshSpec = Extract<MotionObject, { kind: "mesh" }>;

export function geometry(shape: MeshSpec["shape"]): BufferGeometry {
  switch (shape) {
    case "box": return new BoxGeometry();
    case "sphere": return new SphereGeometry(.5, 48, 32);
    case "cone": return new ConeGeometry(.5, 1, 48);
    case "cylinder": return new CylinderGeometry(.5, .5, 1, 48);
    case "torus": return new TorusGeometry(.37, .13, 24, 80);
    case "torusKnot": return new TorusKnotGeometry(.33, .105, 144, 20);
    case "plane": return new PlaneGeometry();
    case "icosahedron": return new IcosahedronGeometry(.5);
  }
}

function segment(a: Vector3, b: Vector3, color: number, radius: number) {
  const delta = b.clone().sub(a);
  const tube = new Mesh(new CylinderGeometry(radius, radius, 1, 10), new MeshBasicMaterial({ color }));
  tube.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), delta.clone().normalize());
  const reveal = (p: number) => {
    tube.visible = p > 0;
    tube.scale.y = delta.length() * p;
    tube.position.copy(a).addScaledVector(delta, p / 2);
  };
  return { tube, reveal };
}

function traceLayer(spec: Extract<MotionObject, { kind: "ray" | "voxels" }>, traces: Traces) {
  const group = new Group();
  const surface = new MeshStandardMaterial({ transparent: true, roughness: .42 });
  const extra = new Set<{ dispose(): void }>([surface]);
  let advance: (progress: number) => void;
  if (spec.kind === "ray") {
    for (const s of spec.spheres) {
      const ball = new Mesh(new SphereGeometry(s.radius, 48, 24), surface);
      ball.position.set(...s.center);
      group.add(ball);
    }
    const steps = traces.rayTrace(spec.origin, spec.direction, spec.spheres, spec.bounces);
    const paths = steps.map(({ origin, direction, hit }) => {
      const start = new Vector3(...origin);
      const end = hit ? new Vector3(...hit.point) :
        start.clone().addScaledVector(new Vector3(...direction), spec.length ?? 5);
      const path = segment(start, end, 0xffc065, .022);
      group.add(path.tube);
      const normal = hit && segment(end, end.clone().addScaledVector(new Vector3(...hit.normal), .7), 0xffffff, .012);
      if (normal) group.add(normal.tube);
      return (p: number) => { path.reveal(p); normal?.reveal(p === 1 ? 1 : 0); };
    });
    advance = p => paths.forEach((reveal, i) => reveal(MathUtils.clamp(p * paths.length - i, 0, 1)));
  } else {
    const steps = traces.voxelTrace(spec.origin, spec.direction, spec.size);
    const box = new BoxGeometry(...spec.size);
    const bounds = new LineSegments(new EdgesGeometry(box), new LineBasicMaterial({ color: 0x91adc2 }));
    box.dispose();
    bounds.position.set(...spec.size).multiplyScalar(.5);
    group.add(bounds);
    const cube = new BoxGeometry(.91, .91, .91);
    const cursor = new MeshStandardMaterial({ color: 0xffb252 });
    const cells = steps.map(({ cell }) => {
      const mesh = new Mesh(cube, surface);
      mesh.position.set(...cell).addScalar(.5);
      group.add(mesh);
      return mesh;
    });
    const start = new Vector3(...spec.origin);
    const dir = new Vector3(...spec.direction).normalize();
    const path = segment(start, start.clone().addScaledVector(dir, steps[steps.length - 1]?.exit ?? 0), 0xffffff, .028);
    group.add(path.tube);
    advance = p => {
      const distance = p * (steps[steps.length - 1]?.exit ?? 0);
      path.reveal(steps.length ? p : 0);
      cells.forEach((mesh, i) => {
        mesh.visible = steps[i].enter <= distance;
        mesh.material = steps[i].exit > distance ? cursor : surface;
      });
    };
    extra.add(cube);
    extra.add(cursor);
  }
  const accents = new Set<LineBasicMaterial | MeshBasicMaterial | MeshStandardMaterial>();
  group.traverse(child => {
    if ((child instanceof Mesh || child instanceof LineSegments) && child.material !== surface)
      accents.add(child.material);
  });
  for (const item of extra) if (item instanceof MeshStandardMaterial && item !== surface) accents.add(item);
  return { root: group, extra, update(frame: MotionFrame) {
    for (const material of accents) {
      material.transparent = frame.opacity < 1;
      material.opacity = frame.opacity;
    }
    surface.color.set(frame.color);
    surface.opacity = frame.opacity * (spec.kind === "ray" ? 1 : .64);
    advance(frame.progress);
  } };
}

export function spatialLayer(spec: MotionScene, frame: ReadFrame, time: () => number, traces?: Traces) {
  const scene = new Scene();
  const camera = new PerspectiveCamera(45, 16 / 9, .01, 100000);
  const updates: (() => void)[] = [];
  const extra = new Set<{ dispose(): void }>();
  if (!Object.values(spec.objects).some(o => o.kind === "light")) {
    const key = new DirectionalLight(0xfff1e1, 2.4);
    key.position.set(3, 5, 4);
    const rim = new DirectionalLight(0x92aaff, 3);
    rim.position.set(-3, 1, -3);
    scene.add(key, rim, new AmbientLight(0xffffff, .75));
  }
  for (const [id, obj] of Object.entries(spec.objects)) {
    let root: Object3D;
    let update: (f: MotionFrame) => void;
    if (obj.kind === "mesh") {
      const material = new MeshStandardMaterial({
        metalness: obj.metalness ?? .12, roughness: obj.roughness ?? .36, wireframe: obj.wireframe, side: DoubleSide,
      });
      root = new Mesh(geometry(obj.shape), material);
      update = f => {
        material.color.set(f.color);
        material.opacity = f.opacity;
        material.transparent = f.opacity < 1;
        root.rotation.set(...(f.rotation.map(MathUtils.degToRad) as [number, number, number]));
        if (obj.dimensions) root.scale.multiply(new Vector3(...obj.dimensions));
      };
    } else if (obj.kind === "light") {
      const light = obj.type === "ambient" ? new AmbientLight() :
        obj.type === "point" ? new PointLight() : new DirectionalLight();
      root = light;
      update = f => { light.color.set(f.color); light.intensity = f.intensity; };
    } else if ((obj.kind === "ray" || obj.kind === "voxels") && traces) {
      const trace = traceLayer(obj, traces);
      ({ root, update } = trace);
      for (const resource of trace.extra) extra.add(resource);
    } else continue;
    scene.add(root);
    updates.push(() => {
      const f = frame(id);
      root.visible = f.opacity > 0;
      root.position.set(...f.position);
      root.scale.setScalar(f.scale);
      update(f);
    });
  }
  return new ThreeStage({
    size: [1920, 1080], scene, camera, seconds: time,
    update: () => {
      const f = frame("camera");
      camera.position.set(...f.position);
      camera.lookAt(...f.lookAt);
      camera.fov = f.fov;
      camera.updateProjectionMatrix();
      for (const apply of updates) apply();
    },
    release: () => disposeMeshes(scene, extra),
  });
}
