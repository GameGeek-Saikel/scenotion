const length = 9;
export const background = "#08131c";
export const gold = "#f2be72";
const turn = Math.PI * (3 - Math.sqrt(5));
const pearl = "#fff1d7", cyan = "#94d6d5";
const lights = {
  key: { kind: "light", type: "directional", color: "#ffe7c7", position: [4,5,3], intensity: 3.4 },
  rim: { kind: "light", type: "directional", color: "#8fd9ff", position: [-4,1,-3], intensity: 4 },
  fill: { kind: "light", type: "ambient", color: "#e1ecff", intensity: .58 },
};
const objects = { ...lights };
const disk = { ...lights };
const bloom = {};
for (let i = 0; i < 89; i++) {
  const a = i * turn, r = 1.43 * Math.sqrt(i / 89);
  disk["seed" + i] = { kind: "mesh", shape: "sphere", dimensions: [.27,.27,.48],
    position: [Math.cos(a)*r,Math.sin(a)*r,.18 - .13*r*r], rotation: [0,0,a * 180/Math.PI],
    roughness: .46, color: i % 13 ? "#ce8538" : pearl, scale: .24 };
  bloom["grow" + i] = { target: "seed" + i, at: i*.032, duration: 1.6, ease: "out", to: { scale: 1 } };
}
for (let i = 0; i < 34; i++) {
  const a = Math.PI * i / 17;
  disk["petal" + i] = { kind: "mesh", shape: "sphere", dimensions: [1.3,.3,.09],
    position: [Math.cos(a)*1.9,Math.sin(a)*1.9,-.25], rotation: [0,0,a*180/Math.PI], color: gold };
}

// Build each experiment as a separate editable graph. Numbering follows the order of insertion.
function experiment(angle, rays) {
  const position = [320,-30,0];
  const objects = {
    rim: { kind: "circle", position, radius: 365, color: cyan, stroke: 2, opacity: .48 },
    orbit: { kind: "circle", position, radius: 318, color: "#527683", stroke: 1 },
    sweep: { kind: "vector", position, to: [1,0], unit: 365, stroke: 4, color: pearl },
    angle: { kind: "text", text: angle + "°", fontSize: 136, color: pearl, position: [-480,-92,0] },
    ratio: { kind: "formula", lines: [angle + "/360", (angle === 144 ? "2" : "1") + "/" + rays],
      progress: 0, fontSize: 72, color: gold, position: [-480,70,0] },
  };
  const steps = {
    simplify: { target: "ratio", at: 2, duration: 1.2, to: { progress: 1 } },
    spin: { target: "sweep", at: 0, duration: 8, to: { angle: -angle * rays * 2 } },
  };
  for (let i = 0; i <= 2*rays; i++) {
    const a = angle * i * Math.PI / 180;
    const at = 8 * i / (2*rays);
    const r = 70 + 246 * i / (2*rays);
    const target = "point" + i;
    objects[target] = { kind: "circle", position: [320+r*Math.cos(a),-30-r*Math.sin(a),0],
      radius: 8, stroke: 15, color: i < rays ? gold : cyan, opacity: 0 };
    steps[target] = { target, at, duration: .25, to: { opacity: 1 } };
    if (i < rays) {
      const id = "ray" + i;
      objects[id] = { kind: "vector", position, to: [Math.cos(a),Math.sin(a)], unit: 356,
        color: gold, opacity: .65, stroke: 3, progress: 0 };
      steps[id] = { target: id, at, duration: 1, to: { progress: 1 } };
    }
  }
  return { name: "Rotation · " + angle + "°", duration: length, background, objects, steps };
}

