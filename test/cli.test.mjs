import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';

import { startServer } from '../server.mjs';

const execFileAsync = promisify(execFile);

test('cli send and latest-reply work against the router API', async (t) => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'prompt-router-cli-'));
  const promptPath = path.join(tempDir, 'prompt.txt');
  const filePath = path.join(tempDir, 'notes.txt');

  await writeFile(promptPath, 'Use the attached notes.');
  await writeFile(filePath, 'cli attachment');

  const { server } = await startServer({
    dataDir: tempDir,
    host: '127.0.0.1',
    port: 0
  });

  const address = server.address();
  assert(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(tempDir, { force: true, recursive: true });
  });

  const sendResult = await execFileAsync(
    process.execPath,
    [
      path.join(process.cwd(), 'cli.mjs'),
      'send',
      '--agent',
      'cli-test',
      '--title',
      'CLI test',
      '--prompt-file',
      promptPath,
      '--file',
      filePath
    ],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        PROMPT_ROUTER_BASE_URL: baseUrl
      }
    }
  );

  const created = JSON.parse(sendResult.stdout);
  assert.equal(created.title, 'CLI test');
  assert.equal(created.files.length, 1);

  await fetch(`${baseUrl}/api/replies`, {
    body: JSON.stringify({
      body: `${created.routingMarker}\n\nReply from test`,
      requestId: created.id
    }),
    headers: {
      'Content-Type': 'application/json'
    },
    method: 'POST'
  });

  const latestReply = await execFileAsync(
    process.execPath,
    [path.join(process.cwd(), 'cli.mjs'), 'latest-reply', created.id],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        PROMPT_ROUTER_BASE_URL: baseUrl
      }
    }
  );

  assert.match(latestReply.stdout, /Reply from test/);
});
