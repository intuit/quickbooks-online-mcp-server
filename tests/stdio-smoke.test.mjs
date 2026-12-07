import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

test('the built server lists read-only tools over stdio without network access', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'qbo-stdio-'));
  const denyNetwork = `import { Socket } from 'node:net';
    Socket.prototype.connect = () => process.exit(86);`;
  const client = new Client({ name: 'qbo-stdio-smoke', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [
      '--import', `data:text/javascript,${encodeURIComponent(denyNetwork)}`,
      fileURLToPath(new URL('../dist/index.js', import.meta.url)),
    ],
    cwd: scratch,
    env: {
      QUICKBOOKS_TOKEN_STORE_PATH: join(scratch, '.env'),
      QUICKBOOKS_CLIENT_ID: 'stdio-smoke-id',
      QUICKBOOKS_CLIENT_SECRET: 'stdio-smoke-secret',
      QUICKBOOKS_DISABLE_WRITE: 'true',
      QUICKBOOKS_DISABLE_UPDATE: 'true',
      QUICKBOOKS_DISABLE_DELETE: 'true',
    },
  });

  try {
    const options = { timeout: 5000 };
    await client.connect(transport, options);
    assert.equal(client.getServerVersion()?.name, 'QuickBooks Online MCP Server');
    const { tools } = await client.listTools(undefined, options);
    const schemas = new Map(tools.map(({ name, inputSchema }) => [name, inputSchema]));
    assert.ok(schemas.has('get_company_info'));
    assert.ok(schemas.get('get_balance_sheet')?.properties?.params);
    assert.ok(schemas.get('search_accounts')?.properties?.params);
    assert.ok(tools.every(({ name }) => !/^(create|update|delete)[_-]/.test(name)));
  } finally {
    await client.close();
    await rm(scratch, { recursive: true, force: true });
  }
});
