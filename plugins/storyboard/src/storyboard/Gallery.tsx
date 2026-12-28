/** @jsxImportSource preact */
import { useEffect, useRef, useState } from "preact/hooks";
import { ArrowLeft, ArrowRight, Expand, ImagePlus, Star, Trash2 } from "lucide-preact";
import type { StoryShot } from "../../../../src/narration/storyboard";
import { t } from "../../../../editor/i18n/messages";
import { Modal } from "../../../../editor/workspace/LibraryTools";
import { locked } from "../../../../editor/workspace/shared";
import { change } from "./draft";
import { imageAccept, imageUrl, importImages } from "./images";
import "./images.css";

export function ImageImport({ id, compact = false }: { id?: string; compact?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const label = t("sbImportImages");
  return <>
    <input type="file" ref={input} name="story-images" hidden multiple accept={imageAccept}
      onChange={e => {
        const el = e.currentTarget;
        if (el.files?.length) importImages(el.files, id);
        el.value = "";
      }} />
    <button type="button" class={compact ? "sb-import-more" : "sb-drop"} aria-label={label}
      disabled={locked()} title={t("sbImageHint")} onClick={() => input.current?.click()}>
      <ImagePlus />{label}
      {!compact && <small>{t("sbImageDrop")}</small>}
    </button>
  </>;
}

export function ShotImages({ shot }: { shot: StoryShot }) {
  const images = shot.images ?? [];
  const [file, choose] = useState("");
  const [zoom, enlarge] = useState(false);
  const index = Math.max(0, images.findIndex(item => item.file === file));
  const current = images[index];
  const primary = index === 0;
  function step(offset: number) {
    choose(images[(index + offset + images.length) % images.length].file);
  }
  useEffect(() => {
    if (!zoom || !images.length) return;
    const key = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        step(event.key === (document.dir === "rtl" ? "ArrowRight" : "ArrowLeft") ? -1 : 1);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [zoom, index, images]);
  function update(remove: boolean) {
    change(board => {
      const item = board.shots.find(s => s.id === shot.id)!;
      const rest = images.filter(img => img.file !== current.file);
      if (!remove) rest.unshift(current);
      if (rest.length) item.images = rest;
      else delete item.images;
    });
    if (remove) choose("");
  }
  if (!current) return <ImageImport id={shot.id} />;
  const navigation = <>
    <button class="icon" title={t("sbPreviousImage")} disabled={images.length < 2} onClick={() => step(-1)}><ArrowLeft class="flow-icon" /></button>
    <small>{index + 1} / {images.length}</small>
    <button class="icon" title={t("sbNextImage")} disabled={images.length < 2} onClick={() => step(1)}><ArrowRight class="flow-icon" /></button>
  </>;
  return <section class="sb-images" aria-label={t("sbImages")}>
    <div class="row sb-image-tools">
      <span>{t("sbImages")} · {images.length}</span>
      <div class="grow" />
      <ImageImport id={shot.id} compact />
      <button class="sb-cover" aria-pressed={primary} disabled={primary} onClick={() => update(false)}>
        <Star fill={primary ? "currentColor" : "none"} />{t(primary ? "sbCover" : "sbMakeCover")}
      </button>
      <button class="icon" title={t("sbDetachImage")} onClick={() => update(true)}><Trash2 /></button>
    </div>
    <div class="sb-image-wrap">
      <button class="sb-image-main" title={t("sbEnlarge")} onClick={() => enlarge(true)}>
        <img src={imageUrl(current.file)} alt={current.name} draggable={false} />
        <Expand />
      </button>
      {images.length > 1 && <div class="sb-image-strip">
        {images.map((item, i) => <button type="button" key={item.file} title={item.name}
          aria-pressed={index === i} onClick={() => choose(item.file)}>
          <img alt={item.name} src={imageUrl(item.file)} loading="lazy" draggable={false} />
          {i === 0 && <Star fill="currentColor" aria-label={t("sbCover")} />}
        </button>)}
      </div>}
    </div>
    {zoom && <Modal title={current.name} close={() => enlarge(false)}>
      <img class="sb-image-full" alt={current.name} src={imageUrl(current.file, true)} />
      <footer>{navigation}</footer>
    </Modal>}
  </section>;
}
