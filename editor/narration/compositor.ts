import { floatBuffer, isFloat } from "./floatCanvas";
import type { Transform } from "../../src/narration/video";

import { imageSize, type ProjectSettings } from "../../src/narration/projectSettings";

export type Interpolation = {
  next: HTMLCanvasElement;
  weight: number;
  flow?: { pixels: Uint8Array; width: number; height: number };
};

type Image = HTMLVideoElement | HTMLCanvasElement | ImageBitmap | VideoFrame;
const imageWidth = (image: Image) => image instanceof HTMLVideoElement ? image.videoWidth :
  "displayWidth" in image ? image.displayWidth : image.width;
const imageHeight = (image: Image) => image instanceof HTMLVideoElement ? image.videoHeight :
  "displayHeight" in image ? image.displayHeight : image.height;

// Project the four corners onto the output plane. Homogeneous vertex weights
// keep the texture continuous across the two triangles.
function perspective(antialias: boolean) {
  const buffer = document.createElement("canvas");
  const gl = buffer.getContext("webgl2", { alpha: true, premultipliedAlpha: false, antialias, depth: false });
  if (!gl) throw new Error("WebGL unavailable");
  const program = gl.createProgram()!;
  function shader(type: number, code: string) {
    const part = gl!.createShader(type)!;
    gl!.shaderSource(part, code);
    gl!.compileShader(part);
    if (!gl!.getShaderParameter(part, gl!.COMPILE_STATUS))
      throw Error(gl!.getShaderInfoLog(part) ?? "Shader error");
    gl!.attachShader(program, part);
  }
  shader(
    gl.VERTEX_SHADER,
    `
    attribute vec3 point;
    attribute vec2 tex;
    varying vec2 uv;
    void main() {
      uv=tex;
      gl_Position=vec4(point.xy * point.z, 0., point.z);
    }`,
  );
  shader(
    gl.FRAGMENT_SHADER,
    `
    precision highp float;
    uniform highp sampler2D frame;
    uniform highp sampler2D nextFrame;
    uniform sampler2D motion;
    uniform vec2 dimensions;
    uniform vec2 flowSize;
    uniform bool cubic;
    uniform float weight;
    uniform vec4 crop;
    varying vec2 uv;
    vec4 kernel(float t) {
      float t2=t*t, t3=t2*t;
      return vec4(-t+2.*t2-t3, 2.-5.*t2+3.*t3, t+4.*t2-3.*t3, t3-t2)*.5;
    }
    vec4 readFrame(sampler2D image,vec2 coord) {
      if (!cubic) return texture2D(image,coord);
      vec2 pos=coord*dimensions-.5;
      vec4 wx=kernel(fract(pos.x)), wy=kernel(fract(pos.y));
      vec4 value=vec4(0.);
      for(int y=0;y<4;y++) for(int x=0;x<4;x++) {
        vec2 samplePos=(floor(pos)+vec2(float(x),float(y))-.5)/dimensions;
        value+=wx[x]*wy[y]*texture2D(image,samplePos);
      }
      return value;
    }
    void main() {
      if (uv.x<crop.x || uv.y<crop.y || uv.x>crop.z || uv.y>crop.w) discard;
      vec4 delta=vec4(0.);
      if(flowSize.x>0.) delta=(texture2D(motion,uv)*255.-128.)/(4.*flowSize.xyxy);
      gl_FragColor=readFrame(frame,uv-weight*delta.xy);
      if(weight>0.) gl_FragColor=mix(gl_FragColor,readFrame(nextFrame,uv-(1.-weight)*delta.zw),weight);
    }`,
  );
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw Error(gl.getProgramInfoLog(program) ?? "Link error");
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  for (const [name, size, offset] of [
    ["point", 3, 0],
    ["tex", 2, 12],
  ] as const) {
    const index = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(index);
    gl.vertexAttribPointer(index, size, gl.FLOAT, false, 20, offset);
  }
  for (const [i, name] of ["frame", "nextFrame", "motion"].entries()) {
    gl.activeTexture(gl.TEXTURE0 + i);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.uniform1i(gl.getUniformLocation(program, name), i);
  }
  const weight = gl.getUniformLocation(program, "weight");
  const flowSize = gl.getUniformLocation(program, "flowSize");
  const dimensions = gl.getUniformLocation(program, "dimensions");
  const cubic = gl.getUniformLocation(program, "cubic");
  const crop = gl.getUniformLocation(program, "crop");
  let uploaded: {
    flow: NonNullable<Interpolation["flow"]>;
    first: WeakRef<HTMLCanvasElement>;
    second: WeakRef<HTMLCanvasElement>;
    width: number;
    height: number;
    wide: boolean;
  } | undefined;
  buffer.addEventListener("webglcontextlost", () => { uploaded = undefined; });
  const draw = (
    image: Image,
    width: number,
    height: number,
    points: DOMPoint[],
    t: Transform,
    filter?: ProjectSettings["filter"],
    tween?: Interpolation,
  ) => {
    if (buffer.width !== width || buffer.height !== height) {
      uploaded = undefined;
      buffer.width = width;
      buffer.height = height;
    }
    const [a, b, c, d] = points;
    const dx = b.x - d.x,
      dy = b.y - d.y,
      ex = c.x - d.x,
      ey = c.y - d.y;
    const rx = a.x - b.x - c.x + d.x,
      ry = a.y - b.y - c.y + d.y;
    const det = dx * ey - dy * ex;
    const g = (rx * ey - ry * ex) / det,
      h = (dx * ry - dy * rx) / det;
    const weights = [1, 1 + g, 1 + h, 1 + g + h];
    const wide = image instanceof HTMLCanvasElement && isFloat(image);
    floatBuffer(gl, wide);
    gl.viewport(0, 0, width, height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (weights.some((w) => !Number.isFinite(w) || w < 0.00001)) return buffer;
    const vertices = points.flatMap((p, i) => [
      (2 * p.x) / width - 1,
      1 - (2 * p.y) / height,
      weights[i],
      i % 2,
      i >> 1,
    ]);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.STREAM_DRAW);
    gl.uniform4f(
      crop,
      t.cropLeft / 100,
      t.cropTop / 100,
      1 - t.cropRight / 100,
      1 - t.cropBottom / 100,
    );
    const mode = filter === "nearest" ? gl.NEAREST : gl.LINEAR;
    const flow = tween?.flow;
    gl.uniform1f(weight, tween?.weight ?? 0);
    gl.uniform2f(flowSize, flow?.width ?? 0, flow?.height ?? 0);
    gl.uniform1i(cubic, filter === "bicubic" ? 1 : 0);
    gl.uniform2f(
      dimensions,
      imageWidth(image), imageHeight(image),
    );
    // LayerDecoder recycles its canvases but invalidates the flow map on every
    // decoded sample. Only consecutive uses of that exact pair can skip upload.
    const cacheable = window.__scenotionRequest?.compositeSequence && flow && image instanceof HTMLCanvasElement &&
      image.width === tween.next.width && image.height === tween.next.height && wide === isFloat(tween.next);
    const reuse = cacheable && uploaded?.flow === flow && uploaded.first.deref() === image &&
      uploaded.second.deref() === tween.next && uploaded.width === image.width &&
      uploaded.height === image.height && uploaded.wide === wide;
    if (!reuse) uploaded = undefined;
    if (flow && !reuse) {
      gl.activeTexture(gl.TEXTURE2);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        flow.width,
        flow.height,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        flow.pixels,
      );
    }
    for (const [i, source] of [image, tween?.next].entries()) {
      if (!source) break;
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, mode);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mode);
      if (!reuse)
        gl.texImage2D(gl.TEXTURE_2D, 0, wide ? gl.RGBA16F : gl.RGBA, gl.RGBA, wide ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, source);
    }
    if (cacheable && !reuse) uploaded = {
      flow, first: new WeakRef(image), second: new WeakRef(tween.next),
      width: image.width, height: image.height, wide,
    };
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return buffer;
  };
  return {
    draw,
    release() {
      if (buffer.width === 1 && buffer.height === 1) return;
      uploaded = undefined;
      buffer.width = buffer.height = 1;
      floatBuffer(gl, false);
      for (let i = 0; i < 3; i++) {
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      }
    },
  };
}

