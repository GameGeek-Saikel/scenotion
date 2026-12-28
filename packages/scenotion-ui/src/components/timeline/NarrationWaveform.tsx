import {useEffect, useRef, useState} from 'preact/hooks';
import styles from './Timeline.module.scss';

type Peaks = {step: number; peaks: number[]};
type Format = 'audio' | 'peaks';
const peakCache = new Map<string, Promise<Peaks>>();
let audioContext: AudioContext | null = null;

function getAudioContext(): AudioContext {
  if (!audioContext) audioContext = new AudioContext();
  return audioContext;
}

function loadPeaks(url: string, format: Format): Promise<Peaks> {
  const key = `${format}:${url}`;
  const cached = peakCache.get(key);
  if (cached) return cached;
  const promise = fetch(url).then(async response => {
    if (!response.ok) throw new Error('audio unavailable');
    if (format === 'peaks') return (await response.json()) as Peaks;
    const audio = await getAudioContext().decodeAudioData(await response.arrayBuffer());
    // Keep fine peaks for short takes displayed in a wide inspector.
    const bucketSize = Math.ceil(Math.max(audio.sampleRate / 480, audio.length / 8192));
    const peaks = Array<number>(Math.ceil(audio.length / bucketSize)).fill(0);
    for (let channel = 0; channel < audio.numberOfChannels; channel++) {
      const data = audio.getChannelData(channel);
      for (let bucket = 0; bucket < peaks.length; bucket++) {
        const start = bucket * bucketSize;
        const end = Math.min(data.length, start + bucketSize);
        for (let index = start; index < end; index++) {
          peaks[bucket] = Math.max(peaks[bucket], Math.abs(data[index]));
        }
      }
    }
    return {step: bucketSize / audio.sampleRate, peaks};
  });
  peakCache.set(key, promise);
  if (peakCache.size > 128) peakCache.delete(peakCache.keys().next().value!);
  void promise.catch(() => {
    if (peakCache.get(key) === promise) peakCache.delete(key);
  });
  return promise;
}

export function NarrationWaveform({
  url,
  format = 'audio',
  start = 0,
  end,
  gain = 0,
}: {
  url: string;
  format?: Format;
  start?: number;
  end?: number;
  gain?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [loaded, setLoaded] = useState<{url: string; format: Format; data: Peaks}>();
  const [[pixelWidth, pixelHeight], setSize] = useState([1, 1]);

  useEffect(() => {
    const canvas = ref.current!;
    const observer = new ResizeObserver(([entry]) => {
      const size = entry.devicePixelContentBoxSize?.[0];
      const width = size?.inlineSize ?? Math.round(entry.contentRect.width * devicePixelRatio);
      const height = size?.blockSize ?? Math.round(entry.contentRect.height * devicePixelRatio);
      // Oversample short track rows to keep quiet peaks visible when zooming.
      if (width && height) setSize([Math.min(8192, width), Math.max(64, Math.min(512, height))]);
    });
    observer.observe(canvas, {box: 'devicePixelContentBoxSize' in ResizeObserverEntry.prototype
      ? 'device-pixel-content-box' : 'content-box'});
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadPeaks(url, format).then(data => {
      if (!cancelled) setLoaded({url, format, data});
    }).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [url, format]);

  useEffect(() => {
    const canvas = ref.current!;
    const context = canvas.getContext('2d');
    if (!context) return;
    const {width, height} = canvas;
    context.clearRect(0, 0, width, height);
    if (loaded?.url !== url || loaded.format !== format) return;
    const {step, peaks} = loaded.data;
    const span = (end ?? peaks.length * step) - start;
    if (span <= 0) return;
    const multiplier = 2.4 * 10 ** (gain / 20);
    context.fillStyle = getComputedStyle(canvas).color;
    for (let x = 0; x < width; x++) {
      const first = Math.max(0, Math.floor((start + x * span / width) / step));
      const last = Math.min(peaks.length, Math.ceil((start + (x + 1) * span / width) / step));
      let peak = 0;
      for (let i = first; i < last; i++) peak = Math.max(peak, peaks[i]);
      if (!peak) continue;
      const amplitude = Math.min(1, peak * multiplier) * height * 0.94;
      context.fillRect(x, (height - amplitude) / 2, 1, amplitude);
    }
  }, [loaded, url, format, start, end, gain, pixelWidth, pixelHeight]);

  return (
    <canvas
      ref={ref}
      className={styles.narrationClipWaveform}
      aria-hidden="true"
      width={pixelWidth}
      height={pixelHeight}
    />
  );
}
