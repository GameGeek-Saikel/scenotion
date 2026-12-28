/** @jsxImportSource preact */
import { t } from "../../../editor/i18n/messages";
import type { VideoDevice } from "../../../src/narration/codecs";
import { isSoftware, type ExportDevice } from "../../../src/narration/encoding";
import { videoLabel, type VideoCodec } from "../../../src/narration/delivery";

export function GpuSelection({
  devices,
  outputs,
  selected,
  onChange,
}: {
  devices: VideoDevice[];
  outputs: ExportDevice[];
  selected?: string[];
  onChange: (ids?: string[]) => void;
}) {
  const cards = new Map<string, ExportDevice>();
  for (const d of outputs) if (!isSoftware(d.id)) cards.set(d.id, d);
  for (const d of devices)
    if (!isSoftware(d.id) && !cards.has(d.id)) cards.set(d.id, { ...d, codecs: {} });
  const ids = [...cards.keys()];
  const missing = selected?.filter((id) => !cards.has(id)) ?? [];
  const labels = (list: string[]) =>
    list.map((c) => (c === "hevc" ? "HEVC" : videoLabel[c as VideoCodec])).join(" · ") || "—";
  return (
    <div class="ps-gpus">
      <div class="pref-gpu-title">
        <span>{t("ps_gpuSelection")}</span>
        <label class="pref-auto" data-tip={t("ps_gpuHint")}>
          {t("ps_automatic")}
          <input
            name="automaticGpu"
            type="checkbox"
            checked={!selected}
            disabled={!selected && !ids.length}
            onChange={() => onChange(selected ? undefined : ids)}
          />
        </label>
      </div>
      {ids.length || missing.length ? (
        <div class="pref-adapters">
          <table>
            <thead>
              <tr>
                <th>{t("ps_adapter")}</th>
                <th>{t("ps_vram")}</th>
                <th>{t("ps_decoding")}</th>
                <th>{t("ps_encoding")}</th>
              </tr>
            </thead>
            <tbody>
              {[...ids, ...missing].map((id) => {
                const d = cards.get(id);
                const checked = !selected || selected.includes(id);
                const device = devices.find((row) => row.id === id);
                const dec = device?.decode ?? [];
                const prores = device?.vulkanProres?.profiles.map(f => f === "prores-proxy" ? "Proxy" : "LT");
                return (
                  <tr key={id} class={checked ? "" : "ps-inactive"}>
                    <td>
                      <label
                        data-tip={[d?.name, d?.displayActive && t("ps_displayActive"), id]
                          .filter(Boolean)
                          .join("\n")}
                      >
                        <input
                          name="gpu"
                          type="checkbox"
                          value={id}
                          checked={checked}
                          disabled={!selected}
                          onChange={() =>
                            onChange(
                              checked
                                ? selected?.filter((v) => v !== id)
                                : [...(selected ?? []), id],
                            )
                          }
                        />
                        <span>
                          {d?.name.replace(/^GPU \d+ · /, "") ??
                            t("ps_missingDevice") + " · " + id.slice(0, 12)}
                        </span>
                      </label>
                    </td>
                    <td>{d?.memoryMB ? (d.memoryMB / 1024).toFixed(1) + " GB" : "—"}</td>
                    <td>{labels(dec)}</td>
                    <td>{labels(Object.keys(d?.codecs ?? {}))}
                      {prores?.length ? <div>Vulkan ProRes {prores.join(" / ")}</div> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <small role="status">{t("ps_noGpu")}</small>
      )}
      {!!ids.length && selected?.length === 0 && <small role="status">{t("ps_cpuOnly")}</small>}
      {!!missing.length && <small role="alert">{t("ps_reselect")}</small>}
    </div>
  );
}
