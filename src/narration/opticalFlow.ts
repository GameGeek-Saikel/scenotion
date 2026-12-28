type Plane = { pixels: Float32Array; width: number; height: number };

function half({ pixels, width, height }: Plane): Plane {
  const w = width >> 1,
    h = height >> 1;
  const result = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = 2 * (y * width + x);
      result[y * w + x] =
        (pixels[i] + pixels[i + 1] + pixels[i + width] + pixels[i + width + 1]) / 4;
    }
  return { pixels: result, width: w, height: h };
}

function sample(data: Float32Array, w: number, h: number, x: number, y: number) {
  x = Math.max(0, Math.min(w - 1.00001, x));
  y = Math.max(0, Math.min(h - 1.00001, y));
  const i = Math.floor(y) * w + Math.floor(x);
  x -= Math.floor(x);
  y -= Math.floor(y);
  return (
    (1 - y) * ((1 - x) * data[i] + x * data[i + 1]) +
    y * ((1 - x) * data[i + w] + x * data[i + w + 1])
  );
}

// Coarse-to-fine Lucas–Kanade. Each iteration warps the second image and
// estimates a residual displacement over a 3 × 3 neighborhood.
function estimate(a: Plane, b: Plane, levels = 3): { u: Float32Array; v: Float32Array } {
  const { width: w, height: h, pixels } = a;
  const n = w * h;
  const u = new Float32Array(n),
    v = new Float32Array(n);
  if (levels > 1 && Math.min(w, h) >= 16) {
    const coarse = estimate(half(a), half(b), levels - 1);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        u[i] = 2 * sample(coarse.u, w >> 1, h >> 1, x / 2 - 0.25, y / 2 - 0.25);
        v[i] = 2 * sample(coarse.v, w >> 1, h >> 1, x / 2 - 0.25, y / 2 - 0.25);
      }
  }
  const warped = new Float32Array(n);
  const gx = new Float32Array(n),
    gy = new Float32Array(n);
  for (let iteration = 0; iteration < 3; iteration++) {
    for (let i = 0; i < n; i++)
      warped[i] = sample(b.pixels, w, h, (i % w) + u[i], Math.floor(i / w) + v[i]);
    for (let i = w + 1; i < n - w - 1; i++) {
      gx[i] = (warped[i + 1] - warped[i - 1] + pixels[i + 1] - pixels[i - 1]) / 4;
      gy[i] = (warped[i + w] - warped[i - w] + pixels[i + w] - pixels[i - w]) / 4;
    }
    for (let y = 2; y < h - 2; y++)
      for (let x = 2; x < w - 2; x++) {
        const i = y * w + x;
        let xx = 60,
          xy = 0,
          yy = 60,
          xt = 0,
          yt = 0;
        for (let row = i - w; row <= i + w; row += w)
          for (let j = row - 1; j <= row + 1; j++) {
            const dx = gx[j],
              dy = gy[j],
              dt = pixels[j] - warped[j];
            xx += dx * dx;
            xy += dx * dy;
            yy += dy * dy;
            xt += dx * dt;
            yt += dy * dt;
          }
        const det = xx * yy - xy * xy;
        u[i] += Math.max(-1.5, Math.min(1.5, (yy * xt - xy * yt) / det));
        v[i] += Math.max(-1.5, Math.min(1.5, (xx * yt - xy * xt) / det));
      }
  }
  return { u, v };
}

// Pack forward and backward vectors as signed fixed-point RGBA for WebGL 1.
export function motionMap(
  first: Float32Array,
  second: Float32Array,
  width: number,
  height: number,
) {
  const a = { pixels: first, width, height },
    b = { pixels: second, width, height };
  const forward = estimate(a, b),
    backward = estimate(b, a);
  const result = new Uint8Array(width * height * 4);
  const pack = (v: number) => Math.max(0, Math.min(255, Math.round(v * 4) + 128));
  for (let i = 0; i < width * height; i++) {
    result[i * 4] = pack(forward.u[i]);
    result[i * 4 + 1] = pack(forward.v[i]);
    result[i * 4 + 2] = pack(backward.u[i]);
    result[i * 4 + 3] = pack(backward.v[i]);
  }
  return result;
}