function division(short) {
  const position = [-350,-34,0];
  const formula = short ? ["360° / φ^2", "137.508°"] : ["(a+b)/a = a/b", "φ ≈ 1.618"];
  const arc = (start,end,color) => ({ kind: "plot", position, color, stroke: 25, unit: 330, progress: 0,
    points: Array.from({ length: 121 }, (_,i) => {
      const a = start + (end-start)*i/120;
      return [Math.sin(a),Math.cos(a)];
    }) });
  return { name: short ? "Golden angle" : "Golden ratio", background, duration: length, objects: {
    guide: { kind: "circle", position, radius: 371, stroke: 2, color: cyan, opacity: .44 },
    long: { ...arc(turn+.02,2*Math.PI-.02,cyan), opacity: short ? .3 : 1 },
    short: arc(.02,turn-.02,gold),
    north: { kind: "vector", position, color: pearl, to: [0,1], unit: 304, stroke: 3 },
    radius: { kind: "vector", position, color: gold, to: [0,1], unit: 304, stroke: 4 },
    proof: { kind: "formula", lines: formula, color: pearl, position: [410,-35,0], fontSize: 83, progress: 0 },
    ...(short ? {} : {
      a: { kind: "text", text: "a", position: [-545,40,0], fontSize: 58, color: cyan },
      b: { kind: "text", text: "b", position: [-168,-110,0], fontSize: 58, color: gold },
    }),
  }, steps: {
    rotate: { target: "radius", at: 0, duration: 4, ease: "smooth", to: { angle: turn*180/Math.PI } },
    trace: { target: "short", at: 0, duration: 4, ease: "smooth", to: { progress: 1 } },
    complete: { target: "long", at: 1, duration: 5, to: { progress: 1 } },
    solve: { target: "proof", at: 4.1, duration: 1.1, to: { progress: 1 } },
  } };
}
for (let i = 0; i < 110; i++) {
  const y = 1 - (i + .5) / 55;
  const a = i * Math.PI * (3 - Math.sqrt(5));
  const r = Math.sqrt(1 - y * y);
  objects["p" + i] = { kind: "mesh", shape: "sphere", color: i % 13 ? gold : "#98e2bd",
    dimensions: [.165, .165, .165], position: [r * Math.cos(a) * 1.4, y * 1.4, r * Math.sin(a) * 1.4] };
}
export const scenes = {
  capitulum: { name: "Flower head · relief", duration: length, background, objects: disk,
    camera: { position: [0,0,7.6], fov: 49 }, steps: { ...bloom,
      tilt: { target: "camera", at: 0, duration: 9, ease: "smooth", to: { position: [2.3,-5.8,3.9], fov: 48 } },
    } },
  half: experiment(180,2), third: experiment(120,3), fifths: experiment(144,5),
  ratio: division(false), angle: division(true),
  focus: { name: "Optical register", duration: length, objects: {
    circle: { kind: "circle", radius: 154, stroke: 2, color: pearl, progress: 0 },
    tick: { kind: "plot", points: [[110,110],[220,220],[380,220]], color: gold, stroke: 3, unit: 1, progress: 0 },
    spot: { kind: "circle", radius: 5, stroke: 8, position: [380,-220,0], color: pearl, opacity: 0 },
  }, steps: {
    lens: { target: "circle", at: 0, duration: 2.5, to: { progress: 1 } },
    trace: { target: "tick", at: 1.4, duration: 1.8, to: { progress: 1 } },
    reveal: { target: "spot", at: 3, duration: .4, to: { opacity: 1 } },
  } },
  pollen: { name: "Pollen · drift", duration: length, objects: {}, steps: {} },
  globe: { name: "Spherical spiral", duration: length, background, objects,
    camera: { position: [0, 1, 5], fov: 52 }, steps: {
      orbit: { target: "camera", at: 0, duration: length, ease: "smooth", to: { position: [4, -1, 3] } },
    } },
  area: { name: "Area proof", duration: length, background, objects: {
    grid: { kind: "axes", x: [-5,5], y: [-3,3], unit: 100, grid: true,
      color: "#8dcab1", position: [0,-110,0], opacity: .25, stroke: 2 },
    initial: { kind: "circle", radius: 105, color: "#8dcab1", position: [0,-110,0], opacity: .8 },
    radius: { kind: "vector", to: [1,0], unit: 105, color: "#fff3dd", position: [0,-110,0], stroke: 4 },
    disk: { kind: "circle", radius: 105, color: gold, position: [0, -110, 0] },
    proof: { kind: "formula", lines: ["A = π r^2", "A = π (2r)^2", "A = 4 π r^2"],
      position: [0, 230, 0], fontSize: 74, color: "#fff3dd", progress: 0 },
  }, steps: {
    lengthen: { target: "radius", at: 2, duration: 4, to: { scale: 2 } },
    grow: { target: "disk", at: 2, duration: 4, to: { scale: 2 } },
    solve: { target: "proof", at: 2, duration: 3.4, to: { progress: 1 } },
  } },
  sequence: { name: "Fibonacci", duration: length, background, objects: {
    terms: { kind: "array", values: [1,1,2,3,5,8,13,21,34,55], fontSize: 48, color: gold, progress: 0 },
    sum: { kind: "formula", lines: ["8 + 13 = 21", "13 + 21 = 34"], fontSize: 74,
      position: [0,-200,0], color: "#fff3dd", progress: 0 },
  }, steps: {
    trace: { target: "terms", at: 0, duration: 8, to: { progress: 1 } },
    advance: { target: "sum", at: 4, duration: .8, to: { progress: 1 } },
  } },
};
for (const root of [false,true]) {
  const position = [-800,300,0];
  scenes[root ? "root" : "linear"] = {
    name: root ? "Radius · square root" : "Radius · linear", duration: length,
    objects: {
      axis: { kind: "plot", position, unit: 1, stroke: 2, color: cyan, points: [[0,155],[0,0],[490,0]] },
      growth: { kind: "plot", position, unit: 1, stroke: 5, color: gold, progress: 0,
        points: Array.from({length: 81}, (_,i) => [6*i, 140*(root ? Math.sqrt(i/80) : i/80)]) },
      index: { kind: "text", text: "n", fontSize: 34, position: [-278,300,0], color: pearl },
      radius: { kind: "text", text: "r", fontSize: 34, position: [-829,150,0], color: pearl },
    },
    steps: { sketch: { target: "growth", at: .3, duration: 7.8, to: { progress: 1 } } },
  };
}
for (let i = 0; i < 52; i++) {
  const x = 1820 * ((i * .618034) % 1) - 895, y = 1100 * ((i * .414214) % 1) - 445;
  const target = "grain" + i;
  const radius = 1 + i % 4;
  scenes.pollen.objects[target] = { kind: "circle", radius, stroke: radius * 1.9,
    position: [x,y,0], opacity: .15 + .07*(i%7), color: i%3 ? gold : pearl };
  scenes.pollen.steps[target] = { target, at: 0, duration: 9,
    to: { position: [x + 110*Math.sin(i), y - 122 - i*4, 0] } };
}
export const specials = { 3: "capitulum", 6: "half", 7: "third", 8: "fifths", 10: "ratio", 11: "angle", 13: "area", 19: "sequence", 20: "globe" };

