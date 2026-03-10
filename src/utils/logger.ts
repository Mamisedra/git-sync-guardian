const LOG_LEVELS = { debug: 0, info: 1, warn: 2, error: 3 } as const;
type LogLevel = keyof typeof LOG_LEVELS;

const currentLevel: LogLevel = (process.env.GSG_LOG_LEVEL as LogLevel) || "info";

function log(level: LogLevel, component: string, message: string): void {
  if (LOG_LEVELS[level] < LOG_LEVELS[currentLevel]) return;
  const timestamp = new Date().toISOString();
  const prefix = `[${timestamp}] [${level.toUpperCase()}] [${component}]`;
  process.stderr.write(`${prefix} ${message}\n`);
}

export const logger = {
  debug: (component: string, msg: string) => log("debug", component, msg),
  info: (component: string, msg: string) => log("info", component, msg),
  warn: (component: string, msg: string) => log("warn", component, msg),
  error: (component: string, msg: string) => log("error", component, msg),
};
