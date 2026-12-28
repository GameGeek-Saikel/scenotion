import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import ffmpeg from "ffmpeg-static";
import ffprobe from "@ffprobe-installer/ffprobe";
import { testDirectory, startTestServer } from "../testServer.mjs";

const root = await testDirectory("managed-color");
const { server,origin } = await startTestServer(root,5487);
const headers = {origin,"sec-fetch-site":"same-origin","content-type":"application/json"};
async function api(route,body,method="POST") {
  const response=await fetch(origin+"/__scenotion/narration/"+route,body ? {
    method,headers,body:Buffer.isBuffer(body)?body:JSON.stringify(body),
  } : {});
  if (!response.ok) throw Error(await response.text());
  return response.json();
}
try {
  const {id}=await api("library",{action:"new",name:"Managed color",sourceLanguage:"zh-CN"});
  const file=path.join(root,"input.mp4");
  execFileSync(ffmpeg,["-v","error","-f","lavfi","-i","color=0xc0c0c0:size=320x180:duration=1:rate=30",
    "-c:v","libx265","-x265-params","log-level=error:pools=1","-pix_fmt","yuv420p10le",
    "-color_primaries","bt2020","-color_trc","smpte2084","-colorspace","bt2020nc",file]);
  const asset=await api("footage?project="+id+"&name=input.mp4",await readFile(file));
  assert.equal(asset.transfer,"smpte2084");
  const route="studio?project="+id;
  const {script,revision}=await api(route);
  assert.equal(script.settings.management.hdr,true);
  Object.assign(script.settings,{width:320,height:180,outputSpace:"rec2020"});
  script.settings.management.output="pq";
  script.video=[{id:"test",source:asset.file,in:0,out:0.2,speed:1}];
  const saved=await api(route,{script,revision},"PUT");
  const options={
    name:"HDR",folder:"",language:"zh-CN",individual:false,scenes:[],hidden:[],muted:[],
    captions:false,video:true,container:"mp4",codec:"hevc",encoder:"cpu",
    bitrate:0,fps:30,scale:1,audio:false,audioCodec:"aac",audioRate:192,
    sampleRate:48000,channels:2,burn:false,sidecar:"off",
  };
  const queue="queue?project="+id;
  async function exportFile(revision, options) {
    const task=await api(queue,{action:"add",revision,options});
    await api(queue,{action:"run",id:task.id});
    let job;
    for(let i=0;i<240;i++) {
      await new Promise(resolve=>setTimeout(resolve,500));
      job=await api("job?id="+task.id);
      if(["done","error"].includes(job.status)) break;
    }
    assert.equal(job.status,"done",job.error);
    return job.files.find(f=>f.endsWith(".mp4"));
  }
  const output=await exportFile(saved.revision,options);
  const tags=JSON.parse(execFileSync(ffprobe.path,["-v","error","-show_streams","-of","json",output])).streams[0];
  assert.equal(tags.color_transfer,"smpte2084");
  assert.equal(tags.color_primaries,"bt2020");
  assert.equal(tags.pix_fmt,"yuv420p10le");
  const sample=f=>execFileSync(ffmpeg,["-v","error","-i",f,"-vf","crop=2:2:150:80","-frames:v","1","-f","rawvideo","-pix_fmt","yuv420p10le","-"]).readUInt16LE(0);
  console.log("10-bit PQ luma",sample(file),sample(output));
  assert.ok(Math.abs(sample(file)-sample(output))<8);

  // An existing project without management must still decode and tone-map PQ.
  const old = await api(route);
  delete old.script.settings.management;
  old.script.settings.outputSpace = "rec709";
  const migrated = await api(route,{script:old.script,revision:old.revision},"PUT");
  const sdr = await exportFile(migrated.revision,{...options,name:"Auto SDR",codec:"h264"});
  const info = JSON.parse(execFileSync(ffprobe.path,["-v","error","-show_streams","-of","json",sdr])).streams[0];
  assert.equal(info.color_transfer,"bt709");
  assert.equal(info.color_primaries,"bt709");
  assert.ok(sample(sdr)>900, "Expected 1000-nit highlight mapped near SDR white");
  console.log("Automatic conversion from existing project",sample(sdr));

} finally { await server.close(); }
