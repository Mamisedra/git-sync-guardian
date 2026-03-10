import { GitOperations } from "./git-operations.js";
import { DiffAnalyzer } from "./diff-analyzer.js";
import { notifyInfo, notifyConfirm, notifyConflict } from "./notifier.js";
import { logger } from "../utils/logger.js";
import { MonitorState, SyncStrategy } from "../types/index.js";
import type { MonitorConfig, SyncState, SyncResult, AnalysisResult, DivergenceInfo } from "../types/index.js";

const COMPONENT = "monitor";

export class SyncMonitor {
  private state: SyncState = {
    status: MonitorState.IDLE,
    config: null,
    currentBranch: null,
    lastCheck: null,
    lastDivergence: null,
    lastAnalysis: null,
  };

  private intervalId: ReturnType<typeof setInterval> | null = null;
  private git: GitOperations | null = null;
  private analyzer: DiffAnalyzer | null = null;
  private syncing = false; // mutex

  async initSync(config: MonitorConfig): Promise<string> {
    if (this.state.status === MonitorState.MONITORING) {
      return "⚠️ Surveillance déjà active. Utilisez stop-sync d'abord.";
    }

    this.git = new GitOperations(config.repoPath);

    if (!(await this.git.isGitRepo())) {
      return `❌ ${config.repoPath} n'est pas un dépôt Git.`;
    }

    this.analyzer = new DiffAnalyzer(config.ollamaUrl, config.ollamaModel);
    this.state.config = config;
    this.state.currentBranch = await this.git.getCurrentBranch();

    if (this.state.currentBranch === config.baseBranch) {
      return `⚠️ Vous êtes sur ${config.baseBranch}. Changez de branche avant d'activer la surveillance.`;
    }

    // Start monitoring
    this.state.status = MonitorState.MONITORING;
    this.intervalId = setInterval(() => this.checkCycle(), config.intervalMs);

    logger.info(COMPONENT, `Monitoring started on ${config.repoPath} (branch: ${this.state.currentBranch})`);

    // Run first check immediately
    this.checkCycle();

    return `✅ Surveillance activée !
📁 Repo : ${config.repoPath}
🌿 Branche : ${this.state.currentBranch}
🎯 Base : ${config.baseBranch}
⏱️ Intervalle : ${config.intervalMs / 60000} min
🤖 Modèle : ${config.ollamaModel}`;
  }

  stopSync(): string {
    if (this.state.status === MonitorState.IDLE) {
      return "ℹ️ Aucune surveillance active.";
    }

    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }

    const repo = this.state.config?.repoPath || "unknown";
    this.state.status = MonitorState.IDLE;
    this.state.config = null;
    this.git = null;
    this.analyzer = null;

