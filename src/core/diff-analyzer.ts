import { logger } from "../utils/logger.js";
import { SyncStrategy } from "../types/index.js";
import type { DivergenceInfo, AnalysisResult } from "../types/index.js";

const COMPONENT = "analyzer";

const SYSTEM_PROMPT = `Tu es un expert Git. Analyse ce diff entre une branche de travail et origin/main.
Réponds UNIQUEMENT en JSON valide avec cette structure exacte :
{
  "strategy": "rebase" | "merge",
  "reasoning": "explication courte en français",
  "riskLevel": "low" | "medium" | "high",
  "conflictLikelihood": 0.0 à 1.0
}

Règles :
- Si aucun fichier en commun modifié → rebase, risk low
- Si fichiers en commun mais zones différentes → rebase, risk medium
- Si fichiers en commun, mêmes zones → merge, risk high
- Si beaucoup de commits behind (>20) → merge plutôt que rebase`;

export class DiffAnalyzer {
  constructor(
    private ollamaUrl: string,
    private model: string,
  ) {}

  async analyze(divergence: DivergenceInfo): Promise<AnalysisResult> {
    // If no divergence, no analysis needed
    if (divergence.behindCount === 0) {
      return {
        strategy: SyncStrategy.NONE,
        reasoning: "Branche déjà à jour avec main",
        riskLevel: "low",
        conflictLikelihood: 0,
      };
    }

    // Try Ollama first
    try {
      return await this.analyzeWithOllama(divergence);
    } catch (err) {
      logger.warn(COMPONENT, `Ollama unavailable, using heuristics: ${err}`);
      return this.analyzeWithHeuristics(divergence);
    }
  }

  private async analyzeWithOllama(divergence: DivergenceInfo): Promise<AnalysisResult> {
    const prompt = `${SYSTEM_PROMPT}

Contexte :
- Commits en retard par rapport à main : ${divergence.behindCount}
- Commits en avance : ${divergence.aheadCount}
- Fichiers modifiés des deux côtés : ${divergence.commonFiles.length > 0 ? divergence.commonFiles.join(", ") : "aucun"}

Diff stat :
${divergence.diffStat}

Diff (tronqué) :
${divergence.rawDiff.slice(0, 4000)}`;

    logger.info(COMPONENT, "Calling Ollama for analysis...");

    const response = await fetch(`${this.ollamaUrl}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: this.model,
        prompt,
        stream: false,
      }),
      signal: AbortSignal.timeout(30_000),
    });

    if (!response.ok) {
      throw new Error(`Ollama returned ${response.status}`);
    }

    const data = (await response.json()) as { response: string };
    logger.info(COMPONENT, "Ollama response received");

    // Extract JSON from response
    const jsonMatch = data.response.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error("No JSON found in Ollama response");
    }

    const parsed = JSON.parse(jsonMatch[0]) as {
      strategy?: string;
      reasoning?: string;
      riskLevel?: string;
      conflictLikelihood?: number;
    };

    return {
      strategy: parsed.strategy === "merge" ? SyncStrategy.MERGE : SyncStrategy.REBASE,
      reasoning: parsed.reasoning || "Analyse Ollama",
      riskLevel: (parsed.riskLevel as "low" | "medium" | "high") || "medium",
      conflictLikelihood: parsed.conflictLikelihood ?? 0.5,
    };
  }

  /** Fallback when Ollama is not available */
  private analyzeWithHeuristics(divergence: DivergenceInfo): AnalysisResult {
    const hasCommonFiles = divergence.commonFiles.length > 0;
    const manyCommitsBehind = divergence.behindCount > 20;

    if (!hasCommonFiles && !manyCommitsBehind) {
      return {
        strategy: SyncStrategy.REBASE,
        reasoning: "Aucun fichier en commun, rebase safe (heuristique)",
        riskLevel: "low",
        conflictLikelihood: 0.05,
      };
    }

    if (hasCommonFiles || manyCommitsBehind) {
      return {
        strategy: manyCommitsBehind ? SyncStrategy.MERGE : SyncStrategy.REBASE,
        reasoning: hasCommonFiles
          ? `${divergence.commonFiles.length} fichier(s) modifié(s) des deux côtés (heuristique)`
          : `${divergence.behindCount} commits en retard, merge recommandé (heuristique)`,
        riskLevel: hasCommonFiles ? "high" : "medium",
        conflictLikelihood: hasCommonFiles ? 0.7 : 0.3,
      };
    }

    return {
      strategy: SyncStrategy.REBASE,
      reasoning: "Analyse heuristique par défaut",
      riskLevel: "medium",
      conflictLikelihood: 0.3,
    };
  }
}
