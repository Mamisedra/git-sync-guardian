export const defaults = {
  remoteName: "origin",
  baseBranch: "main",
  intervalMs: 30 * 60 * 1000, // 30 minutes
  ollamaUrl: process.env.GSG_OLLAMA_URL || "http://localhost:11434",
  ollamaModel: process.env.GSG_OLLAMA_MODEL || "qwen2.5vl",
};
