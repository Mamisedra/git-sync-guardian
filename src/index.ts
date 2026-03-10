import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerTools } from "./server.js";
import { logger } from "./utils/logger.js";

const server = new McpServer({
  name: "git-sync-guardian",
  version: "1.0.0",
});

registerTools(server);

const transport = new StdioServerTransport();
await server.connect(transport);

logger.info("main", "Git Sync Guardian MCP server started");
