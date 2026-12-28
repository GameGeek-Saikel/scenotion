import { NarrationWaveform } from "@scenotion/ui";
import { h } from "preact";
import { t } from "../i18n/messages";
import { time } from "../workspace/shared";

/** Use the same decoded peaks as the timeline. The range handles keyboard and pointer seeking. */
export function Waveform({ url, position, duration, seek }: {
  url: string;
  position: number;
  duration: number;
  seek(seconds: number): void;
}) {
  return h("div", { class: "narration-waveform" },
    h(NarrationWaveform, { url }),
    h("span", { style: { width: (duration ? 100 * position / duration : 0) + "%" } }),
    h("input", {
      type: "range", min: 0, max: duration, step: .01, value: position,
      "aria-label": t("monitorTake"), "aria-valuetext": time(position, 2) + " / " + time(duration, 2),
      onInput: event => seek(event.currentTarget.valueAsNumber),
    }),
  );
}
