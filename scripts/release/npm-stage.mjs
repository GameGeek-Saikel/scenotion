import { parseArgs } from "node:util";

// Select the distribution channel when staging, independently of the package version.
export function stageOptions(args) {
  if (!args.length) return null;
  const { values } = parseArgs({
    args,
    options: {
      stage: { type: "boolean" },
      tag: { type: "string", multiple: true },
      "dry-run": { type: "boolean" },
    },
  });
  if (!values.stage || values.tag?.length !== 1 || !["latest", "beta", "alpha"].includes(values.tag[0]))
    throw Error("Specify one channel: npm run stage:npm -- --tag <latest|beta|alpha> [--dry-run]");
  return { tag: values.tag[0], dryRun: values["dry-run"] ?? false };
}