export const edits = [4,10,13,19,20,21,23].map(i => ({
  op: "transition", kind: "video", left: "view-" + (i-1), right: "view-" + i,
  value: {
    preset: "scenotion.effects/" + (i === 4 ? "wipe" : i === 10 ? "push" : "dissolve"),
    duration: .6, ease: "smooth", ...(i === 4 && { params: { direction: 0, softness: 6 } }),
    ...(i === 10 && { params: { direction: 0 } }),
  },
}));

export const direction = [
  "从花盘与蜜蜂的逆光微距开场。细小的花粉上浮，片名在暗部浮现，随后让出画面。",
  "切到花盘正面并缓慢推进。白线先连接编号相差十三的点，再反向追踪相差二十一的点。",
  "切回实拍。焦点圈在花盘中央划开，视线从蜜蜂移向密集的管状花。",
  "三维花盘从内向外长出八十九颗花心，镜头移到侧面，用轮廓光强调起伏。",
  "用横向划像从自然色过渡到点阵，再将六百一十个点逐步收至一个。",
  "由中心向外添加点，交替展示转角和半径两个量，角度公式留在左侧。",
  "把转角固定为一百八十度。新增的点沿一条直线向两端伸展。",
  "保持相同构图，把转角换成一百二十度。画面只剩三条射线。",
  "切换到一百四十四度，观察五条辐射线，以及射线之间留出的空白。",
  "从一百四十四度连续调到约一百三十七点五度，让射线逐渐弯曲。",
  "推移到圆弧图。用不同颜色区分长弧和短弧，保留两段长度的比例式。",
  "沿短弧转动半径，终点停在黄金角处，读数保留三位小数。",
  "角度不变，左下角画出半径与编号的正比关系，观察中心过密和边缘过疏。",
  "叠化至坐标网格。固定小圆作为参照，半径向量与外圆同步放大，分步推导面积。",
  "换成平方根半径，观察点之间的空隙。对比左下角的增长曲线与第十三镜的直线。",
  "切入代码编辑器。依次高亮角度、半径和直角坐标换算，最后落到绘点函数。",
  "回到点阵。从中心逐点生成整个花盘，在观众找到螺线之前不画辅助线。",
  "压暗其余点，只照亮间隔十三的一组点，沿相同编号步长描出第一条弧。",
  "保持机位，只更换步长。让第二条弧沿相反方向展开。",
  "叠化到数列。移动高亮框，并把两组相邻项的加法放在上方。",
  "叠化至一百一十个球体组成的球面。相机绕行，观察前后遮挡和透视。",
  "叠化至真实花盘，用微距与模型对照。观察花心逐渐变得难以辨认的边界。",
  "缓慢后拉，先后标出间隔三十四和五十五的两组点，让观众再次尝试计数。",
  "螺旋状的金色种子向四周散开，片名在中央显现，最后两秒淡出。",
];

export function soundDirection(index) {
  if ([4,10,13,19,21].includes(index)) return "切点前的气流声缓慢涌入，过画面后迅速消退，留出旁白空间。";
  if ([6,7,8].includes(index)) return "让短促的种壳触纸声与射线上的落点同步，风声保持连续。";
  if (index === 0) return "风声用三秒淡入。片名浮现时进第一句旁白。";
  if (index === 23) return "保留结尾提问后的停顿。最后六秒让风声逐渐淡出。";
  if (index === 15)
    return "连续铺底的风声保持低电平。等旁白读完，留出阅读公式或代码的时间。";
  if (index === 20) return "保持风声连续，让旁白结束后的镜头运动带出下一镜。";
  return "镜头开始后三百毫秒进旁白。让风声跨过剪辑点。";
}
