import { execFile } from "node:child_process";
import { logger } from "../utils/logger.js";
import type { DivergenceInfo } from "../types/index.js";

const COMPONENT = "git-ops";
const STASH_PREFIX = "git-sync-guardian-auto-stash";

function git(repoPath: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("git", args, { cwd: repoPath, timeout: 60_000 }, (err, stdout, stderr) => {
      if (err) {
        logger.error(COMPONENT, `git ${args.join(" ")} failed: ${stderr || err.message}`);
        reject(new Error(stderr || err.message));
      } else {
        resolve(stdout.trim());
      }
    });
  });
}

export class GitOperations {
  constructor(private repoPath: string) {}

  async isGitRepo(): Promise<boolean> {
    try {
      await git(this.repoPath, ["rev-parse", "--git-dir"]);
      return true;
    } catch {
      return false;
    }
  }

  async getCurrentBranch(): Promise<string> {
    return git(this.repoPath, ["rev-parse", "--abbrev-ref", "HEAD"]);
  }

  async fetch(remote: string): Promise<void> {
    logger.info(COMPONENT, `Fetching ${remote}...`);
    await git(this.repoPath, ["fetch", remote]);
  }

  async getDivergence(baseBranch: string, remote: string): Promise<DivergenceInfo> {
    const ref = `${remote}/${baseBranch}`;

    // Count commits ahead/behind
    const leftRight = await git(this.repoPath, [
      "rev-list", "--count", "--left-right", `HEAD...${ref}`,
    ]);
    const [aheadStr, behindStr] = leftRight.split("\t");
    const aheadCount = parseInt(aheadStr, 10) || 0;
    const behindCount = parseInt(behindStr, 10) || 0;

    if (behindCount === 0) {
      return { behindCount: 0, aheadCount, commonFiles: [], diffStat: "", rawDiff: "" };
    }

    // Get diff stat
    const diffStat = await git(this.repoPath, ["diff", "--stat", `HEAD...${ref}`]);

    // Get files changed on both sides to detect potential conflicts
    let commonFiles: string[] = [];
    try {
      const mergeBase = await git(this.repoPath, ["merge-base", "HEAD", ref]);
      const ourFiles = (await git(this.repoPath, ["diff", "--name-only", mergeBase, "HEAD"])).split("\n").filter(Boolean);
      const theirFiles = (await git(this.repoPath, ["diff", "--name-only", mergeBase, ref])).split("\n").filter(Boolean);
      commonFiles = ourFiles.filter(f => theirFiles.includes(f));
    } catch {
      logger.warn(COMPONENT, "Could not compute common files");
    }

    // Get truncated raw diff for AI analysis
    let rawDiff = "";
    try {
      const fullDiff = await git(this.repoPath, ["diff", `HEAD...${ref}`]);
      rawDiff = fullDiff.slice(0, 8000); // ~2000 tokens for Qwen 2.5 VL
    } catch {
      logger.warn(COMPONENT, "Could not get raw diff");
    }

    return { behindCount, aheadCount, commonFiles, diffStat, rawDiff };
  }

  async hasUncommittedChanges(): Promise<boolean> {
    const status = await git(this.repoPath, ["status", "--porcelain"]);
    return status.length > 0;
  }

  async stash(): Promise<boolean> {
    if (!(await this.hasUncommittedChanges())) {
      logger.info(COMPONENT, "No uncommitted changes, skip stash");
      return false;
    }
    logger.info(COMPONENT, "Stashing changes...");
    await git(this.repoPath, ["stash", "push", "-m", STASH_PREFIX]);
    return true;
  }

  async unstash(): Promise<{ success: boolean; message: string }> {
    // Find our stash
    const stashList = await git(this.repoPath, ["stash", "list"]);
    const lines = stashList.split("\n");
    const guardianStash = lines.find(l => l.includes(STASH_PREFIX));

    if (!guardianStash) {
      return { success: true, message: "No guardian stash to pop" };
    }

    const stashRef = guardianStash.split(":")[0]; // e.g., "stash@{0}"
    try {
      await git(this.repoPath, ["stash", "pop", stashRef]);
      return { success: true, message: "Stash restored successfully" };
    } catch (err) {
      return { success: false, message: `Stash pop failed (possible conflicts): ${err}` };
    }
  }

  async rebase(baseBranch: string, remote: string): Promise<{ success: boolean; message: string }> {
    const ref = `${remote}/${baseBranch}`;
    logger.info(COMPONENT, `Rebasing onto ${ref}...`);
    try {
      const result = await git(this.repoPath, ["rebase", ref]);
      return { success: true, message: result || "Rebase successful" };
    } catch (err) {
      return { success: false, message: `Rebase failed: ${err}` };
    }
  }

  async merge(baseBranch: string, remote: string): Promise<{ success: boolean; message: string }> {
    const ref = `${remote}/${baseBranch}`;
    logger.info(COMPONENT, `Merging ${ref}...`);
    try {
      const result = await git(this.repoPath, ["merge", ref, "--no-edit"]);
      return { success: true, message: result || "Merge successful" };
    } catch (err) {
      return { success: false, message: `Merge failed: ${err}` };
    }
  }

  async abortRebase(): Promise<void> {
    await git(this.repoPath, ["rebase", "--abort"]);
  }

  async abortMerge(): Promise<void> {
    await git(this.repoPath, ["merge", "--abort"]);
  }

  async hasConflicts(): Promise<boolean> {
    const status = await git(this.repoPath, ["status", "--porcelain"]);
    return status.split("\n").some(l => l.startsWith("UU") || l.startsWith("AA") || l.startsWith("DD"));
  }

  async getConflictFiles(): Promise<string[]> {
    const status = await git(this.repoPath, ["status", "--porcelain"]);
    return status
      .split("\n")
      .filter(l => l.startsWith("UU") || l.startsWith("AA") || l.startsWith("DD"))
      .map(l => l.slice(3));
  }
}
