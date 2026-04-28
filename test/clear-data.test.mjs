import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';

const execFileAsync = promisify(execFile);

test('clear-data removes runtime store and attachments from configured data dir', async (t) => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'prompt-router-clear-'));
  const attachmentDir = path.join(tempDir, 'attachments');

  await mkdir(attachmentDir, { recursive: true });
  await writeFile(path.join(tempDir, 'store.json'), '{"requests":[{"id":"req_test"}]}');
  await writeFile(path.join(attachmentDir, 'req_test_file.txt'), 'attachment');

  t.after(async () => {
    await rm(tempDir, { force: true, recursive: true });
  });

  const result = await execFileAsync(process.execPath, [path.join(process.cwd(), 'scripts/clear-data.mjs')], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PROMPT_ROUTER_DATA_DIR: tempDir
    }
  });

  assert.match(result.stdout, /Cleared prompt runtime data/);
  await assert.rejects(stat(path.join(tempDir, 'store.json')), { code: 'ENOENT' });
  await assert.rejects(stat(attachmentDir), { code: 'ENOENT' });
});
