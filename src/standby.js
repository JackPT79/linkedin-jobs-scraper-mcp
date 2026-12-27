import { createServer } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { SERVER_INFO, TOOL_NAMES, createMcpServer } from './mcp.js';

const MAX_BODY = 1_000_000;

function sendJson(res, status, payload) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) {
      throw Object.assign(new Error('Request body too large.'), { status: 413 });
    }
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error('Invalid JSON body.'), { status: 400 });
  }
}

export async function startStandby({ charge, getProxyUrl, logger, port, idleMs = 240_000, onIdle }) {
  let idleTimer = null;
  const resetIdle = () => {
    if (!onIdle || !idleMs) return;
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => onIdle(), idleMs);
    idleTimer.unref?.();
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://localhost');
    const { pathname } = url;
    const { method } = req;

    const isProbe = Boolean(req.headers['x-apify-container-server-readiness-probe']);
    if (!isProbe) resetIdle();

    try {
      if (pathname === '/' && method === 'GET') {
        if (isProbe) {
          res.writeHead(200, { 'content-type': 'text/plain' });
          return res.end('Readiness probe OK\n');
        }
        return sendJson(res, 200, {
          name: SERVER_INFO.name,
          version: SERVER_INFO.version,
          status: 'ready',
          mcpEndpoint: '/mcp',
          tools: TOOL_NAMES,
        });
      }

      if (pathname === '/health' && method === 'GET') {
        return sendJson(res, 200, {
          ok: true,
          name: SERVER_INFO.name,
          version: SERVER_INFO.version,
        });
      }

      if (pathname === '/mcp') {
        if (method === 'GET' || method === 'DELETE') {
          res.writeHead(405, { 'content-type': 'application/json', allow: 'POST' });
          return res.end(JSON.stringify({
            jsonrpc: '2.0',
            error: { code: -32000, message: 'Method not allowed on stateless MCP endpoint. Use POST /mcp.' },
            id: null,
          }));
        }

        if (method !== 'POST') {
          return sendJson(res, 405, { error: 'Method not allowed' });
        }

        const parsedBody = await readJsonBody(req);
        // Ensure broad client compatibility (Claude, Cursor, Apify MCP, curl)
        const accept = String(req.headers.accept || '');
        if (!accept.includes('text/event-stream') || !accept.includes('application/json')) {
          req.headers.accept = 'application/json, text/event-stream';
        }

        const mcpServer = createMcpServer({ charge, getProxyUrl, logger });
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
          enableJsonResponse: true,
        });

        res.on('close', () => {
          transport.close().catch(() => {});
          mcpServer.close().catch(() => {});
        });

        await mcpServer.connect(transport);
        await transport.handleRequest(req, res, parsedBody);
        return;
      }

      return sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      logger?.error?.(`HTTP error on ${method} ${pathname}: ${err.message}`);
      if (!res.headersSent) {
        return sendJson(res, err.status || 500, { error: err.message || 'Internal server error' });
      }
      res.end();
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '0.0.0.0', () => {
      server.off('error', reject);
      resolve();
    });
  });

  resetIdle();
  logger?.info?.(`Standby MCP server listening on 0.0.0.0:${port} (/mcp)`);

  const originalClose = server.close.bind(server);
  server.close = (...args) => {
    if (idleTimer) clearTimeout(idleTimer);
    return originalClose(...args);
  };

  return server;
}
