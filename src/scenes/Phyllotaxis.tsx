import { makeScene2D, Node } from "@motion-canvas/2d";
import { createSignal, linear, useScene } from "@motion-canvas/core";
import { getLocale } from "../i18n";
import story from "../../content/seed-geometry/story.json";

const tau = Math.PI * 2;
const turn = Math.PI * (3 - Math.sqrt(5));
const honey = "#f7c35e";
const leaf = "#a9d9a4";
const paper = "#fff7df";
const clamp = (x: number) => Math.min(1, Math.max(0, x));
const ease = (x: number) => .5 - .5 * Math.cos(Math.PI * clamp(x));
const formulas = [
  "137.508°", "13   /   21", "610", "0° → 58°", "n = 1", "θ = n × α",
  "180°", "120°", "144°", "144° → 137.5°", "1 : 1.618", "137.508°",
  "r ∝ n", "", "r ∝ √n", "", "610", "+ 13", "+ 21", "", "", "± 2°", "34   /   55", "137.508°",
];

function flower(c: CanvasRenderingContext2D, t: number, shot: number, u: number) {
  const natural = shot < 4 || shot >= 21;
  const tilt = shot === 3 ? Math.cos(ease(u) * 1.01) : 1;
  const r = natural ? 344 : 385 + 18 * ease(u);
  const count = shot === 4 ? Math.round(610 - 609 * ease(u * 1.5)) :
    shot === 5 ? 1 + Math.floor(89 * ease(u)) :
    shot < 10 && !natural ? Math.floor(12 + 160 * u) : shot === 16 ? 1 + Math.floor(609 * ease(u)) : 610;
  const angle = shot === 6 ? Math.PI : shot === 7 ? tau / 3 : shot === 8 ? .4 * tau :
    shot === 9 ? .4 * tau + (turn - .4 * tau) * ease(u) : turn;
  c.save();
  const detail = shot === 1 || shot === 2 || shot === 21 || shot === 22;
  const zoom = shot === 2 ? 1.65 + 1.25 * ease(u) : shot === 1 ? 1 + .55 * ease(u) :
    shot === 21 ? 2.1 - .6 * ease(u) : shot === 22 ? 1.5 - .5 * ease(u) : 1;
  c.translate(detail ? 100 * Math.sin(t / 8) : 441, -33);
  c.scale(zoom, zoom);
  c.scale(1, tilt);
  c.rotate(.04 * t);
  if (!natural && shot !== 10 && shot !== 11) {
    for (let k = 0; k < 120; k++) {
      c.rotate(tau / 120);
      c.fillStyle = k % 10 ? "#93b6bb44" : "#ffda9caa";
      c.fillRect(r + 26, -1, k % 10 ? 6 : 17, 2);
    }
  }
  if (shot === 3) {
    for (let z = 35; z > 0; z--) {
      c.beginPath();
      c.ellipse(0, z * 2 * ease(u), 345 - z * 1.1, 345 - z * 1.1, 0, 0, tau);
      c.fillStyle = "hsl(87 36% " + (15 + z * .5) + "%)";
      c.fill();
    }
  }
  const ellipse = (x: number, y: number, w: number, h: number, a: number, fill: string | CanvasGradient) => {
    c.beginPath();
    c.ellipse(x, y, w, h, a, 0, tau);
    c.fillStyle = fill;
    c.fill();
  };
  if (natural) {
    const petal = c.createLinearGradient(285, 0, 485, 0);
    petal.addColorStop(0, "#6b3016");
    petal.addColorStop(.42, "#d78316");
    petal.addColorStop(1, "#ffe180");
    for (let i = 0; i < 55; i++) {
      c.save();
      c.rotate(i * turn);
      const tip = 485 + 24 * Math.sin(i * 3.12 + t * .31);
      c.beginPath();
      c.moveTo(283, 0);
      c.bezierCurveTo(341,-56,430,-52,tip,9);
      c.bezierCurveTo(445,28,369,72,283,0);
      c.fillStyle = petal;
      c.fill();
      c.strokeStyle = "#ffe07160";
      c.lineWidth = 2;
      c.stroke();
      c.beginPath();
      c.moveTo(321, 0);
      c.quadraticCurveTo(386, -11, tip - 8, 8);
      c.stroke();
      c.restore();
    }
    ellipse(0,0,351,351,0,"#392418");
  }
  if (shot === 10 || shot === 11) {
    c.rotate(-.04 * t - Math.PI / 2);
    const division = shot === 10 ? Math.PI + (turn - Math.PI) * ease(u * 1.6) : turn;
    for (const [a,b,color] of [[0,division,honey],[division,tau,leaf]] as const) {
      c.beginPath();
      c.arc(0, 0, r - 35, a + .016, b - .016);
      c.strokeStyle = color;
      c.lineWidth = 30;
      c.stroke();
      c.beginPath();
      c.moveTo(0, 0);
      c.lineTo(Math.cos(a) * (r-55), Math.sin(a) * (r-55));
      c.lineWidth = 2;
      c.stroke();
    }
    if (shot === 10) {
      c.font = "600 48px Georgia";
      c.textAlign = "center";
      c.textBaseline = "middle";
      for (const [a, name, color] of [[division/2,"b",honey],[division/2+Math.PI,"a",leaf]] as const) {
        c.save();
        c.translate(255*Math.cos(a),255*Math.sin(a));
        c.rotate(Math.PI/2);
        c.fillStyle = color;
        c.fillText(name,0,0);
        c.restore();
      }
    } else {
      const sweep = turn * ease(u*1.6);
      c.beginPath();
      c.moveTo(0,0);
      c.arc(0,0,203,0,sweep);
      c.fillStyle = "#ffcd6b55";
      c.fill();
      c.beginPath();
      c.arc(0,0,203,0,sweep);
      c.lineWidth = 5;
      c.strokeStyle = paper;
      c.stroke();
      ellipse(203*Math.cos(sweep),203*Math.sin(sweep),10,10,0,paper);
    }
    ellipse(0,0,10,10,0,honey);
  } else {
    const skip = shot === 17 ? 13 : shot === 18 ? 21 : shot === 1 ? (u < .5 ? 13 : 21) :
      shot === 22 ? (u < .5 ? 34 : 55) : 0;
    const max = shot >= 5 && shot < 10 ? 172 : 610;
    for (let i = count-1; i >= 0; i--) {
      const a = i * angle + (shot === 21 ? .034 * Math.sin(i * 17) * ease(u) : 0);
      const d = r * (shot === 12 ? i / max : Math.sqrt(i / max));
      const x = Math.cos(a) * d;
      const y = Math.sin(a) * d;
      const selected = skip && i % skip === 0 && i <= ease((shot === 1 || shot === 22 ? u * 2 % 1 : u) * 1.4) * max;
      if (natural) {
        const light = 29 + 27 * d / r + 8 * Math.sin(i*77);
        ellipse(x,y,13,10,a,"hsl(" + (25 + 17*d/r) + " 75% " + light + "%)");
        ellipse(x-2,y-2,8,6,a, selected ? paper : "#4b291a");
        ellipse(x-5,y-5,3,2,a, selected ? paper : "#ffdb7c");
      } else {
        const size = shot === 4 && !i ? 11 + 28 * ease(u) : shot === 12 ? 6 : shot < 10 ? 8 : 10;
        if (selected) ellipse(x,y,21,21,a,"#ffd58940");
        ellipse(x,y,size,size,0,selected ? paper : skip ? "#36616b" : i === count-1 ? paper : i % 13 ? honey : leaf);
      }
    }
    if (skip) {
      c.beginPath();
      const progress = shot === 1 || shot === 22 ? u * 2 % 1 : u;
      for (let i=0; i<max * ease(progress*1.4); i+=skip) {
        const d = r * Math.sqrt(i/max);
        c.lineTo(d*Math.cos(i*angle), d*Math.sin(i*angle));
      }
      c.lineWidth = 5;
      c.strokeStyle = paper;
      c.stroke();
    }
  }
  c.restore();
}

