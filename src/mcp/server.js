import readline from 'node:readline';
import { createContext, handleTool, TOOL_DEFINITIONS } from './tools.js';

const PROTOCOL_VERSION = '2024-11-05';

export async function runMcpServer({ root, version = '0.2.0' }) {
  const ctx = createContext(root);
  const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);

  const respond = (id, result) => send({ jsonrpc: '2.0', id, result });
  const respondError = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });

  const handle = async (message) => {
    const { id, method, params } = message;
    if (method === 'initialize') {
      respond(id, {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: 'codemap', version },
      });
      return;
    }
    if (method === 'notifications/initialized' || method === 'notifications/cancelled') return;
    if (method === 'tools/list') {
      respond(id, { tools: TOOL_DEFINITIONS });
      return;
    }
    if (method === 'tools/call') {
      const name = params?.name;
      try {
        const result = handleTool(ctx, name, params?.arguments || {});
        respond(id, {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
          isError: Boolean(result?.error),
        });
      } catch (error) {
        respondError(id, -32603, `${name}: ${error.message}`);
      }
      return;
    }
    if (id !== undefined) respondError(id, -32601, `unknown method ${method}`);
  };

  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let message;
    try {
      message = JSON.parse(trimmed);
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } });
      return;
    }
    handle(message).catch((error) => {
      if (message.id !== undefined) respondError(message.id, -32603, error.message);
    });
  });

  return new Promise((resolve) => {
    rl.on('close', resolve);
  });
}
