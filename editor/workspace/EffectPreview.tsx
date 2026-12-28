/** @jsxImportSource preact */
import type { Section } from "../../src/narration/presets";

// Illustrate the purpose of each effect. Saved presets use their actual response graph.
export function EffectPreview({ kind }: { kind: Section }) {
  return (
    <svg class="mx-illustration" viewBox="0 0 76 46" fill="none" aria-hidden="true">
      <g stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
        {kind === "deEss" && (
          <>
            <path d="M0 12H76" stroke-dasharray="2 3" opacity=".45" />
            <path
              d="M0 12H24C43 12 43 35 53 35S60 12 76 12"
              fill="currentColor"
              fill-opacity=".12"
            />
            <circle cx="53" cy="35" r="2.7" fill="var(--lane)" />
          </>
        )}
        {kind === "dynamics" && (
          <>
            <path d="M4 42L72 4" stroke-dasharray="2 3" opacity=".4" />
            <path d="M44 2V44" stroke="var(--blue)" opacity=".8" />
            <path d="M4 42L44 20L72 14" />
            <circle cx="44" cy="20" r="2.6" fill="var(--lane)" />
          </>
        )}
        {kind === "eq" && (
          <>
            <path d="M0 23H76" stroke-dasharray="2 3" opacity=".5" />
            <path d="M0 26C10 26 11 12 20 12S29 33 39 33S49 15 58 15S66 23 76 23" />
            <g fill="var(--lane)">
              <circle cx="20" cy="12" r="2.4" />
              <circle cx="39" cy="33" r="2.4" />
              <circle cx="58" cy="15" r="2.4" />
            </g>
          </>
        )}
        {kind === "pan" && (
          <>
            <path d="M9 32A30 30 0 0 1 67 32M19 35A20 20 0 0 1 57 35" opacity=".4" />
            <path d="M38 39L52 14" />
            <circle cx="52" cy="14" r="7" fill="currentColor" opacity=".18" />
            <circle cx="52" cy="14" r="3" fill="currentColor" />
            <path d="M8 33h5m50 0h5" />
          </>
        )}
        {kind === "normalize" && (
          <>
            {[5, 10, 14, 9, 6, 10, 12, 9, 14, 11, 5].map((h, i) => (
              <path key={i} d={`M${8 + 6 * i} ${23 - h}v${h * 2}`} stroke-width="3" />
            ))}
            <path d="M3 7H73M3 39H73" stroke-dasharray="3 4" opacity=".6" />
          </>
        )}
      </g>
    </svg>
  );
}
