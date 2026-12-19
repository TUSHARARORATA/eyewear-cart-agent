export const ALL_EVAL_FILES = ["evals/practice.json", "evals/holdout-blind.json", "evals/conversations.json", "evals/conversations-blind.json"] as const;

/** Explicit allowlist: a browser never supplies an arbitrary file path. */
export function evalFile(file?: string): string {
  switch (file) {
    case "holdout-blind": return "evals/holdout-blind.json";
    case "conversations-blind": return "evals/conversations-blind.json";
    case "conversations": return "evals/conversations.json";
    case "captured": return "evals/captured.json";
    default: return "evals/practice.json";
  }
}
