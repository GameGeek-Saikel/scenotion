/** @jsxImportSource preact */
import { ListVideo, SlidersHorizontal } from "lucide-preact";
import { fontKey, motionKey } from "./appearanceSettings";

export function AppearanceSample({ values, t }: {
  values: Readonly<Record<string, string>>;
  t(key: string): string;
}) {
  const style = (key: string) => values["scenotion.style." + key];
  return <div class="appearance-sample" aria-hidden="true"
    data-theme={values["scenotion.theme"]} data-cards={style("cards")}
    data-density={style("density")} data-controls={style("controls")}
    data-side={style("inspectorSide")} data-motion={values[motionKey]}
    style={{ fontFamily: values[fontKey] || "inherit" }}>
    <div>
      <strong><ListVideo />{t("timeline")}</strong>
      <i /><i /><i />
    </div>
    <div>
      <strong><SlidersHorizontal />{t("inspector")}</strong>
      <i /><i />
    </div>
  </div>;
}
