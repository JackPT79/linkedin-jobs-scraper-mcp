#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createMcpServer } from './mcp.js';

const logger = {
  info: (m) => process.stderr.write(`[info] ${m}\n`),
  warning: (m) => process.stderr.write(`[warn] ${m}\n`),
  error: (m) => process.stderr.write(`[error] ${m}\n`),
};

const server = createMcpServer({ logger });
const transport = new StdioServerTransport();
await server.connect(transport);
