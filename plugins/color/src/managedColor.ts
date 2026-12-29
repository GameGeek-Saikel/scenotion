import { defaultManagement, changeBasis, isSrgbSdr, lumaWeights, sourceProfile, workingProfile, type Profile } from "../../../src/narration/colorSpaces";
import type { ProjectSettings } from "../../../src/narration/projectSettings";
import { colorProgram } from "./color";
import { floatContext, floatBuffer } from "../../../editor/narration/floatCanvas";

export const displayTargets = new WeakMap<HTMLCanvasElement,{hdr:boolean}>();
const srgb: Profile = { space: "srgb", range: "sdr" };
function curve(p: Profile) {
  if (p.range === "pq") return 5;
  if (p.range === "hlg") return 6;
  switch (p.sdrCurve ?? p.space) {
    case "linear": return 0;
    case "srgb": case "display-p3": return 1;
    case "rec709": case "rec2020": return 2;
    case "adobe-rgb": return 3;
    case "dci-p3": return 4;
  }
}

// The working canvas carries numeric RGB in the selected basis. Only the
// presentation pass converts it to display RGB. Linear 1.0 is 203 cd/m².
function converter() {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2", { premultipliedAlpha: false, antialias: false })!;
  const program = colorProgram(gl, `#version 300 es
    precision highp float;
    precision highp int;
    uniform highp sampler2D image;
    uniform highp usampler2D raw;
    uniform bool nativeFrame, extended;
    uniform mat3 basis;
    uniform int src, dst;
    uniform vec3 srcY, dstY;
    in vec2 uv;
    out vec4 result;
    const float m1=2610./16384., m2=2523./32., c1=3424./4096., c2=2413./128., c3=2392./128.;
    const float a=.17883277, b=.28466892, c=.55991073;
    float decode(float x){
      if(src==0) return x;
      if(src==1) return x<=.04045 ? x/12.92 : pow((x+.055)/1.055,2.4);
      if(src==2) return x<.081 ? x/4.5 : pow((x+.099)/1.099,1./.45);
      if(src==3) return pow(x,563./256.);
      if(src==4) return pow(x,2.6);
      if(src==5){
        float p=pow(x,1./m2);
        return pow(max(p-c1,0.)/(c2-c3*p),1./m1)*10000./203.;
      }
      return x<=.5 ? x*x/3. : (exp((x-c)/a)+b)/12.;
    }
    float encode(float x){
      if(dst==0) return x;
      if(dst==1) return x<=.0031308 ? 12.92*x : 1.055*pow(x,1./2.4)-.055;
      if(dst==2) return x<.018 ? 4.5*x : 1.099*pow(x,.45)-.099;
      if(dst==3) return pow(x,256./563.);
      if(dst==4) return pow(x,1./2.6);
      if(dst==5){
        float p=pow(x*203./10000.,m1);
        return pow((c1+c2*p)/(1.+c3*p),m2);
      }
      return x<=1./12. ? sqrt(3.*x) : a*log(12.*x-b)+c;
    }
    void main(){
      vec4 v=nativeFrame ? vec4(texture(raw,uv))/65535. : texture(image,uv);
      vec3 rgb=vec3(decode(v.r),decode(v.g),decode(v.b));
      // BT.2100 HLG reference display at 1000 cd/m², system gamma 1.2.
      if(src==6) rgb*=pow(max(dot(srcY,rgb),0.),.2)*1000./203.;
      rgb=max(basis*rgb,vec3(0.));
      if(dst==6){
        rgb*=203./1000.;
        rgb*=pow(max(dot(dstY,rgb),1e-9),-1./6.);
      }
      if(src>=5 && dst<5 && !extended){
        float peak=max(rgb.r,max(rgb.g,rgb.b));
        if(peak>.9) rgb*=(1.-.1*exp(-10.*(peak-.9)))/peak;
      }
      vec3 encoded=vec3(encode(rgb.r),encode(rgb.g),encode(rgb.b));
      result=vec4(extended ? encoded : clamp(encoded,0.,1.),v.a);
    }`);
  const loc = (key: string) => gl.getUniformLocation(program, key);
  for (const [i,key] of ["image","raw"].entries()) {
    gl.activeTexture(gl.TEXTURE0+i);
    gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.uniform1i(loc(key),i);
    if (i) gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA16UI,1,1,0,gl.RGBA_INTEGER,gl.UNSIGNED_SHORT,null);
    else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA16F,1,1,0,gl.RGBA,gl.HALF_FLOAT,null);
  }
  return (input: HTMLCanvasElement | Uint16Array, w: number, h: number, from: Profile, to: Profile, extended: boolean) => {
    if (canvas.width !== w || canvas.height !== h) { canvas.width=w; canvas.height=h; }
    floatBuffer(gl, true);
    gl.viewport(0,0,w,h);
    gl.uniformMatrix3fv(loc("basis"),false,changeBasis(from.space,to.space));
    gl.uniform3fv(loc("srcY"),lumaWeights(from.space));
    gl.uniform3fv(loc("dstY"),lumaWeights(to.space));
    gl.uniform1i(loc("extended"),+extended);
    gl.uniform1i(loc("src"),curve(from));
    gl.uniform1i(loc("dst"),curve(to));
    gl.uniform1i(loc("nativeFrame"),+(input instanceof Uint16Array));
    if (input instanceof Uint16Array) {
      gl.activeTexture(gl.TEXTURE1);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA16UI,w,h,0,gl.RGBA_INTEGER,gl.UNSIGNED_SHORT,input);
    } else {
      gl.activeTexture(gl.TEXTURE0);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA16F,gl.RGBA,gl.HALF_FLOAT,input);
    }
    gl.drawArrays(gl.TRIANGLES,0,3);
    return canvas;
  };
}

