import { useApplication } from "@scenotion/ui";
import type { AudioHost } from "../../../src/plugins/sdk";
import { engine, levels, mixOf, running } from "../../../editor/narration/audio";
import { BASE, readJson } from "../../../editor/narration/api";
import {
  action, phase, busy, changeMix, current, error, progress, pendingMix, mixError, saveMix, trackLocked,
} from "../../../editor/narration/studio";
import { t } from "../../../editor/i18n/messages";
import { mixerMute, showInspector } from "../../../editor/workspace/shared";
import { installTooltips } from "../../../editor/workspace/tooltips";
import { runtime } from "../../../editor/plugins/state";

export const host: AudioHost = {
  engine, levels, mixOf, running, action, phase, busy, changeMix, current, error, progress, pendingMix,
  mixError, saveMix, trackLocked, mixerMute, showInspector, installTooltips, readJson, t,
  presetsUrl: BASE + "/presets?project=" + encodeURIComponent(runtime.project!),
  usePlayer: () => useApplication().player,
};
