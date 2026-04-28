import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';

import { startServer } from '../server.mjs';

async function postJson(url, payload) {
  return fetch(url, {
    body: JSON.stringify(payload),
    headers: {
      'Content-Type': 'application/json'
    },
    method: 'POST'
  });
}

function requestWithHost(port, host) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        headers: { Host: host },
        host: '127.0.0.1',
        method: 'HEAD',
        path: '/',
        port
      },
      (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      }
    );

    req.on('error', reject);
    req.end();
  });
}

test('requests include text attachments in the handoff and accept routed replies', async (t) => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'prompt-router-'));
  const sourceFile = path.join(tempDir, 'context.md');
  await writeFile(sourceFile, '# Context\n\nUse this in the answer.\n');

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

  const createResponse = await postJson(`${baseUrl}/api/requests`, {
    agent: 'test-agent',
    files: [
      { path: sourceFile },
      { content: 'inline text block', name: 'notes.txt' }
    ],
    prompt: 'Please answer the attached question.'
  });

  assert.equal(createResponse.status, 201);
  const created = await createResponse.json();
  assert.equal(created.files.length, 2);
  assert.match(created.routingMarker, /\[PROMPT_ROUTER_REPLY request_id=req_/);

  const handoffText = await fetch(`${baseUrl}${created.handoffUrl}`).then((response) => response.text());
  assert.match(handoffText, /BEGIN FILE: context.md/);
  assert.match(handoffText, /inline text block/);
  assert.match(handoffText, /\[PROMPT_ROUTER_REPLY request_id=/);

  const replyResponse = await postJson(`${baseUrl}/api/replies`, {
    body: 'Answer is ready.',
    requestId: created.id
  });

  assert.equal(replyResponse.status, 201);
  const replied = await replyResponse.json();
  assert.equal(replied.request.replies.length, 1);
  assert.equal(replied.request.status, 'answered');
  assert.equal(replied.reply.source, 'GPT-5.5 Pro');

  const routedResponse = await postJson(`${baseUrl}/api/replies`, {
    body: `${created.routingMarker}\n\nSecond answer`
  });

  assert.equal(routedResponse.status, 201);
  const routed = await routedResponse.json();
  assert.equal(routed.request.replies.length, 2);
  assert.equal(routed.reply.markerPresent, true);

  const detail = await fetch(`${baseUrl}/api/requests/${created.id}`).then((response) => response.json());
  assert.equal(detail.replies.length, 2);

  const textFile = detail.files.find((file) => file.name === 'context.md');
  assert(textFile?.textUrl);
  const fileText = await fetch(`${baseUrl}${textFile.textUrl}`).then((response) => response.text());
  assert.match(fileText, /Use this in the answer/);

  assert.equal(await requestWithHost(address.port, '127.0.0.1'), 200);
  assert.equal(await requestWithHost(address.port, 'example.invalid'), 403);
});