let convert: ReturnType<typeof converter> | undefined;
function transform(input: HTMLCanvasElement | Uint16Array, ctx: CanvasRenderingContext2D, from: Profile, to: Profile) {
  convert ??= converter();
  const {width,height} = ctx.canvas;
  ctx.save();
  ctx.resetTransform();
  ctx.globalCompositeOperation = "copy";
  ctx.drawImage(convert(input,width,height,from,to,displayTargets.get(ctx.canvas)?.hdr ?? false),0,0);
  ctx.restore();
}

export function pipeline(settings?: ProjectSettings) {
  const m = settings?.management ?? defaultManagement;
  const working = workingProfile(m);
  const request = window.__scenotionRequest;
  const direct = (!document.body.dataset.render || !!request?.previewCache || !!request?.webCodecs) && isSrgbSdr(working);
  // Graphics are authored in sRGB. Keep managed video decoding independent
  // of this shortcut so 16-bit source samples never go through 8-bit Canvas.
  const convertGraphics = !direct && !(request?.srgbComposition && isSrgbSdr(working));
  return {
    working,
    direct,
    isSrgbSdr,
    context: floatContext,
    source: (asset: Parameters<typeof sourceProfile>[1]) => sourceProfile(settings ?? {},asset),
    decode(ctx: CanvasRenderingContext2D, bytes: Uint16Array, profile: Profile) {
      transform(bytes,ctx,profile,working);
    },
    graphics(ctx: CanvasRenderingContext2D) {
      if (convertGraphics) transform(ctx.canvas,ctx,srgb,working);
    },
    display(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D) {
      const wide = displayTargets.has(ctx.canvas);
      if (!direct || wide) {
        transform(canvas,ctx,working,wide ? {space:"display-p3",range:"sdr"} : srgb);
        return;
      }
      // Both surfaces already use sRGB. Avoid uploading the frame to WebGL again.
      ctx.save();
      ctx.resetTransform();
      ctx.globalCompositeOperation = "copy";
      ctx.drawImage(canvas,0,0);
      ctx.restore();
    },
    output(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, profile: Profile) {
      transform(canvas,ctx,working,profile);
    },
  };
}

// Map every binary16 bit pattern once, including saturation outside the unit interval.
const quantize = new Uint16Array(65536);
for (let i = 0; i < 0x7c01; i++) {
  const exponent = i >> 10;
  const value = exponent ? (1024 + (i & 1023)) * 2 ** (exponent - 25) : i * 2 ** -24;
  quantize[i] = Math.round(Math.min(1, value) * 65535);
}

// PPM carries full-range 16-bit RGB through the existing FFmpeg image pipe.
export function ppmBytes(ctx: CanvasRenderingContext2D, raw = false) {
  const {width,height} = ctx.canvas;
  const header = new TextEncoder().encode(raw ? "" : "P6\n"+width+" "+height+"\n65535\n");
  const bytes = new Uint8Array(header.length+width*height*6);
  bytes.set(header);
  const values = ctx.getImageData(0,0,width,height,{pixelFormat:"rgba-float16"} as ImageDataSettings).data;
  if (Number(values.BYTES_PER_ELEMENT) !== 2) throw Error("Float16 pixel readback unavailable");
  const words = new Uint16Array(values.buffer, values.byteOffset, values.length);
  let offset = header.length;
  for (let i=0;i<words.length;i+=4) for (let j=0;j<3;j++) {
    const n = quantize[words[i+j]];
    bytes[offset++]=n>>8;
    bytes[offset++]=n;
  }
  return bytes;
}

export function ppm(ctx: CanvasRenderingContext2D) {
  const bytes = ppmBytes(ctx);
  const native = bytes as Uint8Array & { toBase64?(): string };
  if (native.toBase64) return native.toBase64();
  let binary="";
  for (let i=0;i<bytes.length;i+=32768) binary+=String.fromCharCode(...bytes.subarray(i,i+32768));
  return btoa(binary);
}
