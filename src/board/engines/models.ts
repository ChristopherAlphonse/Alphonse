import { isObj, txt } from "../../lib/value.ts";
import { installedEngines, MODEL_NAME } from "./registry.ts";

const LIST_TIMEOUT = 5000;
const CLAUDE_MODELS = [
  "opus",
  "sonnet",
  "haiku",
  "claude-fable-5-2",
  "claude-opus-5-5",
  "claude-sonnet-5-5",
  "claude-haiku-5-5",
];
let kiroModels: string[] | null = null;

/** The models this Kiro account offers, or an empty list when Kiro cannot say. */
export function kiroModelList(): string[] {
  if (kiroModels) {
    return kiroModels;
  }
  try {
    const run = Bun.spawnSync(["kiro-cli", "chat", "--list-models", "--format", "json"], {
      timeout: LIST_TIMEOUT,
    });
    const parsed: unknown = JSON.parse(run.stdout.toString());
    const models = isObj(parsed) && Array.isArray(parsed["models"]) ? parsed["models"] : [];
    const ids = models
      .map((model: unknown) => txt(isObj(model) ? model["model_id"] : ""))
      .filter((id) => MODEL_NAME.test(id));
    if (ids.length) {
      kiroModels = ids;
    }
    return ids;
  } catch {
    return [];
  }
}

const MODEL_LISTS: Record<string, () => string[]> = {
  claude: () => CLAUDE_MODELS,
  kiro: kiroModelList,
};

export const modelChoices = (): Record<string, string[]> =>
  Object.fromEntries(installedEngines().map((name) => [name, MODEL_LISTS[name]?.() ?? []]));
