import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { SyncMonitor } from "./core/sync-monitor.js";
import { defaults } from "./utils/config.js";

const monitor = new SyncMonitor();

export function registerTools(server: McpServer): void {
  server.tool(
    "init-sync",
    "Active la surveillance Git sur un repo. Détecte les changements sur main et recommande la synchronisation.",
    {
      repoPath: z.string().describe("Chemin absolu du dépôt Git à surveiller"),
      remoteName: z.string().optional().describe("Nom du remote (défaut: origin)"),
      baseBranch: z.string().optional().describe("Branche de base à surveiller (défaut: main)"),
      intervalMinutes: z.number().optional().describe("Intervalle de vérification en minutes (défaut: 30)"),
    },
    async ({ repoPath, remoteName, baseBranch, intervalMinutes }) => {
      const result = await monitor.initSync({
        repoPath,
        remoteName: remoteName || defaults.remoteName,
        baseBranch: baseBranch || defaults.baseBranch,
        intervalMs: (intervalMinutes || 30) * 60 * 1000,
        ollamaUrl: defaults.ollamaUrl,
        ollamaModel: defaults.ollamaModel,
      });
      return { content: [{ type: "text" as const, text: result }] };
    },
  );

  server.tool(
    "stop-sync",
    "Arrête la surveillance Git active.",
    {},
    async () => {
      const result = monitor.stopSync();
      return { content: [{ type: "text" as const, text: result }] };
    },
  );

  server.tool(
    "sync-now",
    "Lance la synchronisation immédiate avec main. Stash → rebase/merge → unstash.",
    {
      strategy: z.enum(["rebase", "merge", "auto"]).optional().describe("Stratégie de sync (défaut: auto, basé sur l'analyse Ollama)"),
    },
    async ({ strategy }) => {
      const result = await monitor.syncNow(strategy || "auto");
      return { content: [{ type: "text" as const, text: result.message }] };
    },
  );

  server.tool(
    "status",
    "Affiche l'état actuel de la surveillance Git : divergence, analyse, dernière vérification.",
    {},
    async () => {
      const result = monitor.getStatus();
      return { content: [{ type: "text" as const, text: result }] };
    },
  );
}
