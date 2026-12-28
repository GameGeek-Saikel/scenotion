#version 300 es
precision highp float;
precision highp sampler3D;

in vec2 uv;
out vec4 result;
uniform highp sampler2D image;
uniform sampler2D curves;
uniform highp sampler2D secondary;
uniform highp sampler2D matteImage;
uniform sampler3D lut;
uniform float lutSize, lutMix, amount;
uniform vec3 whiteBalance;
uniform vec4 lift, gamma, gain, offset;
uniform vec4 tone; // contrast, pivot, shadows, highlights
uniform vec3 chroma; // saturation, hue, vibrance
uniform vec3 bands[8];
uniform bool useBands, useCurves, useSecondary;
uniform vec4 windowRect;
uniform vec3 windowMode; // shape, feather, invert
uniform int sampleCount, filterStage;
uniform vec4 targetColor[8];
uniform vec4 tolerance[8];
uniform vec4 refine; // black, white, noise reduction, blur radius
uniform bool inverse;
uniform bool showMatte;

uniform vec3 luma;
const float centers[9] = float[9](0., 30., 60., 120., 180., 240., 270., 300., 360.);

vec3 toHsl(vec3 rgb) {
  float a = max(max(rgb.r, rgb.g), rgb.b);
  float b = min(min(rgb.r, rgb.g), rgb.b);
  float d = a - b;
  float lightness = (a + b) * .5;
  if (d < .00001) return vec3(0., 0., lightness);
  float h = a == rgb.r ? (rgb.g - rgb.b) / d :
            a == rgb.g ? (rgb.b - rgb.r) / d + 2. : (rgb.r - rgb.g) / d + 4.;
  return vec3(mod(h * 60., 360.), d / max(.00001, 1. - abs(2. * lightness - 1.)), lightness);
}
vec3 fromHsl(vec3 hsl) {
  vec3 k = mod(hsl.x / 30. + vec3(0., 8., 4.), 12.);
  return hsl.z - hsl.y * min(hsl.z, 1. - hsl.z) * clamp(min(k - 3., 9. - k), -1., 1.);
}
vec3 colorBands(vec3 c) {
  vec3 hsl = toHsl(c);
  vec3 adjust = vec3(0.);
  if (useBands) {
    for (int i = 0; i < 8; i++) {
      if (hsl.x <= centers[i + 1]) {
        adjust = mix(bands[i], bands[(i + 1) % 8], smoothstep(centers[i], centers[i + 1], hsl.x));
        break;
      }
    }
  }
  hsl.x += chroma.y + adjust.x;
  hsl.z += adjust.z * .5 * smoothstep(0., .15, hsl.y);
  hsl.y *= 1. + adjust.y;
  return fromHsl(vec3(hsl.x, clamp(hsl.yz, 0., 1.)));
}
vec3 adjustCurves(vec3 c) {
  vec3 hsl = toHsl(c);
  vec3 x = (vec3(fract((hsl.x + 30.) / 360.), dot(luma, c), hsl.y) * 511. + .5) / 512.;
  vec3 hue = (texture(secondary, vec2(x.x, .25)).rgb * 255. - 128.) / 127.;
  vec3 other = (vec3(texture(secondary, vec2(x.y, .75)).r,
                     texture(secondary, vec2(x.z, .75)).gb) * 255. - 128.) / 127.;
  hsl.x += 180. * hue.x;
  hsl.z += .5 * (hue.z * smoothstep(0., .15, hsl.y) + other.z);
  hsl.y *= (1. + hue.y) * (1. + other.x) * (1. + other.y);
  return fromHsl(vec3(hsl.x, clamp(hsl.yz, 0., 1.)));
}
float qualify(vec3 c) {
  vec3 hsl = toHsl(c);
  float included = 0., excluded = 0.;
  for (int i = 0; i < 8; i++) {
    if (i >= sampleCount) break;
    vec3 delta = abs(hsl - targetColor[i].xyz);
    delta.x = min(delta.x, 360. - delta.x);
    vec3 dist = delta / max(tolerance[i].xyz, vec3(.002));
    float sel = 1. - smoothstep(1., 1. + max(.001, tolerance[i].w), max(max(dist.x, dist.y), dist.z));
    if (targetColor[i].w < 0.) excluded = max(excluded, sel);
    else included = max(included, sel);
  }
  float a = included * (1. - excluded);
  return clamp((a - refine.x) / (1. - refine.x - refine.y), 0., 1.);
}
float filtered(vec2 stepUV) {
  float center = texture(matteImage, uv).r;
  if (filterStage == 2 && refine.z > 0.) {
    vec2 px = 1. / vec2(textureSize(matteImage, 0));
    float mean = 0.;
    for (int y = -1; y <= 1; y++)
      for (int x = -1; x <= 1; x++) mean += texture(matteImage, uv + vec2(x, y) * px).r;
    center = mix(center, smoothstep(.25, .75, mean / 9.), refine.z);
  }
  if (refine.w <= 0.) return center;
  float sum = center * 70.;
  for (int i = 1; i <= 4; i++) {
    vec2 d = stepUV * float(i) * refine.w * .25;
    float weight = i == 1 ? 56. : i == 2 ? 28. : i == 3 ? 8. : 1.;
    sum += weight * (texture(matteImage, uv - d).r + texture(matteImage, uv + d).r);
  }
  return sum / 256.;
}
float key(vec3 c) {
  float m = 1.;
  if (windowMode.x > 0.) {
    vec2 p = abs(uv - windowRect.xy) / windowRect.zw;
    float d = windowMode.x < 1.5 ? length(p) : max(p.x, p.y);
    m = 1. - smoothstep(1. - max(.0001, windowMode.y), 1., d);
    if (windowMode.z > 0.) m = 1. - m;
  }
  if (sampleCount > 0) {
    float sel = filterStage == 3 ? filtered(vec2(0., 1. / float(textureSize(matteImage, 0).y))) : qualify(c);
    m *= inverse ? 1. - sel : sel;
  }
  return m;
}
vec3 values(vec4 w) { return vec3(w.x) + w.yzw; }
vec3 correct(vec3 c) {
  c *= whiteBalance;
  c = (c - tone.y) * tone.x + tone.y;
  float y = dot(c, luma);
  c += tone.z * (1. - smoothstep(0., .6, y)) + tone.w * smoothstep(.4, 1., y);
  c = c * (1. + values(gain)) + (1. - c) * values(lift);
  c = pow(max(c, 0.), exp2(-2. * values(gamma))) + values(offset);
  float sat = max(max(c.r, c.g), c.b) - min(min(c.r, c.g), c.b);
  c = mix(vec3(dot(c, luma)), c, chroma.x * (1. + chroma.z * (1. - min(1., sat))));
  c = clamp(c, 0., 1.);
  if (chroma.y != 0. || useBands) c = colorBands(c);
  if (useCurves) {
    float v = dot(c, luma);
    c += texture(curves, vec2((v * 255. + .5) / 256., .5)).r - v;
    vec3 p = (c * 255. + .5) / 256.;
    c = vec3(texture(curves, vec2(p.r, .5)).g,
             texture(curves, vec2(p.g, .5)).b,
             texture(curves, vec2(p.b, .5)).a);
  }
  if (useSecondary) c = adjustCurves(c);
  if (lutMix > 0.) c = mix(c, texture(lut, (c * (lutSize - 1.) + .5) / lutSize).rgb, lutMix);
  return c;
}
void main() {
  vec4 src = texture(image, uv);
  if (filterStage == 1) { result = vec4(qualify(src.rgb)); return; }
  if (filterStage == 2) {
    result = vec4(filtered(vec2(1. / float(textureSize(matteImage, 0).x), 0.)));
    return;
  }
  float mask = key(src.rgb);
  result = vec4(showMatte ? vec3(mask) : mix(src.rgb, correct(src.rgb), amount * mask), src.a);
}
