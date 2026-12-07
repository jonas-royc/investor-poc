import "server-only";
import { createMCPClient, type MCPClient } from "@ai-sdk/mcp";
import type { ToolSet } from "ai";

const CONNECT_TIMEOUT_MS = 20_000;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms / 1000}s`)), ms);
    promise.then(
      (v) => (clearTimeout(timer), resolve(v)),
      (e) => (clearTimeout(timer), reject(e)),
    );
  });
}

export interface McpServerRef {
  id: string;
  name: string;
  url: string;
  headers?: Record<string, string>;
}

export interface McpToolsetResult {
  tools: ToolSet;
  /** tool name -> MCP server display name */
  toolServers: Record<string, string>;
  serverInstructions: { server: string; instructions: string }[];
  connected: { server: McpServerRef; toolCount: number }[];
  failed: { server: McpServerRef; error: string }[];
  close: () => Promise<void>;
}

/** Connect to MCP servers over Streamable HTTP and merge their tools into one ToolSet. */
export async function loadMcpTools(servers: McpServerRef[]): Promise<McpToolsetResult> {
  const clients: MCPClient[] = [];
  const result: McpToolsetResult = {
    tools: {},
    toolServers: {},
    serverInstructions: [],
    connected: [],
    failed: [],
    close: async () => {
      await Promise.allSettled(clients.map((c) => c.close()));
    },
  };
  const settled = await Promise.allSettled(
    servers.map(async (server) => {
      const client = await withTimeout(
        createMCPClient({ name: "investor-portal-agent", transport: { type: "http", url: server.url, headers: server.headers } }),
        CONNECT_TIMEOUT_MS,
        `Connecting to ${server.name}`,
      );
      clients.push(client);
      const tools = await withTimeout(client.tools(), CONNECT_TIMEOUT_MS, `Listing tools of ${server.name}`);
      return { server, client, tools };
    }),
  );
  settled.forEach((outcome, i) => {
    const server = servers[i];
    if (outcome.status === "rejected") {
      result.failed.push({ server, error: errorMessage(outcome.reason) });
      return;
    }
    const { client, tools } = outcome.value;
    let count = 0;
    for (const [name, tool] of Object.entries(tools)) {
      const key = result.tools[name] ? `${server.id}__${name}` : name;
      result.tools[key] = tool as ToolSet[string];
      result.toolServers[key] = server.name;
      count++;
    }
    if (client.instructions) result.serverInstructions.push({ server: server.name, instructions: client.instructions.slice(0, 3000) });
    result.connected.push({ server, toolCount: count });
  });
  return result;
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return typeof err === "string" ? err : JSON.stringify(err);
}
