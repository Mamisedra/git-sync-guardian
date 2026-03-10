import { execFile } from "node:child_process";
import { logger } from "../utils/logger.js";

const COMPONENT = "notifier";

function osascript(script: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile("osascript", ["-"], { timeout: 300_000 }, (err, stdout) => {
      if (err) {
        logger.error(COMPONENT, `osascript failed: ${err.message}`);
        reject(err);
      } else {
        resolve(stdout.trim());
      }
    });
    child.stdin?.write(script);
    child.stdin?.end();
  });
}

/** Fire-and-forget notification banner */
export async function notifyInfo(title: string, message: string): Promise<void> {
  const script = `display notification "${escapeQuotes(message)}" with title "${escapeQuotes(title)}" sound name "Glass"`;
  try {
    await osascript(script);
    logger.info(COMPONENT, `Notification sent: ${title}`);
  } catch {
    logger.warn(COMPONENT, "Failed to send notification");
  }
}

/** Blocking dialog with Sync / Ignore buttons. Returns true if user clicks Sync. */
export async function notifyConfirm(title: string, message: string): Promise<boolean> {
  const script = `tell application "System Events" to display dialog "${escapeQuotes(message)}" with title "${escapeQuotes(title)}" buttons {"Ignorer", "Synchroniser"} default button "Synchroniser" giving up after 300`;
  try {
    const result = await osascript(script);
    return result.includes("Synchroniser");
  } catch {
    return false;
  }
}

/** Conflict resolution dialog. Returns 'manual' | 'ai' | 'ignore' */
export async function notifyConflict(files: string[]): Promise<"manual" | "ai" | "ignore"> {
  const fileList = files.slice(0, 5).join(", ");
  const extra = files.length > 5 ? ` (+${files.length - 5} autres)` : "";
  const msg = `Conflits détectés dans : ${fileList}${extra}\n\nComment résoudre ?`;
  const script = `tell application "System Events" to display dialog "${escapeQuotes(msg)}" with title "Git Sync Guardian - Conflits" buttons {"Ignorer", "Manuel", "IA (Claude)"} default button "IA (Claude)" giving up after 600`;
  try {
    const result = await osascript(script);
    if (result.includes("Manuel")) return "manual";
    if (result.includes("IA")) return "ai";
    return "ignore";
  } catch {
    return "ignore";
  }
}

function escapeQuotes(s: string): string {
  return s.replace(/"/g, '\\"');
}
