import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';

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

function requestWithHost(port, host, options = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        headers: { Host: host, ...(options.headers || {}) },
        host: '127.0.0.1',
        method: options.method || 'HEAD',
        path: options.path || '/',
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
      { content: await readFile(sourceFile, 'utf8'), name: 'context.md' },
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
  assert.match(handoffText, /Include this exact line at the start of your response:/);
  assert.match(handoffText, /\[PROMPT_ROUTER_REPLY request_id=/);
  assert.doesNotMatch(handoffText, /pasted back manually/);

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

  const apiResponse = await fetch(`${baseUrl}/api/requests`);
  assert.equal(apiResponse.headers.has('access-control-allow-origin'), false);

  const pathResponse = await postJson(`${baseUrl}/api/requests`, {
    files: [{ path: sourceFile }],
    prompt: 'Attempt a path upload.'
  });
  assert.equal(pathResponse.status, 400);

  const textPostResponse = await fetch(`${baseUrl}/api/requests`, {
    body: JSON.stringify({
      prompt: 'Attempt a simple cross-origin-safe write shape.'
    }),
    headers: {
      'Content-Type': 'text/plain'
    },
    method: 'POST'
  });
  assert.equal(textPostResponse.status, 415);

  const mismatchResponse = await postJson(`${baseUrl}/api/replies`, {
    body: `${created.routingMarker}\n\nWrong target`,
    requestId: 'req_mismatch'
  });
  assert.equal(mismatchResponse.status, 409);

  assert.equal(await requestWithHost(address.port, '127.0.0.1'), 200);

  const previousAllowedHosts = process.env.PROMPT_ROUTER_ALLOWED_HOSTS;
  const previousAccessToken = process.env.PROMPT_ROUTER_ACCESS_TOKEN;

  try {
    process.env.PROMPT_ROUTER_ALLOWED_HOSTS = 'example.invalid';
    delete process.env.PROMPT_ROUTER_ACCESS_TOKEN;
    assert.equal(await requestWithHost(address.port, 'example.invalid', { method: 'GET', path: '/api/requests' }), 403);

    process.env.PROMPT_ROUTER_ACCESS_TOKEN = 'test-token';
    assert.equal(await requestWithHost(address.port, 'example.invalid', { method: 'GET', path: '/api/requests' }), 401);
    assert.equal(
      await requestWithHost(address.port, 'example.invalid', {
        headers: {
          Authorization: 'Bearer test-token'
        },
        method: 'GET',
        path: '/api/requests'
      }),
      200
    );
  } finally {
    if (previousAllowedHosts === undefined) {
      delete process.env.PROMPT_ROUTER_ALLOWED_HOSTS;
    } else {
      process.env.PROMPT_ROUTER_ALLOWED_HOSTS = previousAllowedHosts;
    }

    if (previousAccessToken === undefined) {
      delete process.env.PROMPT_ROUTER_ACCESS_TOKEN;
    } else {
      process.env.PROMPT_ROUTER_ACCESS_TOKEN = previousAccessToken;
    }
  }
});

test('server defaults to loopback binding', async (t) => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'prompt-router-loopback-'));
  const previousHost = process.env.PROMPT_ROUTER_HOST;
  const previousNodeHost = process.env.HOST;

  delete process.env.PROMPT_ROUTER_HOST;
  delete process.env.HOST;

  const { host, server } = await startServer({
    dataDir: tempDir,
    port: 0
  });

  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(tempDir, { force: true, recursive: true });

    if (previousHost === undefined) {
      delete process.env.PROMPT_ROUTER_HOST;
    } else {
      process.env.PROMPT_ROUTER_HOST = previousHost;
    }

    if (previousNodeHost === undefined) {
      delete process.env.HOST;
    } else {
      process.env.HOST = previousNodeHost;
    }
  });

  const address = server.address();
  assert(address && typeof address === 'object');
  assert.equal(host, '127.0.0.1');
  assert.equal(address.address, '127.0.0.1');
});
