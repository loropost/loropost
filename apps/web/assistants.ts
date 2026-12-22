// Fixed public client IDs and callbacks. An installation administrator can register
// other clients independently, but those clients cannot claim either identity.
export const assistants = {
  claude: {
    name: "Claude",
    clientId: "https://claude.ai/oauth/mcp-oauth-client-metadata",
    redirect: "https://claude.ai/api/mcp/auth_callback",
  },
  chatgpt: {
    name: "ChatGPT",
    clientId: "https://chatgpt.com/oauth/client.json",
    redirect: "https://chatgpt.com/connector_platform_oauth_redirect",
  },
} as const;
export type Assistant = keyof typeof assistants;
export const assistantIds = Object.keys(assistants) as Assistant[];
export function assistantFor(clientId: string) {
  return assistantIds.find((key) => assistants[key].clientId === clientId);
}
export const chatgptPlugins = "https://chatgpt.com/plugins";
export function setupLink(key: Assistant, endpoint: string, pluginId?: string) {
  // Only an actual plugin listing identifies a server in ChatGPT. Its catalog and
  // settings pages cannot start OAuth for an arbitrary MCP URL.
  if (key === "chatgpt") return pluginId ? chatgptPlugins + "/" + pluginId : undefined;
  const url = new URL("https://claude.ai/customize/connectors");
  url.search = new URLSearchParams({
    modal: "add-custom-connector",
    connectorName: "LoroPost",
    connectorUrl: endpoint,
  }).toString();
  return url.href;
}