export default makeScene2D(function* (view) {
  const time = createSignal(0);
  const shot = useScene().variables.get("shotNumber", 1);
  class Plate extends Node {
    protected override draw(c: CanvasRenderingContext2D) {
      // A dissolve needs two independent pictures even when both clips use this scene.
      const i = Math.max(0, Math.min(story.length - 1, Math.round(shot()) - 1));
      const u = clamp(time() / 9);
      const t = i * 9 + time();
      const zh = getLocale() === "zh-CN";
      const { width, height } = c.canvas;
      c.save();
      c.setTransform(width/1920,0,0,height/1080,width/2,height/2);
      const sky = c.createRadialGradient(350,-50,40,400,0,1400);
      sky.addColorStop(0,"#193541");
      sky.addColorStop(.65,"#09151e");
      sky.addColorStop(1,"#050b12");
      c.fillStyle = sky;
      c.fillRect(-960,-540,1920,1080);
      const label = (s: string, x: number, y: number, px: number, color: string, font = "Arial") => {
        c.font = "600 " + px + "px " + font + ", Microsoft YaHei, sans-serif";
        c.fillStyle = color;
        c.fillText(s,x,y,815);
      };
      flower(c,t,i,u);
      if ([1,2,21,22].includes(i)) {
        const shade = c.createLinearGradient(0,-540,0,540);
        shade.addColorStop(0,"#041713f8");
        shade.addColorStop(.125,"#041713ba");
        shade.addColorStop(.33,"#04171300");
        shade.addColorStop(.68,"#04171300");
        shade.addColorStop(1,"#041713ec");
        c.fillStyle = shade;
        c.fillRect(-960,-540,1920,1080);
        label("0" + (i < 4 ? "1" : "4") + "     /     " + story[i][zh ? 0 : 1], -846,-418,42,paper);
        label(formulas[i], 551,-418,49,honey,"Georgia");
        if (i === 2 || i === 21) {
          const x = -170 + 90 * ease(u);
          c.beginPath();
          c.arc(x, -50, 99, 0, tau);
          c.strokeStyle = paper;
          c.lineWidth = 3;
          c.stroke();
          c.beginPath();
          c.moveTo(x + 70, -120);
          c.lineTo(x + 175, -225);
          c.lineTo(x + 460, -225);
          c.stroke();
          const note = i === 2 ? (zh ? "一朵管状花" : "Disk floret") : (zh ? "角度扰动" : "Angle variation");
          c.fillStyle = "#041713ed";
          c.fillRect(x + 174, -291, 286, 65);
          label(note, x + 192, -247, 32, paper);
        }
        c.restore();
        return;
      }
      label("H E L I A N T H U S       /       " + String(i+1).padStart(2,"0"),-810,-397,24,leaf);
      const x = -810 + 23 * (1-ease(u*6));
      const title = i === 0 ? (zh ? "一粒种子的几何" : "Seed Geometry") : story[i][zh ? 0 : 1];
      label(title, x,-88,zh ? 84 : title.length > 18 ? 64 : 83,paper, "Georgia");
      const section = i < 4 ? "01    /    OBSERVATION" : i < 12 ? "02    /    ROTATION" :
        i < 17 ? "03    /    AREA" : "04    /    PATTERNS";
      label(i === 0 ? (zh ? "花盘里的路" : "Paths in a flower") : section, x,-197,30,leaf);
      label(formulas[i], x,87,86,honey,"Georgia");
      if (i === 10) label("(a + b) / a  =  a / b", x,173,48,leaf,"Georgia");
      c.fillStyle = "#e9bb78";
      if (i !== 12 && i !== 14) c.fillRect(-810,230,160 * ease(u * 2),3);
      if (i === 23) {
        c.fillStyle = "rgba(3,14,14," + ease((u - .78) / .22) + ")";
        c.fillRect(-960,-540,1920,1080);
      }
      c.restore();
    }
  }
  view.add(new Plate({}));
  yield* time(9, 9, linear);
});
