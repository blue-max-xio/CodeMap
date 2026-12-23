import readline from 'node:readline';
import { createContext, handleTool, TOOL_DEFINITIONS } from './tools.js';

const PROTOCOL_VERSION = '2024-11-05';

export async function runMcpServer({ root, version = null }) {
  const serverVersion = version || (await import('../../package.json', { with: { type: 'json' } })).default.version;
  let ctx = createContext(root);
  const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);

  const respond = (id, result) => send({ jsonrpc: '2.0', id, result });
  const respondError = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });

  const handle = async (message) => {
    const { id, method, params } = message;
    if (method === 'initialize') {
      respond(id, {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: 'codemap', version: serverVersion },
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
        const result = await handleTool(ctx, name, params?.arguments || {});
        // A write tool changes map.json; serve the next answer from the new file.
        if (name === 'flag_edge' && result?.ok) ctx = createContext(root);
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
  // Requests are handled in arrival order: a write tool must finish before the
  // next read is answered, or the client sees the pre-write map.
  let queue = Promise.resolve();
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
    queue = queue.then(() =>
      handle(message).catch((error) => {
        if (message.id !== undefined) respondError(message.id, -32603, error.message);
      }),
    );
  });

  return new Promise((resolve) => {
    rl.on('close', resolve);
  });
}
