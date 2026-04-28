import { readFileSync } from 'node:fs';
import path from 'node:path';

function usage() {
  console.error(`Usage:
  node cli.mjs send [--title TEXT] [--agent NAME] (--prompt TEXT | --prompt-file PATH) [--file PATH ...]
  node cli.mjs get REQUEST_ID
  node cli.mjs latest-reply REQUEST_ID

Environment:
  PROMPT_ROUTER_BASE_URL      Default: http://127.0.0.1:4310
  PROMPT_ROUTER_ACCESS_TOKEN  Optional bearer token for non-loopback hosts`);
}

function parseArgs(argv) {
  const args = argv.slice(2);
  const command = args.shift();

  if (!command) {
    usage();
    process.exit(1);
  }

  const options = {
    _: []
  };

  for (let index = 0; index < args.length; index += 1) {
    const value = args[index];

    if (!value.startsWith('--')) {
      options._.push(value);
      continue;
    }

    const key = value.slice(2);

    if (key === 'file') {
      const filePath = args[index + 1];

      if (!filePath) {
        throw new Error('--file requires a path.');
      }

      options.file = options.file || [];
      options.file.push(filePath);
      index += 1;
      continue;
    }

    const optionValue = args[index + 1];

    if (!optionValue) {
      throw new Error(`--${key} requires a value.`);
    }

    options[key] = optionValue;
    index += 1;
  }

  return { command, options };
}

async function requestJson(baseUrl, pathname, init = {}) {
  const accessToken = process.env.PROMPT_ROUTER_ACCESS_TOKEN || process.env.PROMPT_ROUTER_TOKEN || '';
  const response = await fetch(new URL(pathname, baseUrl), {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...(init.headers || {})
    }
  });

  const text = await response.text();
  const payload = text ? JSON.parse(text) : {};

  if (!response.ok) {
    throw new Error(payload.error || `Request failed with status ${response.status}.`);
  }

  return payload;
}

function buildSendPayload(options) {
  const prompt =
    typeof options.prompt === 'string'
      ? options.prompt
      : typeof options['prompt-file'] === 'string'
        ? readFileSync(options['prompt-file'], 'utf8')
        : '';

  if (!prompt.trim()) {
    throw new Error('send requires --prompt or --prompt-file.');
  }

  return {
    agent: options.agent || 'local-agent',
    files: (options.file || []).map((filePath) => ({
      base64Content: readFileSync(filePath).toString('base64'),
      name: path.basename(filePath)
    })),
    prompt,
    title: options.title || ''
  };
}

async function main() {
  const { command, options } = parseArgs(process.argv);
  const baseUrl = process.env.PROMPT_ROUTER_BASE_URL || 'http://127.0.0.1:4310';

  if (command === 'send') {
    const payload = buildSendPayload(options);
    const result = await requestJson(baseUrl, '/api/requests', {
      body: JSON.stringify(payload),
      method: 'POST'
    });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }

  if (command === 'get') {
    const requestId = options._[0];

    if (!requestId) {
      throw new Error('get requires REQUEST_ID.');
    }

    const result = await requestJson(baseUrl, `/api/requests/${requestId}`);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }

  if (command === 'latest-reply') {
    const requestId = options._[0];

    if (!requestId) {
      throw new Error('latest-reply requires REQUEST_ID.');
    }

    const result = await requestJson(baseUrl, `/api/requests/${requestId}`);
    const latestReply = result.replies.at(-1);

    if (!latestReply) {
      process.exitCode = 2;
      return;
    }

    process.stdout.write(latestReply.body);
    if (!latestReply.body.endsWith('\n')) {
      process.stdout.write('\n');
    }
    return;
  }

  usage();
  process.exit(1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
