import { builtins, ids } from "./builtins.generated.ts";

export const builtInTransitions = builtins.find(plugin => plugin.id === ids.effects)!.transitions!;