let projectQuad: ReturnType<typeof perspective> | undefined;
let fullQuad: ReturnType<typeof perspective> | undefined;

export function releaseProjectors() {
  projectQuad?.release();
  fullQuad?.release();
}

export function layerMatrix(w: number, h: number, iw: number, ih: number, t: Transform, settings?: ProjectSettings) {
  const size = imageSize(w, h, iw, ih, settings?.fit);
  const zoom = (t.zoom * (settings?.zoom ?? 100)) / 100;
  return new DOMMatrix()
    .translate(w * (0.5 + t.x / 100), h * (0.5 + t.y / 100))
    .rotate(t.rotate)
    .skewX(t.skewX)
    .skewY(t.skewY)
    .scale(
      ((size.width / iw) * zoom * t.width) / 10000,
      ((size.height / ih) * zoom * t.height) / 10000,
    )
    .translate(-iw / 2, -ih / 2);
}

export function hasCornerPin(t: Transform) {
  return !!(t.tlX || t.tlY || t.trX || t.trY || t.blX || t.blY || t.brX || t.brY);
}

export function composite(
  ctx: CanvasRenderingContext2D,
  image: Image,
  t: Transform,
  settings?: ProjectSettings,
  tween?: Interpolation,
  livePreview = false,
) {
  const { width: w, height: h } = ctx.canvas;
  const iw = imageWidth(image);
  const ih = imageHeight(image);
  const matrix = layerMatrix(w, h, iw, ih, t, settings);
  ctx.save();
  try {
    ctx.globalAlpha = t.opacity / 100;
    const filters = [
      t.brightness !== 100 && "brightness(" + t.brightness + "%)",
      t.contrast !== 100 && "contrast(" + t.contrast + "%)",
      t.saturation !== 100 && "saturate(" + t.saturation + "%)",
      t.hue && "hue-rotate(" + t.hue + "deg)",
      t.grayscale && "grayscale(" + t.grayscale + "%)",
      t.sepia && "sepia(" + t.sepia + "%)",
      t.invert && "invert(" + t.invert + "%)",
      t.blur && "blur(" + (t.blur * h) / 1080 + "px)",
    ].filter(Boolean);
    if (filters.length) ctx.filter = filters.join(" ");
    // Canvas can scale a live video directly without a round trip through a WebGL texture.
    const liveBilinear = settings?.filter === "bilinear" && (livePreview ||
      (image instanceof HTMLVideoElement && !document.body.dataset.render && !image.paused) ||
      (typeof VideoFrame !== "undefined" && image instanceof VideoFrame));
    if ((settings && !liveBilinear) || tween || hasCornerPin(t)) {
      const point = (x: number, y: number) =>
        matrix.transformPoint({ x: (iw * x) / 100, y: (ih * y) / 100 });
      const points = [
        point(t.tlX, t.tlY),
        point(100 + t.trX, t.trY),
        point(t.blX, 100 + t.blY),
        point(100 + t.brX, 100 + t.brY),
      ];
      // A rectangle covering every sample has no edges inside the viewport.
      // Avoid allocating a multisampled UHD float buffer for this case.
      const full = window.__scenotionRequest?.compositeSequence && !hasCornerPin(t) &&
        !matrix.b && !matrix.c && points[0].x <= 0 && points[0].y <= 0 &&
        points[3].x >= w && points[3].y >= h;
      const quad = full ? fullQuad ??= perspective(false) : projectQuad ??= perspective(true);
      ctx.drawImage(quad.draw(image, w, h, points, t, settings?.filter, tween), 0, 0);
    } else {
      ctx.setTransform(matrix);
      const x = (iw * t.cropLeft) / 100,
        y = (ih * t.cropTop) / 100;
      const width = (iw * (100 - t.cropLeft - t.cropRight)) / 100,
        height = (ih * (100 - t.cropTop - t.cropBottom)) / 100;
      if (width > 0 && height > 0)
        ctx.drawImage(image, x, y, width, height, x, y, width, height);
    }
  } finally {
    ctx.restore();
  }
}
