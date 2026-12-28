// Generated from plugins/*/plugin.json and CLIFF by scripts/build/catalogs.mjs.
import type { Plugin } from "./manifest";
export const ids = {
  "audio": "scenotion.mixer",
  "videoTracks": "scenotion.video-tracks",
  "appearance": "scenotion.appearance",
  "code": "scenotion.code",
  "three": "scenotion.three",
  "math": "scenotion.math",
  "cliff": "scenotion.cliff",
  "ui": "scenotion.ui-locales",
  "video": "scenotion.video-locales",
  "color": "scenotion.color",
  "hardware": "scenotion.hardware",
  "formats": "scenotion.formats",
  "storyboard": "scenotion.storyboard",
  "cover": "scenotion.cover",
  "effects": "scenotion.effects",
  "ai": "scenotion.ai"
} as const;
export const builtins: Plugin[] = [
  {
    "id": "scenotion.mixer",
    "name": "音频轨道扩展",
    "author": "Saikel-Orado-Liu",
    "category": "音频",
    "group": "创作工具",
    "description": "平衡旁白、原声和音乐，监听混音电平",
    "version": "1.0.0",
    "api": "^1.0.0",
    "entries": {
      "editor": "src/editor.ts",
      "mix": "src/mix.ts",
      "worklet": "src/worklet.ts"
    },
    "provides": [
      "audio"
    ],
    "icon": "icon.svg",
    "previews": [
      "previews/equalizer.png",
      "previews/mixer.png"
    ]
  },
  {
    "id": "scenotion.video-tracks",
    "name": "视频轨道扩展",
    "author": "Saikel-Orado-Liu",
    "category": "视频",
    "group": "创作工具",
    "description": "一次调整整轨画面，或统一变换合成结果",
    "version": "1.0.0",
    "api": "^1.0.0",
    "entries": {
      "render": "src/render.ts"
    },
    "optional": {
      "scenotion.appearance": "^1",
      "scenotion.ui-locales": "^1",
      "scenotion.video-locales": "^1",
      "scenotion.effects": "^1",
      "scenotion.color": "^1",
      "scenotion.hardware": "^1"
    },
    "icon": "icon.svg",
    "previews": [
      "previews/video-tracks.png"
    ]
  },
  {
    "id": "scenotion.appearance",
    "name": "界面外观",
    "author": "Saikel-Orado-Liu",
    "category": "界面",
    "group": "工作环境",
    "description": "按剪辑习惯安排卡片、控件和快捷键",
    "version": "1.0.0",
    "api": "^1.0.0",
    "entries": {
      "editor": "src/editor.ts"
    },
    "provides": [
      "appearance"
    ],
    "icon": "icon.svg",
    "previews": [
      "previews/dark.png",
      "previews/light.png",
      "previews/style.png"
    ]
  },
  {
    "id": "scenotion.code",
    "name": "代码演示动效包",
    "author": "Saikel-Orado-Liu",
    "category": "动效",
    "group": "创作工具",
    "description": "用七个预设演示代码高亮、差异对比、滚动、文件切换和注释",
    "version": "1.0.0",
    "api": "^1.0.0",
    "entries": {
      "render": "src/render.ts"
    },
    "motions": [
      "CodeWorkflow",
      "CodeDiffScene",
      "CodeScrollScene",
      "CodeTabsScene",
      "CodeAnnotations",
      "CodeTransitionDebug",
      "CodeSeedAlgorithm"
    ],
    "icon": "icon.svg",
    "previews": [
      "previews/code.png",
      "previews/code-inspector.png"
    ]
  },
  {
    "id": "scenotion.three",
    "name": "三维动效扩展",
    "author": "Saikel-Orado-Liu",
    "category": "动效",
    "group": "创作工具",
    "description": "用 Three.js 编排模型、灯光和镜头运动",
    "version": "1.0.0",
    "api": "^1.0.0",
    "entries": {
      "render": "src/render.ts"
    },
    "optional": {
      "scenotion.ui-locales": "^1",
      "scenotion.video-locales": "^1"
    },
    "icon": "icon.svg",
    "previews": [
      "previews/three.png"
    ]
  },
  {
    "id": "scenotion.math",
    "name": "数学与算法动效包",
    "author": "Saikel-Orado-Liu",
    "category": "动效",
    "group": "创作工具",
    "description": "把公式、函数图和算法步骤做成可播放的演示",
    "version": "1.0.0",
    "api": "^1.0.0",
    "entries": {
      "render": "src/render.ts"
    },
    "optional": {
      "scenotion.ui-locales": "^1",
      "scenotion.video-locales": "^1",
      "scenotion.three": "^1"
    },
    "icon": "icon.svg",
    "previews": [
      "previews/math.png"
    ]
  },
  {
    "id": "scenotion.cliff",
    "name": "CLIFF",
    "author": "Saikel-Orado-Liu",
    "category": "基础服务",
    "group": "本地化",
    "description": "读取并校验界面和视频共用的 CLIFF 翻译文件",
    "version": "1.0.0",
    "api": "^1.0.0",
    "entries": {
      "shared": "src/shared.ts"
    },
    "icon": "icon.svg",
    "iconLight": "icon-light.svg",
    "previews": [
      "previews/cliff.png"
    ]
  },
  {
    "id": "scenotion.ui-locales",
    "name": "界面语言",
    "author": "Saikel-Orado-Liu",
    "category": "界面",
    "group": "本地化",
    "description": "单独切换编辑器语言，为项目补充界面译文",
    "version": "1.0.0",
    "api": "^1.0.0",
    "entries": {
      "editor": "src/editor.ts"
    },
    "requires": {
      "scenotion.cliff": "^1.0.0"
    },
    "icon": "icon.svg",
    "previews": [
      "previews/language.png"
    ]
  },
  {
    "id": "scenotion.video-locales",
    "name": "视频本地化",
    "author": "Saikel-Orado-Liu",
    "category": "视频",
    "group": "本地化",
    "description": "在同一条时间轴上对照不同语言的成片",
    "version": "1.0.0",
    "api": "^1.0.0",
    "entries": {
      "render": "src/render.ts"
    },
    "provides": [
      "video"
    ],
    "requires": {
      "scenotion.cliff": "^1.0.0"
    },
    "icon": "icon.svg",
    "previews": [
      "previews/video.png"
    ]
  },
  {
    "id": "scenotion.color",
    "name": "色彩管理",
    "author": "Saikel-Orado-Liu",
    "category": "视频",
    "group": "媒体处理",
    "description": "逐镜头校色，再为整条时间轴统一风格",
    "version": "1.0.0",
    "api": "^1.0.0",
    "entries": {
      "render": "src/render.ts",
      "editor": "src/editor.tsx"
    },
    "provides": [
      "color"
    ],
    "optional": {
      "scenotion.appearance": "^1",
      "scenotion.ui-locales": "^1"
    },
    "icon": "icon.svg",
    "previews": [
      "previews/grading.png",
      "previews/color.png"
    ]
  },
  {
    "id": "scenotion.hardware",
    "name": "硬件加速",
    "author": "Saikel-Orado-Liu",
    "category": "媒体",
    "group": "媒体处理",
    "description": "选择 GPU 加速解码、转码和导出",
    "version": "1.0.0",
    "api": "^1.0.0",
    "entries": {
      "editor": "src/editor.ts"
    },
    "icon": "icon.svg",
    "previews": [
      "previews/hardware.png"
    ]
  },
  {
    "id": "scenotion.formats",
    "name": "格式扩展",
    "author": "Saikel-Orado-Liu",
    "category": "媒体",
    "group": "媒体处理",
    "description": "扩展素材导入格式和成片、封面编码选项",
    "version": "1.0.0",
    "api": "^1.0.0",
    "entries": {
      "shared": "src/shared.ts"
    },
    "icon": "icon.svg",
    "previews": [
      "previews/formats.png"
    ]
  },
  {
    "id": "scenotion.storyboard",
    "name": "脚本与分镜",
    "author": "Saikel-Orado-Liu",
    "category": "视频",
    "group": "创作工具",
    "description": "把文稿拆成镜头，在时间尺上对照分镜",
    "version": "1.0.0",
    "api": "^1.0.0",
    "entries": {
      "editor": "src/editor.tsx"
    },
    "optional": {
      "scenotion.appearance": "^1",
      "scenotion.ui-locales": "^1"
    },
    "icon": "icon.svg",
    "previews": [
      "previews/storyboard.png",
      "previews/storyboard-capture.png",
      "previews/storyboard-marker.png",
      "previews/storyboard-view.png"
    ]
  },
  {
    "id": "scenotion.cover",
    "name": "封面制作",
    "author": "Saikel-Orado-Liu",
    "category": "视频",
    "group": "创作工具",
    "description": "用同一份图层设计制作多种比例的封面",
    "version": "1.0.0",
    "api": "^1.0.0",
    "entries": {
      "editor": "src/editor.tsx"
    },
    "optional": {
      "scenotion.appearance": "^1",
      "scenotion.ui-locales": "^1",
      "scenotion.video-locales": "^1",
      "scenotion.formats": "^1",
      "scenotion.code": "^1"
    },
    "icon": "icon.svg",
    "previews": [
      "previews/cover.png",
      "previews/cover-export.png",
      "previews/cover-guides.png",
      "previews/cover-encoding.png"
    ]
  },
  {
    "id": "scenotion.effects",
    "name": "特效库",
    "author": "Saikel-Orado-Liu",
    "category": "视频",
    "group": "创作工具",
    "description": "在剪辑点添加视频转场或音频淡变",
    "version": "1.0.0",
    "api": "^1.0.0",
    "entries": {
      "render": "src/render.ts",
      "editor": "src/editor.tsx"
    },
    "transitions": [
      {
        "kind": "video",
        "id": "scenotion.effects/dissolve",
        "title": "fxDissolve",
        "duration": 1
      },
      {
        "kind": "video",
        "id": "scenotion.effects/black",
        "title": "fxBlack",
        "duration": 1
      },
      {
        "kind": "video",
        "id": "scenotion.effects/white",
        "title": "fxWhite",
        "duration": 1
      },
      {
        "kind": "video",
        "id": "scenotion.effects/wipe",
        "title": "fxWipe",
        "duration": 1,
        "fields": {
          "direction": {
            "label": "fxDirection",
            "min": 0,
            "max": 3,
            "step": 1,
            "initial": 0,
            "options": [
              "fxLeft",
              "fxRight",
              "fxUp",
              "fxDown"
            ]
          },
          "softness": {
            "label": "fxSoftness",
            "min": 0,
            "max": 100,
            "step": 1,
            "initial": 8
          }
        }
      },
      {
        "kind": "video",
        "id": "scenotion.effects/push",
        "title": "fxPush",
        "duration": 1,
        "fields": {
          "direction": {
            "label": "fxDirection",
            "min": 0,
            "max": 3,
            "step": 1,
            "initial": 0,
            "options": [
              "fxLeft",
              "fxRight",
              "fxUp",
              "fxDown"
            ]
          }
        }
      },
      {
        "kind": "audio",
        "id": "scenotion.effects/linear",
        "title": "fxLinearFade",
        "duration": 0.5,
        "curve": "linear"
      },
      {
        "kind": "audio",
        "id": "scenotion.effects/power",
        "title": "fxPowerFade",
        "duration": 0.5,
        "curve": "equalPower"
      }
    ],
    "optional": {
      "scenotion.appearance": "^1",
      "scenotion.ui-locales": "^1",
      "scenotion.video-locales": "^1",
      "scenotion.mixer": "^1",
      "scenotion.color": "^1",
      "scenotion.hardware": "^1"
    },
    "icon": "icon.svg",
    "previews": [
      "previews/effects.png"
    ]
  },
  {
    "id": "scenotion.ai",
    "name": "AI 视频制作",
    "author": "Saikel-Orado-Liu",
    "category": "视频",
    "group": "创作工具",
    "description": "通过 MCP 让外部 AI 协助分镜、剪辑和审片",
    "version": "1.0.0",
    "api": "^1.0.0",
    "entries": {
      "editor": "src/editor.tsx",
      "server": "src/server/index.ts"
    },
    "optional": {
      "scenotion.cliff": "^1",
      "scenotion.ui-locales": "^1",
      "scenotion.video-locales": "^1",
      "scenotion.mixer": "^1",
      "scenotion.video-tracks": "^1",
      "scenotion.code": "^1",
      "scenotion.three": "^1",
      "scenotion.math": "^1",
      "scenotion.color": "^1",
      "scenotion.formats": "^1",
      "scenotion.hardware": "^1",
      "scenotion.storyboard": "^1",
      "scenotion.cover": "^1",
      "scenotion.effects": "^1"
    },
    "settings": {
      "tier": {
        "type": "select",
        "label": "接入的 AI",
        "default": "pro",
        "options": [
          "pro",
          "flash"
        ],
        "globalOnly": true
      },
      "mode": {
        "type": "select",
        "label": "授权方式",
        "default": "standard",
        "options": [
          "standard",
          "step",
          "auto"
        ]
      },
      "budget": {
        "type": "number",
        "label": "每页上下文字数",
        "min": 512,
        "max": 64000,
        "default": 6000
      },
      "height": {
        "type": "number",
        "label": "审片代理高度上限",
        "min": 144,
        "max": 1080,
        "default": 540
      }
    },
    "icon": "icon.svg",
    "previews": [
      "previews/ai.png"
    ]
  }
];
