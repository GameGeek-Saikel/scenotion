# 代码切换预设

**简体中文** · [English](./transitions.en.md)

时间轴片段之间的转场见[视频和音频转场](./effects.md)。

预设决定代码编辑、文件切换和注释动画的时长与缓动方式。每类注释保留自己的视觉效果。下表中的时长单位均为秒。

## 代码编辑

`createCodeTransition()` 默认使用 `smooth`。调用 `play(duration?)` 时可以单独指定本次动画的时长。

~~~tsx
const transition = createCodeTransition("snappy");

<CodeStage
  code={before}
  nextCode={after}
  transition={transition}
/>;

yield* transition.play();
~~~

| 预设 | 时长 | 缓动函数 |
| --- | ---: | --- |
| `snappy` | 0.6 | easeOutCubic |
| `smooth` | 1.2 | easeInOutCubic |
| `cinematic` | 1.8 | easeInOutCubic |

传入配置对象时，指定的属性会覆盖 `smooth` 的对应默认值。

~~~tsx
const transition = createCodeTransition({
  duration: 0.9,
  ease: easeInOutCubic,
});
~~~

## 文件切换

`filePreset` 控制标签页擦除动画的时长和缓动方式。标签指示器单独使用弹簧动画。

~~~tsx
<CodeStage
  files={files}
  tabsController={tabs}
  filePreset="quick"
/>;
~~~

| 预设 | 时长 | 缓动函数 |
| --- | ---: | --- |
| `wipe` | 0.9 | easeInOutCubic |
| `quick` | 0.55 | easeOutCubic |

## 注释

`createCodeAnnotations(code, {preset})` 为 `reveal`、`hide` 和 `reposition` 设置默认时长。调用时传入时长即可覆盖预设。

~~~tsx
const annotations = createCodeAnnotations(code, {
  preset: "cinematic",
});

const note = annotations.add({
  kind: "callout",
  range: lines(2, 2),
  label: "fallback path",
});

if (note) yield* note.reveal(); // 使用 cinematic 预设，时长为 0.8 秒
~~~

| 预设 | 显示 | 隐藏 | 移动 |
| --- | ---: | ---: | ---: |
| `quick` | 0.3 | 0.1 | 0.3 |
| `editorial` | 0.5 | 0.15 | 0.45 |
| `cinematic` | 0.8 | 0.3 | 0.7 |

各类注释的显示顺序如下。

- `callout` 先绘制连接线，再显示圆角标签。
- `underline` 绘制下划线。
- `bracket` 依次显示成对的括号框。
- `line` 先横向展开，再显示标签。

## 组合示例

~~~tsx
const transition = createCodeTransition("snappy");
const annotations = createCodeAnnotations(code, { preset: "cinematic" });

<CodeStage
  codeRef={code}
  code={before}
  nextCode={after}
  transition={transition}
  annotations={annotations}
  filePreset="quick"
/>;
~~~

`CodeStage` 先按预设隐藏注释，再根据代码行变更映射注释范围，最后在新锚点重放各类注释的显示动画。
