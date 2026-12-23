import { fileURLToPath } from 'node:url';

const bin = fileURLToPath(new URL('../../bin/codemap.js', import.meta.url));

export function mcpCommand(root) {
  return `node ${bin} mcp ${root}`;
}

export function mcpConfig(root) {
  return JSON.stringify({ mcpServers: { codemap: { command: 'node', args: [bin, 'mcp', root] } } });
}
