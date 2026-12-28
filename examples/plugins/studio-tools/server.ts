import type { BeforeExport } from "../../../src/plugins/sdk";

const check: BeforeExport = job => {
  if (!job.languages.length) throw Error("Select a video language.");
};
export default check;
