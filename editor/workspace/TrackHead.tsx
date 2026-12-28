/** @jsxImportSource preact */
import type { ComponentChildren, HTMLAttributes } from "preact";
import { t } from "../i18n/messages";

type Props = HTMLAttributes<HTMLDivElement> & {
  code: string;
  trackName: ComponentChildren;
  clips: number;
  format?: ComponentChildren;
  selectTrack: () => void;
};

export function TrackHead({ code, trackName, clips, format, selectTrack, children, ...props }: Props) {
  const count = t(clips === 1 ? "oneTrackClip" : "trackClipCount").replace("%count%", String(clips));
  return (
    <div {...props} onClick={(e) => {
      // A toggle can replace its icon before the click bubbles to the header.
      const control = e.composedPath().some((node) =>
        node instanceof Element && node.matches("button:not(.track-name), input, [role=menu]"));
      if (!control) selectTrack();
    }}>
      <div class="track-info">
        {trackName}
        {clips > 0 && <small class="track-count">{count}</small>}
      </div>
      <div class="track-actions">
        <div class="track-identity">
          <b>{code}</b>
          {format}
        </div>
        {children}
      </div>
    </div>
  );
}
