import { makeScene2D, Video } from "@motion-canvas/2d";
import { waitFor } from "@motion-canvas/core";
import type { Studio } from "../narration/timeline";

export const source: { current?: Studio["footage"] } = {};

export default makeScene2D(function* (view) {
  const media = source.current;
  if (!media) {
    yield* waitFor(3);
    return;
  }
  const video = new Video({
    src: "/__scenotion/narration/movie?project=footage&file=" + media.file,
    play: true,
  });
  view.add(video);
  yield video;
  video.scale(Math.min(view.width() / video.width(), view.height() / video.height()));
  yield* waitFor(media.duration);
});
