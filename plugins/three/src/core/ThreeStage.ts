import { Layout, type LayoutProps } from "@motion-canvas/2d";
import { DependencyContext, type SignalValue } from "@motion-canvas/core";
import {
  PerspectiveCamera, WebGPURenderer, WebGPUCoordinateSystem,
  type Camera, type Scene, type Object3D, type Material, type BufferGeometry,
} from "three/webgpu";

export type ThreeStageProps = LayoutProps & {
  scene: Scene;
  camera: Camera;
  seconds: SignalValue<number>;
  /** Set absolute state for the requested source time, including backward seeks. */
  update?: (seconds: number, aspect: number) => void;
  /** Release resources owned exclusively by this node. */
  release?: () => void;
};

let renderer: WebGPURenderer | undefined;
let deviceLost = false;

export function rendererBackend() {
  if (!renderer?.hasInitialized()) return;
  return renderer.coordinateSystem === WebGPUCoordinateSystem ? "WebGPU" : "WebGL 2";
}

/** Report the device that Three actually selected, without requesting a second adapter. */
export function rendererDevice() {
  if (!renderer || rendererBackend() !== "WebGPU") return;
  return (renderer.backend as { device?: GPUDevice }).device;
}

export function rendererAdapter() {
  const info = rendererDevice()?.adapterInfo;
  if (info) return { vendor: info.vendor, architecture: info.architecture, fallback: info.isFallbackAdapter };
}

/** Share initialization across the editor, thumbnails and concurrent scene loads. */
export async function prepareRenderer() {
  if (!renderer) {
    // Three.js also retries with its WebGL 2 backend if adapter or device creation fails.
    const next = new WebGPURenderer({
      alpha: true, antialias: true, powerPreference: "high-performance",
      forceWebGL: deviceLost || !navigator.gpu,
    });
    next.onDeviceLost = () => {
      if (renderer !== next) return;
      deviceLost = true;
      releaseRenderer();
    };
    renderer = next;
  }
  const current = renderer;
  try {
    // init() caches its promise. render() must remain synchronous for Motion Canvas.
    await current.init();
    return current;
  } catch (error) {
    if (renderer === current) releaseRenderer();
    throw error;
  }
}

export function releaseRenderer() {
  void renderer?.dispose();
  renderer = undefined;
}

/** Dispose geometry and material instances. Callers own any shared textures. */
export function disposeMeshes(root: Object3D, owned = new Set<{ dispose(): void }>()) {
  root.traverse(child => {
    const mesh = child as Object3D & { geometry?: BufferGeometry; material?: Material | Material[] };
    if (mesh.geometry) owned.add(mesh.geometry);
    if (mesh.material) for (const material of [mesh.material].flat()) owned.add(material);
  });
  for (const item of owned) item.dispose();
}

/** Composite the offscreen frame at the resolution requested by Motion Canvas. */
export function drawThree(ctx: CanvasRenderingContext2D, scene: Scene, camera: Camera,
                          width: number, height: number) {
  if (!(width > 0 && height > 0)) return;
  const { a, b, c, d } = ctx.getTransform();
  const w = Math.max(1, Math.round(width * Math.hypot(a, b)));
  const h = Math.max(1, Math.round(height * Math.hypot(c, d)));
  const gpu = renderer;
  if (!gpu?.hasInitialized()) {
    // A directly authored ThreeStage may bypass the plugin's asynchronous loader.
    DependencyContext.collectPromise(prepareRenderer());
    return;
  }
  if (gpu.domElement.width !== w || gpu.domElement.height !== h) gpu.setSize(w, h, false);
  if (camera instanceof PerspectiveCamera && camera.aspect !== width / height) {
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  gpu.setClearColor(0, 0);
  gpu.render(scene, camera);
  ctx.drawImage(gpu.domElement, -width / 2, -height / 2, width, height);
}

export class ThreeStage extends Layout {
  private readonly layer: Omit<ThreeStageProps, keyof LayoutProps>;

  constructor({ scene, camera, seconds, update, release, ...layout }: ThreeStageProps) {
    super(layout);
    this.layer = { scene, camera, seconds, update, release };
  }

  protected override draw(ctx: CanvasRenderingContext2D) {
    const { seconds, update, scene, camera } = this.layer;
    const { width, height } = this.computedSize();
    if (width > 0 && height > 0) {
      update?.(typeof seconds === "function" ? seconds() : seconds, width / height);
      drawThree(ctx, scene, camera, width, height);
    }
    super.draw(ctx);
  }

  override dispose() {
    this.layer.release?.();
    this.layer.release = undefined;
    super.dispose();
  }
}
