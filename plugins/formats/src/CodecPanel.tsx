/** @jsxImportSource preact */
import { Cpu, RefreshCw, Film } from "lucide-preact";
import type { VideoFormat, CodecSettings } from "../../../src/narration/codecs";
import { runtime } from "../../../editor/plugins/state";
import { exportDefaults } from "../../../src/plugins/media";
import {
  decodingMode,
  withGpus,
  encoderChoices,
  encoderName,
  projectGpus,
} from "../../../src/narration/encoding";
import { t } from "../../../editor/i18n/messages";
import { hardware, loadHardware } from "../../../editor/narration/hardware";
import { GpuSelection } from "../../hardware/src/GpuSelection";

const decoders = ["importDecoder", "proxyDecoder", "previewDecoder", "exportDecoder"] as const;

export function CodecPanel({
  value = {},
  onChange,
  cacheMB,
  onCache,
}: {
  value?: CodecSettings;
  onChange: (codecs: CodecSettings) => void;
  cacheMB: number;
  onCache: (mb: number) => void;
}) {
  const { info, status } = hardware.value;
  const { devices = [], outputs = [], system } = info ?? {};
  const ready = !!info;
  const gpus = projectGpus(value);
  const available = devices.filter((d) => d.id !== "cpu" && (!gpus || gpus.includes(d.id)));
  const canDecode = available.some((d) => d.decode.includes("h264"));
  const choices = encoderChoices(outputs, "mp4", gpus).filter(c => runtime.formats || c.codec === "h264");
  const defaults = exportDefaults(value, true, !!runtime.formats);
  const selected = encoderName(defaults.encoder, defaults.codec);
  const found = choices.some((c) => c.name === selected);
  const patch = (update: Partial<CodecSettings>) => onChange({ ...value, gpus, ...update });
  const missing: string[] = [];
  if (!found && ready) missing.push(t("ps_exportEncoder"));
  const cpuOnly = gpus?.length === 0;
  const mode = cpuOnly
    ? "cpu"
    : decoders.every((k) => value[k] === "cpu")
      ? "cpu"
      : decoders.every((k) => value[k] === "hardware" || value[k]?.startsWith("GPU-"))
        ? "hardware"
        : decoders.some((k) => value[k] !== undefined)
          ? "legacy"
          : "auto";
  const badDecoder =
    ready &&
    !cpuOnly &&
    decoders.some((k) => {
      const id = value[k];
      return (
        id &&
        id !== "browser" &&
        id !== "cpu" &&
        !available.some((d) => (id === "hardware" || d.id === id) && d.decode.includes("h264"))
      );
    });
  if (badDecoder) missing.push(t("ps_decodeMode"));
  function picker(key: "importEncoder" | "proxyEncoder") {
    const capable = available.filter((d) => d.encode.includes("h264") ||
      (key === "proxyEncoder" && runtime.formats && d.vulkanProres?.profiles.length));
    const automatic = key === "proxyEncoder" && !value[key] && !cpuOnly;
    const id = value[key] ?? "cpu";
    const invalid = ready && id !== "cpu" && !capable.some((d) => id === "hardware" || id === d.id);
    if (invalid) missing.push(t("ps_" + key));
    return (
      <label data-tip={t("ps_codecNote")}>
        {t("ps_" + key)}
        <select
          required
          name={key}
          disabled={!ready || cpuOnly}
          value={invalid ? "" : automatic ? "auto" : id === "cpu" ? "cpu" : "hardware"}
          onChange={(e) => patch({ [key]: e.currentTarget.value === "auto" ? undefined : e.currentTarget.value })}
        >
          {invalid && (
            <option value="" disabled>
              {t("ps_missingDevice")}
            </option>
          )}
          {key === "proxyEncoder" && !cpuOnly && <option value="auto">{t("dl_auto")}</option>}
          <option value="cpu">{t("ps_software")}</option>
          <option value="hardware" disabled={!capable.length}>
            {t("ps_hardware")}
          </option>
        </select>
      </label>
    );
  }
  return (
    <section class="ps-codecs pref-fields">
      <h3>
        <Cpu />
        {t("ps_resources")}
        <span class="grow" />
        <button
          type="button"
          class="pref-rescan"
          data-tip={
            system &&
            system.processor +
              "\n" +
              t("ps_systemMemory") +
              " · " +
              (system.memoryMB / 1024).toFixed(1) +
              " GB"
          }
          disabled={status === "loading"}
          onClick={() => loadHardware(true)}
        >
          <RefreshCw />
          {t(status === "loading" ? "ps_probing" : "ps_refresh")}
        </button>
      </h3>
      {status === "error" && <small role="alert">{t("ps_probeFailed")}</small>}
      <label data-tip={t("ps_ramHint")}>
        {t("ps_memoryPreset")}
        <select
          name="cacheMB"
          value={String(cacheMB)}
          onChange={(e) => onCache(Number(e.currentTarget.value))}
        >
          {[0, 64, 128, 256, 512, 1024].map((n) => (
            <option value={n}>{n ? n + " MiB" : t("ps_off")}</option>
          ))}
        </select>
      </label>
      {ready && (
        <GpuSelection
          devices={devices}
          outputs={outputs}
          selected={gpus}
          onChange={(ids) => onChange(withGpus(value, ids))}
        />
      )}
      <h3>
        <Film />
        {t("ps_processing")}
      </h3>
      <label data-tip={t("ps_decodeScope")}>
        {t("ps_decodeMode")}
        <select
          name="decodeMode"
          required
          disabled={!ready || cpuOnly}
          value={badDecoder ? "" : mode}
          onChange={(e) =>
            patch(decodingMode(e.currentTarget.value === "hardware" ? "hardware" : "cpu"))
          }
        >
          {badDecoder && (
            <option value="" disabled>
              {t("ps_missingDevice")}
            </option>
          )}
          {mode === "legacy" && (
            <option value="legacy" disabled>
              {t("ps_oldDecoders")}
            </option>
          )}
          {mode === "auto" && (
            <option value="auto" disabled>
              {t("ps_browser")}
            </option>
          )}
          <option value="cpu">{t("ps_software")}</option>
          <option value="hardware" disabled={!canDecode}>
            {t("ps_hardware")}
          </option>
        </select>
      </label>
      <label data-tip={t("ps_codecNote")}>
        {t("ps_exportEncoder")}
        <select
          name="exportEncoder"
          required
          disabled={!ready}
          value={found ? selected : ""}
          onChange={(e) => {
            const item = choices.find((c) => c.name === e.currentTarget.value);
            if (item) patch({ format: item.codec as VideoFormat, exportEncoder: item.encoder });
          }}
        >
          {!found && (
            <option disabled value="">
              {t(ready ? "ps_missingDevice" : "ps_probing")}
            </option>
          )}
          {choices.map((c) => (
            <option value={c.name}>{c.label}</option>
          ))}
        </select>
      </label>
      {picker("importEncoder")}
      {picker("proxyEncoder")}
      {missing.length > 0 && (
        <small role="alert">
          {missing.join(" · ")} — {t("ps_reselect")}
        </small>
      )}
    </section>
  );
}