    logger.info(COMPONENT, "Monitoring stopped");
    return `🛑 Surveillance arrêtée pour ${repo}`;
  }

  async syncNow(strategyOverride?: "rebase" | "merge" | "auto"): Promise<SyncResult> {
    if (!this.git || !this.state.config) {
      return { success: false, strategy: SyncStrategy.NONE, hasConflicts: false, message: "❌ Aucune surveillance active. Lancez init-sync d'abord." };
    }

    if (this.syncing) {
      return { success: false, strategy: SyncStrategy.NONE, hasConflicts: false, message: "⏳ Synchronisation déjà en cours." };
    }

    this.syncing = true;
    this.state.status = MonitorState.SYNCING;

    try {
      const { baseBranch, remoteName } = this.state.config;

      // Fetch latest
      await this.git.fetch(remoteName);
      const divergence = await this.git.getDivergence(baseBranch, remoteName);

      if (divergence.behindCount === 0) {
        this.state.status = MonitorState.MONITORING;
        return { success: true, strategy: SyncStrategy.NONE, hasConflicts: false, message: "✅ Branche déjà à jour !" };
      }

      // Determine strategy
      let strategy: SyncStrategy;
      if (strategyOverride && strategyOverride !== "auto") {
        strategy = strategyOverride === "merge" ? SyncStrategy.MERGE : SyncStrategy.REBASE;
      } else if (this.state.lastAnalysis) {
        strategy = this.state.lastAnalysis.strategy;
      } else {
        const analysis = await this.analyzer!.analyze(divergence);
        strategy = analysis.strategy;
      }

      // Stash uncommitted changes
      const stashed = await this.git.stash();

      // Execute sync
      const result = strategy === SyncStrategy.MERGE
        ? await this.git.merge(baseBranch, remoteName)
        : await this.git.rebase(baseBranch, remoteName);

      if (!result.success) {
        // Check for conflicts
        const hasConflicts = await this.git.hasConflicts();
        if (hasConflicts) {
          this.state.status = MonitorState.CONFLICT;
          const conflictFiles = await this.git.getConflictFiles();

          // Notify about conflicts
          const resolution = await notifyConflict(conflictFiles);

          if (resolution === "ignore") {
            // Abort and restore
            if (strategy === SyncStrategy.REBASE) await this.git.abortRebase();
            else await this.git.abortMerge();
            if (stashed) await this.git.unstash();
            this.state.status = MonitorState.MONITORING;
            return { success: false, strategy, hasConflicts: true, message: `🚫 Sync annulée. Conflits dans : ${conflictFiles.join(", ")}` };
          }

          if (resolution === "manual") {
            this.state.status = MonitorState.CONFLICT;
            return {
              success: false,
              strategy,
              hasConflicts: true,
              message: `⚠️ Conflits à résoudre manuellement dans :\n${conflictFiles.map(f => `  - ${f}`).join("\n")}\n\nAprès résolution, faites git add + git rebase --continue (ou git commit pour merge).`,
            };
          }

          if (resolution === "ai") {
            this.state.status = MonitorState.CONFLICT;
            return {
              success: false,
              strategy,
              hasConflicts: true,
              message: `🤖 Conflits détectés dans :\n${conflictFiles.map(f => `  - ${f}`).join("\n")}\n\nDemandez à Claude Code : "Résous les conflits Git dans ${conflictFiles.join(", ")}"`,
            };
          }
        }

        // Non-conflict failure
        if (strategy === SyncStrategy.REBASE) {
          try { await this.git.abortRebase(); } catch { /* already clean */ }
        } else {
          try { await this.git.abortMerge(); } catch { /* already clean */ }
        }
        if (stashed) await this.git.unstash();
        this.state.status = MonitorState.MONITORING;
        return { success: false, strategy, hasConflicts: false, message: `❌ Sync échouée : ${result.message}` };
      }

      // Restore stash
      if (stashed) {
        const unstashResult = await this.git.unstash();
        if (!unstashResult.success) {
          this.state.status = MonitorState.CONFLICT;
          return {
            success: false,
            strategy,
            hasConflicts: true,
            message: `⚠️ ${strategy} réussi mais restauration du stash échouée. Vos changements sont dans le stash. Faites 'git stash pop' manuellement.`,
          };
        }
      }

      this.state.status = MonitorState.MONITORING;
      logger.info(COMPONENT, `Sync completed: ${strategy}`);
      return { success: true, strategy, hasConflicts: false, message: `✅ Synchronisation réussie via ${strategy} ! ${divergence.behindCount} commit(s) intégré(s).` };

    } finally {
      this.syncing = false;
    }
  }

  getStatus(): string {
    const s = this.state;

    if (s.status === MonitorState.IDLE) {
      return "💤 Aucune surveillance active. Utilisez init-sync pour commencer.";
    }

    const lines = [
      `📊 **Git Sync Guardian — Status**`,
      ``,
      `**État :** ${this.statusEmoji(s.status)} ${s.status}`,
      `**Repo :** ${s.config?.repoPath}`,
      `**Branche :** ${s.currentBranch} → ${s.config?.baseBranch}`,
      `**Intervalle :** ${(s.config?.intervalMs || 0) / 60000} min`,
      `**Dernier check :** ${s.lastCheck ? s.lastCheck.toLocaleString("fr-FR") : "jamais"}`,
    ];

    if (s.lastDivergence) {
      lines.push(``, `**Divergence :**`);
      lines.push(`  En retard : ${s.lastDivergence.behindCount} commit(s)`);
      lines.push(`  En avance : ${s.lastDivergence.aheadCount} commit(s)`);
      if (s.lastDivergence.commonFiles.length > 0) {
        lines.push(`  Fichiers communs : ${s.lastDivergence.commonFiles.join(", ")}`);
      }
    }

    if (s.lastAnalysis) {
      lines.push(``, `**Dernière analyse :**`);
      lines.push(`  Stratégie : ${s.lastAnalysis.strategy}`);
      lines.push(`  Risque : ${s.lastAnalysis.riskLevel}`);
      lines.push(`  Probabilité conflits : ${Math.round(s.lastAnalysis.conflictLikelihood * 100)}%`);
      lines.push(`  Raison : ${s.lastAnalysis.reasoning}`);
    }

    return lines.join("\n");
  }

  // --- Internal ---

  private async checkCycle(): Promise<void> {
    if (!this.git || !this.state.config || !this.analyzer) return;
    if (this.syncing) return;

    const { baseBranch, remoteName } = this.state.config;

    try {
      // Update current branch (user might have switched)
      this.state.currentBranch = await this.git.getCurrentBranch();
      if (this.state.currentBranch === baseBranch) {
        logger.info(COMPONENT, `On ${baseBranch}, skipping check`);
        return;
      }

      await this.git.fetch(remoteName);
      const divergence = await this.git.getDivergence(baseBranch, remoteName);
      this.state.lastDivergence = divergence;
      this.state.lastCheck = new Date();

      if (divergence.behindCount === 0) {
        logger.info(COMPONENT, "Branch is up to date");
        return;
      }

      // Analyze with Ollama
      const analysis = await this.analyzer.analyze(divergence);
      this.state.lastAnalysis = analysis;

      logger.info(COMPONENT, `Divergence: ${divergence.behindCount} behind, strategy: ${analysis.strategy}, risk: ${analysis.riskLevel}`);

      // Send confirmation dialog
      const riskEmoji = analysis.riskLevel === "high" ? "🔴" : analysis.riskLevel === "medium" ? "🟡" : "🟢";
      const wantsSync = await notifyConfirm(
        "Git Sync Guardian",
        `${riskEmoji} main a ${divergence.behindCount} nouveau(x) commit(s).\nStratégie : ${analysis.strategy}. Risque : ${analysis.riskLevel}.\n\nSynchroniser maintenant ?`,
      );

      if (wantsSync) {
        logger.info(COMPONENT, "User accepted sync from notification");
        const result = await this.syncNow();
        const emoji = result.success ? "✅" : "❌";
        await notifyInfo("Git Sync Guardian", `${emoji} ${result.message}`);
      } else {
        logger.info(COMPONENT, "User declined sync from notification");
      }

    } catch (err) {
      logger.error(COMPONENT, `Check cycle failed: ${err}`);
    }
  }

  private statusEmoji(status: MonitorState): string {
    switch (status) {
      case MonitorState.IDLE: return "💤";
      case MonitorState.MONITORING: return "👁️";
      case MonitorState.SYNCING: return "🔄";
      case MonitorState.CONFLICT: return "⚠️";
    }
  }
}
