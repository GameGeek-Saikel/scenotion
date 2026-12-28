import type { Layer } from "../../../../src/narration/cover";
import { t } from "../../../../editor/i18n/messages";

export const exampleHTML = '<div class="title">Scenotion</div>';
export const exampleCSS = `.title {
  height: 100%;
  display: grid;
  place-items: center;
  font: 800 15cqw/1 system-ui;
  color: white;
  background: linear-gradient(130deg, #162342, #6e42c2);
  animation: rise 1s ease-out both;
}
@keyframes rise {
  from { opacity: 0; transform: translateY(30%); }
  to { opacity: 1; transform: translateY(0); }
}`;
export const exampleSVG = `<svg viewBox="0 0 640 360" xmlns="http://www.w3.org/2000/svg">
  <rect width="640" height="360" fill="#132543"/>
  <circle cx="420" cy="140" r="68" fill="#ffb363"/>
  <path d="M0 320L184 115L420 325L640 215V360H0Z" fill="#489192"/>
  <path d="M0 245L273 330L495 195L640 270V360H0Z" fill="#255466"/>
</svg>`;

const tags = new Set(("div span section main article header footer h1 h2 h3 h4 h5 h6 pre code b strong i em " +
  "p small br hr ul ol li sub sup style svg g defs symbol use path rect circle ellipse polygon polyline line " +
  "text tspan textpath lineargradient radialgradient stop pattern clippath mask filter fegaussianblur " +
  "feoffset fedropshadow fecolormatrix femerge femergenode animate animatetransform animatemotion mpath title").split(" "));

export async function loadImage(url: string) {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

// Never mount project markup in the editor. The sandbox has no scripts or external resources.
// Freeze CSS animation properties before serializing to a self-contained SVG image.
export async function codeStill(layer: Layer, width: number, height: number, scale: number) {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-same-origin");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;left:-100000px;top:0;border:0;pointer-events:none";
  frame.width = String(width);
  frame.height = String(height);
  frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><body></body>`;
  const ready = new Promise<void>(resolve => { frame.onload = () => resolve(); });
  document.body.append(frame);
  try {
    await ready;
    const doc = frame.contentDocument!;
    const template = doc.createElement("template");
    template.innerHTML = layer.code ?? "";
    const content = template.content;
    for (const item of content.querySelectorAll("*")) {
      if (!tags.has(item.localName.toLowerCase())) {
        item.remove();
        continue;
      }
      for (const { name, value } of Array.from(item.attributes)) {
        if (/^(on|src|is$|form|xmlns:)/i.test(name) || (/href$/i.test(name) && !value.startsWith("#")))
          item.removeAttribute(name);
      }
    }
    if (layer.kind === "svg" && !content.querySelector("svg")) throw Error(t("cvCodeError"));
    const svgRoot = content.querySelector("svg");
    if (layer.kind === "svg" && svgRoot && !svgRoot.hasAttribute("preserveAspectRatio"))
      svgRoot.setAttribute("preserveAspectRatio", "xMidYMid slice");
    const root = doc.createElement("div");
    root.style.cssText = "width:100%;height:100%;overflow:hidden;container-type:inline-size";
    const style = doc.createElement("style");
    style.textContent = "body{margin:0} div>svg:only-of-type{width:100%;height:100%}\n" + (layer.css ?? "");
    root.append(style, content);
    doc.body.style.cssText = "width:100vw;height:100vh;margin:0";
    doc.body.append(root);
    const time = layer.time ?? 0;
    for (const animation of doc.getAnimations()) {
      animation.pause();
      animation.currentTime = time * 1000;
    }
    for (const animation of doc.getAnimations()) {
      const effect = animation.effect as KeyframeEffect;
      const target = effect.target as HTMLElement;
      if (!target?.style) continue;
      const computed = doc.defaultView!.getComputedStyle(target);
      const keys = new Set(effect.getKeyframes().flatMap(key => Object.keys(key)));
      for (const key of keys) {
        const cssKey = key.replace(/[A-Z]/g, c => "-" + c.toLowerCase());
        const value = computed.getPropertyValue(cssKey);
        if (value) target.style.setProperty(cssKey, value, "important");
      }
    }
    for (const a of root.querySelectorAll("animate, animateTransform, animateMotion")) {
      const begin = a.getAttribute("begin") ?? "0s";
      if (/^-?[\d.]+m?s$/.test(begin))
        a.setAttribute("begin", String(parseFloat(begin) / (begin.endsWith("ms") ? 1000 : 1) - time) + "s");
    }
    const freeze = doc.createElement("style");
    freeze.textContent = "*{animation:none!important;transition:none!important}";
    root.append(freeze);
    const markup = new XMLSerializer().serializeToString(root);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(width * scale)}" height="${Math.round(height * scale)}" viewBox="0 0 ${width} ${height}"><foreignObject width="${width}" height="${height}">${markup}</foreignObject></svg>`;
    return await loadImage("data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg));
  } finally {
    frame.remove();
  }
}
