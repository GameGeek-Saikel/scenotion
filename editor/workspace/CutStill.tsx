/** @jsxImportSource preact */
import { Film } from "lucide-preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { VideoClip } from "../../src/narration/video";
import { drawGraphic, movieUrl, thumbnail, thumbnailCanvas } from "../narration/sources";
import { state } from "../narration/studio";
import { poster } from "./shared";
import { useMotionPoster } from "./useMotionPoster";

// Only decode visible cuts. Sample the trimmed source once per thumbnail, then release the video.
export function CutStill({
  clip,
  language,
  filmstrip = false,
}: {
  clip: VideoClip;
  language: string;
  filmstrip?: boolean;
}) {
  const movie = clip.source.endsWith(".mp4");
  const graphic = clip.graphic;
  const art = useMemo(() => {
    if (!graphic) return;
    const canvas = document.createElement("canvas");
    drawGraphic(canvas, 512, 288, graphic, language);
    return canvas.toDataURL();
  }, [graphic?.text[language], graphic?.position, language]);
  const ref = useRef<HTMLDivElement>(null);
  const motion = useMotionPoster(ref, clip, language);
  const fallback = art ?? motion ?? (thumbnail(clip.source, movie ? "" : language) || (!movie && poster.value));
  const project = movie ? state.value?.script.project : undefined;
  const id = movie ? JSON.stringify([project, clip.source, clip.in, clip.out, filmstrip]) : "";
  const [loaded, setLoaded] = useState<{ id: string; images: string[] }>();
  const frames = loaded?.id === id ? loaded.images : [];
  useEffect(() => {
    if (!movie || !project) return;
    const video = document.createElement("video");
    video.muted = true;
    video.preload = "metadata";
    function close() {
      video.onerror = null;
      video.onloadedmetadata = null;
      video.onseeked = null;
      video.removeAttribute("src");
      video.load();
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      const { width, height } = entry.boundingClientRect;
      const count = filmstrip ? Math.min(12, Math.max(1, Math.round(width / 72))) : 1;
      const size = filmstrip
        ? Math.min(384, Math.max(160, Math.ceil(Math.max(width / count, height * 16 / 9) * devicePixelRatio)))
        : 512;
      const images: string[] = [];
      video.onloadedmetadata = () => {
        video.currentTime = Math.min(clip.in + 0.001, video.duration);
      };
      video.onseeked = () => {
        const canvas = thumbnailCanvas(video, size);
        if (!canvas) return;
        images.push(canvas.toDataURL("image/jpeg", filmstrip ? .86 : .9));
        if (images.length < count) {
          video.currentTime = clip.in + ((clip.out - clip.in) * images.length) / count;
          return;
        }
        setLoaded({ id, images });
        close();
      };
      video.onerror = close;
      video.src = movieUrl(project, clip.source);
    });
    observer.observe(ref.current!);
    return () => {
      observer.disconnect();
      close();
    };
  }, [id]);
  if (filmstrip)
    return (
      <div
        class="filmstrip"
        data-motion-poster={motion ? "ready" : undefined}
        ref={ref}
        style={!frames.length && fallback ? { backgroundImage: "url(" + fallback + ")" } : {}}
      >
        {frames.map((src, i) => (
          <img key={i} src={src} alt="" />
        ))}
      </div>
    );
  const still = frames[0];
  return (
    <div ref={ref} data-motion-poster={motion ? "ready" : undefined}>
      {still || fallback ? <img src={still || fallback || ""} alt="" /> : <Film />}
    </div>
  );
}
