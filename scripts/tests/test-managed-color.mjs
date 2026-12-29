import { build } from "esbuild";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const bundle = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    export * from "./plugins/color/src/managedColor";
    export { openGpuPpm } from "./plugins/color/src/gpuPpm";
    export { default as transitions } from "./plugins/effects/src/render";
    export { composite } from "./editor/narration/compositor";
    export { transformAt } from "./src/narration/video";
    export { renderGrade } from "./plugins/color/src/grading";
    export { color } from "./plugins/color/src/color";
  ` },
  bundle:true, write:false, globalName:"testColor", loader:{".frag":"text"},
  plugins:[{name:"no-api",setup(build){
    build.onResolve({filter:/api$/},()=>({path:"api",external:true}));
  }}],
});
const browser = await chromium.launch(process.env.SCENOTION_BROWSER ?
  {executablePath: process.env.SCENOTION_BROWSER} : {channel:process.platform==="win32"?"msedge":"chrome"});
try {
  const page = await browser.newPage();
  await page.route("http://localhost/", route => route.fulfill({ contentType: "text/html", body: "<body></body>" }));
  await page.goto("http://localhost/");
  page.on("console",msg=>{ if (msg.text().includes("GL_")) console.log(msg.text()); });
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  console.log(await page.evaluate(async () => {
    const { pipeline, openGpuPpm, ppmBytes } = testColor;
    const canvas = document.createElement("canvas");
    canvas.width = 258;
    canvas.height = 67;
    const ctx = pipeline().context(canvas);
    const gpu = await openGpuPpm(canvas.width, canvas.height);
    try {
      for (let pass = 0; pass < 2; pass++) {
        const frame = ctx.createImageData(canvas.width, canvas.height, { pixelFormat: "rgba-float16" });
        const bits = new Uint16Array(frame.data.buffer);
        for (let i = 0; i < bits.length; i += 4) {
          bits[i] = (i / 4 + pass) % 0x3c01;
          bits[i + 1] = 0x3c00 - bits[i];
          bits[i + 2] = 0x3800;
          bits[i + 3] = 0x3c00;
        }
        ctx.putImageData(frame, 0, 0);
        const bytes = ppmBytes(ctx);
        const values = ctx.getImageData(0, 0, canvas.width, canvas.height, { pixelFormat: "rgba-float16" }).data;
        const view = new DataView(bytes.buffer);
        let offset = bytes.length - canvas.width * canvas.height * 6;
        for (let i = 0; i < values.length; i++) if (i % 4 !== 3) {
          if (view.getUint16(offset) !== Math.round(values[i] * 65535)) throw Error("CPU RGB48 quantization changed");
          offset += 2;
        }
        if (gpu) {
          const actual = await gpu.pack(canvas);
          const expected = bytes.subarray(bytes.length - canvas.width * canvas.height * 6);
          const mismatch = actual.findIndex((v, i) => expected[i] !== v);
          if (actual.length !== expected.length || mismatch !== -1)
            throw Error("GPU RGB48 mismatch at byte " + mismatch + ": " + actual[mismatch] + " vs " + expected[mismatch]);
        }
      }
      return gpu ? "GPU and CPU RGB48 match byte for byte" : "CPU RGB48 verified (no hardware WebGPU)";
    } finally {
      gpu?.close();
    }
  }));
  const tests=await page.evaluate(async ()=>{
    const {displayTargets,pipeline,composite,transformAt,ppm,renderGrade,color}=testColor;
    for (const project of [undefined, {}, {space:"display-p3"}]) {
      const managed = pipeline(project);
      if (managed.working.space !== "rec2020" || managed.working.range !== "pq")
        throw Error("Missing automatic color management for existing project");
      if (managed.source({file:"untagged"}).space !== (project?.space ?? "srgb"))
        throw Error("Existing project input space was lost");
    }
    const settings={management:{hdr:true,gamut:"rec2020"}};
    const p=pipeline(settings);
    function surface(){
      const c=document.createElement("canvas");
      c.width=c.height=64;
      return p.context(c);
    }
    const src=surface(),mix=surface(),out=surface();
    const pixel=ctx=>Array.from(ctx.getImageData(0,0,1,1,{pixelFormat:"rgba-float16"}).data);
    const effects = new Map();
    testColor.transitions({id:"test",transition:(id,draw)=>effects.set(id,draw)});
    effects.get("test/white")({context:mix,outgoing:src.canvas,incoming:src.canvas,progress:.5,workingSpace:p.working});
    if (Math.abs(pixel(mix)[0]-.580689)>.001) throw Error("Incorrect PQ graphics white");
    const tests=[];
    for (const [space,range,values] of [
      ["display-p3","sdr",[0.95,0.12,0.07]],["rec2020","pq",[0.7518,0.581,0.5]],
      ["rec2020","hlg",[0.95,0.75,0.65]],["adobe-rgb","sdr",[0.25,0.85,0.35]],
      ["display-p3","pq",[0.82,0.74,0.68]]
    ]){
      const data=new Uint16Array(64*64*4);
      for(let i=0;i<data.length;i+=4) data.set([...values,1].map(x=>Math.round(x*65535)),i);
      p.decode(src,data,{space,range});
      const stages=[pixel(src)];
      mix.reset();
      composite(mix,src.canvas,transformAt({},0),settings);
      stages.push(pixel(mix));
      await color(mix,"test",{...settings,lut:"warm",lutMix:0});
      stages.push(pixel(mix));
      await renderGrade(mix,"test","",[{saturation:100},{saturation:100}],p.working.space);
      out.reset();
      effects.get("test/wipe")({context:out,outgoing:mix.canvas,incoming:mix.canvas,progress:1,
        params:{direction:1,softness:10},workingSpace:p.working});
      stages.push(pixel(out));
      p.output(mix.canvas,out,{space,range});
      const decoded=pixel(out);
      const frame=range==="sdr"?undefined:ppm(out);
      p.display(mix.canvas,out);
      const display = pixel(out);
      displayTargets.set(out.canvas,{hdr:true});
      p.display(mix.canvas,out);
      const extended = pixel(out);
      displayTargets.delete(out.canvas);
      tests.push({stages,space,range,values,decoded,working:pixel(mix),display,extended,frame});
    }
    return tests;
  });
  assert.ok(tests[1].extended[0] > 1 && tests[1].display[0] <= 1);
  for (const {stages,space,range,values,decoded,working,display,frame} of tests) {
    console.log(space,range,decoded.slice(0,3),working.slice(0,3),display.slice(0,3));
    for (const stage of stages) stage.forEach((v,i)=>assert.ok(Math.abs(v-stages[0][i])<0.001));
    values.forEach((x,i)=>assert.ok(Math.abs(x-decoded[i])<0.004,space+" "+range+" channel "+i));
    if (!frame) continue;
    const trc=range==="pq"?"smpte2084":"arib-std-b67";
    const primary=space==="rec2020"?"bt2020":"smpte432";
    const video=execFileSync(require("ffmpeg-static"),["-v","error","-f","image2pipe","-vcodec","ppm","-i","pipe:0",
      "-vf","scale=out_color_matrix="+(primary==="bt2020"?"bt2020":"bt709")+":out_range=tv,format=yuv444p16le",
      "-c:v","libx265","-x265-params","log-level=error:pools=1","-profile:v","main10","-pix_fmt","yuv420p10le",
      "-color_primaries",primary,"-color_trc",trc,"-colorspace",primary==="bt2020"?"bt2020nc":"bt709","-f","matroska","-"],
      {input:Buffer.from(frame,"base64")});
    const tags=JSON.parse(execFileSync(require("@ffprobe-installer/ffprobe").path,["-v","error","-show_streams","-of","json","-"],{input:video})).streams[0];
    assert.equal(tags.color_transfer,trc);
    assert.equal(tags.color_primaries,primary);
    assert.equal(tags.pix_fmt,"yuv420p10le");
  }
} finally { await browser.close(); }
