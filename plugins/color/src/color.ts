import { floatBuffer, isFloat } from "../../../editor/narration/floatCanvas";
import { grade } from "../../../src/narration/color";
import type { ProjectSettings } from "../../../src/narration/projectSettings";

const cubes = new Map<string, Promise<Uint8Array>>();
export function loadCube(project: string, id: string) {
  const key = project + "/" + id;
  const cached = cubes.get(key);
  if (cached) return cached;
  const data = import("../../../editor/narration/api").then(async ({ BASE }) => {
    const response = await fetch(BASE + "/lut?" + new URLSearchParams({ project, id }));
    if (!response.ok) throw Error("Missing LUT");
    return new Uint8Array(await response.arrayBuffer());
  });
  if (cubes.size >= 32) cubes.delete(cubes.keys().next().value!);
  cubes.set(key, data);
  void data.catch(() => cubes.delete(key));
  return data;
}

export function colorProgram(gl: WebGL2RenderingContext, fragment: string) {
  const program = gl.createProgram()!;
  function shader(type: number, code: string) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, code);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw Error(gl.getShaderInfoLog(shader) ?? "Shader");
    gl.attachShader(program, shader);
  }
  shader(
    gl.VERTEX_SHADER,
    `#version 300 es
    uniform bool intermediate;
    out vec2 uv;
    void main(){
      vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
      uv=vec2(p.x,intermediate?p.y:1.-p.y);
      gl_Position=vec4(p*2.-1.,0.,1.);
    }`,
  );
  shader(gl.FRAGMENT_SHADER, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw Error(gl.getProgramInfoLog(program) ?? "Color shader");
  gl.useProgram(program);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  return program;
}

function renderer() {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2", { premultipliedAlpha: false })!;
  const program = colorProgram(gl, `#version 300 es
    precision highp float;
    uniform highp sampler2D image;
    uniform highp sampler3D cube;
    uniform float size;
    uniform float amount;
    in vec2 uv;
    out vec4 result;
    void main(){
      vec4 v=texture(image,uv);
      vec3 look=texture(cube,(v.rgb*(size-1.)+.5)/size).rgb;
      result=vec4(mix(v.rgb,look,amount),v.a);
    }`);
  for (const [i, key] of ["image", "cube"].entries()) {
    const type = i === 1 ? gl.TEXTURE_3D : gl.TEXTURE_2D;
    gl.activeTexture(gl.TEXTURE0 + i);
    gl.bindTexture(type, gl.createTexture());
    gl.texParameteri(type, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(type, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.uniform1i(gl.getUniformLocation(program, key), i);
  }
  let cache = "";
  return async (ctx: CanvasRenderingContext2D, project: string, s: ProjectSettings) => {
    const key = [project, s.lut, s.lutMix, s.cube].join("/");
    if (cache !== key) {
      const custom = s.lut === "custom" && s.cube ? await loadCube(project, s.cube) : undefined;
      const { size, table } = grade({ lut: s.lut }, custom);
      gl.uniform1f(gl.getUniformLocation(program,"amount"),(s.lutMix ?? 100)/100);
      gl.activeTexture(gl.TEXTURE1);
      gl.texImage3D(
        gl.TEXTURE_3D,
        0,
        gl.RGB8,
        size,
        size,
        size,
        0,
        gl.RGB,
        gl.UNSIGNED_BYTE,
        table,
      );
      gl.uniform1f(gl.getUniformLocation(program, "size"), size);
      cache = key;
    }
    const { width, height } = ctx.canvas;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const wide = isFloat(ctx.canvas);
    gl.activeTexture(gl.TEXTURE0);
    gl.texImage2D(gl.TEXTURE_2D, 0, wide ? gl.RGBA16F : gl.RGBA, gl.RGBA, wide ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, ctx.canvas);
    floatBuffer(gl, wide);
    gl.viewport(0, 0, width, height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    ctx.save();
    ctx.resetTransform();
    ctx.globalCompositeOperation = "copy";
    ctx.drawImage(canvas, 0, 0);
    ctx.restore();
  };
}
let render: ReturnType<typeof renderer> | undefined;
export async function color(
  ctx: CanvasRenderingContext2D,
  project: string,
  s?: ProjectSettings,
) {
  if (!s?.lut || s.lut === "none" || s.lutMix === 0) return;
  render ??= renderer();
  await render(ctx, project, s);
}
