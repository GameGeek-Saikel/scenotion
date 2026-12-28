/** @jsxImportSource preact */
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { useApplication, usePreviewSettings, useSharedSettings, useSubscribable } from "@scenotion/ui";
import { Stage } from "@motion-canvas/core";
import { floatContext } from "../../../editor/narration/floatCanvas";
import { displayTargets } from "./managedColor";

export function wideDisplay() {
  return matchMedia("(color-gamut: p3)").matches || matchMedia("(dynamic-range: high)").matches;
}

// Keep the standard preview stage for SDR-only screens.
export function ColorMonitor({ className }: { className: string }) {
  const {player} = useApplication();
  const {size, background} = useSharedSettings();
  const {resolutionScale} = usePreviewSettings();
  const [stage] = useState(() => new Stage());
  const [frame] = useState(() => floatContext(document.createElement("canvas")));
  const screen = useRef<HTMLCanvasElement>(null);
  const [device,setDevice] = useState<GPUDevice>();
  const target = useRef<GPUCanvasContext | undefined>(undefined);
  useLayoutEffect(() => {
    if (!matchMedia("(dynamic-range: high)").matches || !navigator.gpu) return;
    let stopped = false;
    let current: GPUDevice | undefined;
    void navigator.gpu.requestAdapter().then(a => a?.requestDevice()).then(gpu => {
      if (!gpu) return;
      if (stopped) return gpu.destroy();
      current = gpu;
      setDevice(gpu);
      void gpu.lost.then(() => { if (!stopped) setDevice(undefined); });
    }).catch(() => { /* The P3 SDR monitor remains available. */ });
    return () => { stopped = true; current?.destroy(); };
  }, []);
  useLayoutEffect(() => {
    stage.configure({size,background,resolutionScale});
    const canvas = screen.current!;
    canvas.width = frame.canvas.width = stage.finalBuffer.width;
    canvas.height = frame.canvas.height = stage.finalBuffer.height;
    target.current = undefined;
    if (device) {
      try {
        const gpu = canvas.getContext("webgpu")!;
        gpu.configure({device,format:"rgba16float",colorSpace:"display-p3",
          usage:GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
          toneMapping:{mode:"extended"}});
        if (gpu.getConfiguration()?.toneMapping?.mode !== "extended") throw Error();
        target.current = gpu;
      } catch {
        setDevice(undefined);
        return;
      }
    }
    displayTargets.set(frame.canvas,{hdr:!!device});
    player.requestRender();
    return () => { displayTargets.delete(frame.canvas); };
  },[size,background,resolutionScale,device,player]);
  useSubscribable(player.onRender, async () => {
    const {currentScene,previousScene} = player.playback;
    const canvas = screen.current;
    if (!canvas) return;
    if (previousScene) {
      await stage.render(currentScene,previousScene);
      const temp = document.createElement("canvas");
      temp.width = frame.canvas.width;
      temp.height = frame.canvas.height;
      const p3 = temp.getContext("2d",{colorSpace:"display-p3"})!;
      p3.drawImage(stage.finalBuffer,0,0);
      const data = p3.getImageData(0,0,temp.width,temp.height);
      frame.putImageData(new ImageData(data.data,temp.width,temp.height),0,0);
    } else await currentScene.render(frame);
    if (screen.current !== canvas) return;
    const {width,height} = canvas;
    if (device && target.current) {
      const data = frame.getImageData(0,0,width,height,{pixelFormat:"rgba-float16"} as ImageDataSettings).data;
      device.queue.writeTexture({texture:target.current.getCurrentTexture()},data,
        {bytesPerRow:width*8},[width,height]);
    } else {
      const ctx = canvas.getContext("2d",{colorSpace:"display-p3"})!;
      const image = frame.getImageData(0,0,width,height);
      ctx.putImageData(new ImageData(image.data,width,height,{colorSpace:"display-p3"}),0,0);
    }
  },[device]);
  return <div class={className}><canvas key={device ? "hdr" : "sdr"} ref={screen} /></div>;
}
