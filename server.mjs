import crypto from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

loadEnvFiles();

const PUBLIC_DIR = path.join(__dirname, 'public');
const DEFAULT_DATA_DIR = process.env.PROMPT_ROUTER_DATA_DIR || path.join(__dirname, 'data');
const DEFAULT_REPLY_SOURCE = 'GPT-5.5 Pro';
const MAX_BODY_BYTES = 50 * 1024 * 1024;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

const MIME_BY_EXTENSION = new Map([
  ['.c', 'text/plain'],
  ['.cc', 'text/plain'],
  ['.cpp', 'text/plain'],
  ['.css', 'text/css'],
  ['.csv', 'text/csv'],
  ['.go', 'text/plain'],
  ['.h', 'text/plain'],
  ['.html', 'text/html'],
  ['.java', 'text/plain'],
  ['.js', 'text/javascript'],
  ['.json', 'application/json'],
  ['.jsx', 'text/javascript'],
  ['.log', 'text/plain'],
  ['.md', 'text/markdown'],
  ['.mjs', 'text/javascript'],
  ['.patch', 'text/plain'],
  ['.php', 'text/plain'],
  ['.py', 'text/x-python'],
  ['.rb', 'text/plain'],
  ['.rs', 'text/plain'],
  ['.sh', 'text/x-shellscript'],
  ['.sql', 'text/plain'],
  ['.svg', 'image/svg+xml'],
  ['.toml', 'text/plain'],
  ['.ts', 'text/plain'],
  ['.tsx', 'text/plain'],
  ['.txt', 'text/plain'],
  ['.xml', 'application/xml'],
  ['.yaml', 'text/yaml'],
  ['.yml', 'text/yaml']
]);

const STATIC_TYPES = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.svg', 'image/svg+xml']
]);

const TEXT_HINT_EXTENSIONS = new Set([
  '.c',
  '.cc',
  '.cpp',
  '.css',
  '.csv',
  '.go',
  '.h',
  '.html',
  '.java',
  '.js',
  '.json',
  '.jsx',
  '.log',
  '.md',
  '.mjs',
  '.patch',
  '.php',
  '.py',
  '.rb',
  '.rs',
  '.sh',
  '.sql',
  '.svg',
  '.toml',
  '.ts',
  '.tsx',
  '.txt',
  '.xml',
  '.yaml',
  '.yml'
]);

class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

function loadEnvFiles() {
  const originalEnv = new Set(Object.keys(process.env));

  for (const fileName of ['.env', '.env.local']) {
    const filePath = path.join(__dirname, fileName);

    if (!existsSync(filePath)) {
      continue;
    }

    const lines = readFileSync(filePath, 'utf8').split(/\r?\n/);

    for (const line of lines) {
      const trimmed = line.trim();

      if (!trimmed || trimmed.startsWith('#')) {
        continue;
      }

      const separatorIndex = trimmed.indexOf('=');

      if (separatorIndex === -1) {
        continue;
      }

      const key = trimmed.slice(0, separatorIndex).trim();
      let value = trimmed.slice(separatorIndex + 1).trim();

      if (!key || originalEnv.has(key)) {
        continue;
      }

      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }

      process.env[key] = value;
    }
  }
}

function parseCsv(value = '') {
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function normalizeHost(value = '') {
  const host = value.trim().toLowerCase();

  if (!host) {
    return '';
  }

  if (host.startsWith('[')) {
    return host.slice(1, host.indexOf(']'));
  }

  return host.split(':')[0];
}

function getAllowedHosts() {
  return new Set([
    ...LOOPBACK_HOSTS,
    ...parseCsv(process.env.PROMPT_ROUTER_ALLOWED_HOSTS || process.env.ALLOWED_HOSTS).map(normalizeHost)
  ]);
}

function getAccessToken() {
  return process.env.PROMPT_ROUTER_ACCESS_TOKEN || process.env.PROMPT_ROUTER_TOKEN || '';
}

function isLoopbackHost(host) {
  return LOOPBACK_HOSTS.has(normalizeHost(host));
}

function assertAllowedHost(req) {
  const host = normalizeHost(req.headers.host || '');

  if (!host || getAllowedHosts().has(host)) {
    return;
  }

  throw new HttpError(403, `Host "${host}" is not allowed.`);
}

function getBearerToken(req) {
  const authorization = req.headers.authorization || '';
  const match = authorization.match(/^Bearer\s+(.+)$/i);

  if (match) {
    return match[1].trim();
  }

  const headerToken = req.headers['x-pro-prompt-bridge-token'] || req.headers['x-prompt-router-token'];
  return Array.isArray(headerToken) ? headerToken[0] : headerToken || '';
}

function assertApiAccess(req) {
  if (isLoopbackHost(req.headers.host || '')) {
    return;
  }

  const accessToken = getAccessToken();

  if (!accessToken) {
    throw new HttpError(403, 'PROMPT_ROUTER_ACCESS_TOKEN must be set before exposing non-loopback hosts.');
  }

  const suppliedToken = getBearerToken(req);

  if (!suppliedToken || suppliedToken !== accessToken) {
    throw new HttpError(401, 'A valid prompt router access token is required.');
  }
}

function assertJsonRequest(req) {
  const contentType = String(req.headers['content-type'] || '').toLowerCase();

  if (!contentType.startsWith('application/json')) {
    throw new HttpError(415, 'API writes require Content-Type: application/json.');
  }
}

function nowIso() {
  return new Date().toISOString();
}

function createId(prefix) {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function ensureDir(dirPath) {
  mkdirSync(dirPath, { recursive: true });
}

function readJson(filePath, fallback) {
  if (!existsSync(filePath)) {
    return fallback;
  }

  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    throw new Error(`${filePath} contains invalid JSON.`);
  }
}

function stripOriginalPaths(state) {
  let changed = false;

  for (const request of state.requests || []) {
    for (const file of request.files || []) {
      if (Object.hasOwn(file, 'originalPath')) {
        delete file.originalPath;
        changed = true;
      }
    }
  }

  return changed;
}

function sanitizeFilename(name) {
  const cleaned = String(name || 'attachment')
    .replace(/[^\w.\-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

  return cleaned || 'attachment';
}

function inferMediaType(name) {
  return MIME_BY_EXTENSION.get(path.extname(name).toLowerCase()) || 'application/octet-stream';
}

function looksLikeText(buffer, mediaType, name) {
  const lowered = String(mediaType || '').toLowerCase();

  if (
    lowered.startsWith('text/') ||
    lowered.includes('json') ||
    lowered.includes('xml') ||
    lowered.includes('javascript') ||
    lowered.includes('yaml')
  ) {
    return true;
  }

  if (TEXT_HINT_EXTENSIONS.has(path.extname(name).toLowerCase())) {
    return true;
  }

  const sample = buffer.subarray(0, Math.min(buffer.length, 1024));

  for (const byte of sample) {
    if (byte === 0) {
      return false;
    }
  }

  return true;
}

function buildPreview(text, limit = 4000) {
  if (text.length <= limit) {
    return text;
  }

  return `${text.slice(0, limit)}\n\n... [truncated ${text.length - limit} chars]`;
}

function formatBytes(size) {
  if (size < 1024) {
    return `${size} B`;
  }

  if (size < 1024 * 1024) {
    return `${(size / 1024).toFixed(1)} KB`;
  }

  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function summarizeRequest(request) {
  const latestReply = request.replies.at(-1);

  return {
    createdAt: request.createdAt,
    fileCount: request.files.length,
    id: request.id,
    latestReplyAt: latestReply?.createdAt || null,
    replyCount: request.replies.length,
    status: request.status,
    title: request.title,
    updatedAt: request.updatedAt
  };
}

function parseRoutingMarker(body) {
  const match = body.match(/\[PROMPT_ROUTER_REPLY\s+request_id=([A-Za-z0-9_-]+)\s*\]/);

  if (!match) {
    return null;
  }

  return {
    marker: match[0],
    requestId: match[1]
  };
}

function serializeRequest(request) {
  return {
    createdAt: request.createdAt,
    files: request.files.map((file) => ({
      createdAt: file.createdAt,
      downloadUrl: `/api/requests/${request.id}/files/${file.id}/raw`,
      id: file.id,
      mediaType: file.mediaType,
      name: file.name,
      preview: file.preview,
      size: file.size,
      sizeLabel: formatBytes(file.size),
      textLike: file.textLike,
      textUrl: file.textLike ? `/api/requests/${request.id}/files/${file.id}/text` : null
    })),
    handoffUrl: `/api/requests/${request.id}/handoff.txt`,
    id: request.id,
    meta: request.meta,
    prompt: request.prompt,
    replies: request.replies,
    routingMarker: request.routingMarker,
    status: request.status,
    title: request.title,
    updatedAt: request.updatedAt
  };
}

function respondJson(res, statusCode, payload) {
  const json = JSON.stringify(payload, null, 2);
  res.writeHead(statusCode, {
    'Content-Length': Buffer.byteLength(json),
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(json);
}

function respondText(res, statusCode, body, headers = {}) {
  res.writeHead(statusCode, {
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
    'Content-Type': 'text/plain; charset=utf-8',
    ...headers
  });
  res.end(body);
}

function streamFile(res, filePath, headers = {}, headOnly = false) {
  const stats = statSync(filePath);
  res.writeHead(200, {
    'Cache-Control': 'no-store',
    'Content-Length': stats.size,
    ...headers
  });

  if (headOnly) {
    res.end();
    return;
  }

  createReadStream(filePath).pipe(res);
}

async function readBody(req, limit = MAX_BODY_BYTES) {
  const chunks = [];
  let total = 0;

  for await (const chunk of req) {
    total += chunk.length;

    if (total > limit) {
      throw new HttpError(413, 'Request body is too large.');
    }

    chunks.push(chunk);
  }

  return Buffer.concat(chunks);
}

async function readJsonBody(req) {
  const bodyBuffer = await readBody(req);

  if (bodyBuffer.length === 0) {
    return {};
  }

  try {
    return JSON.parse(bodyBuffer.toString('utf8'));
  } catch {
    throw new HttpError(400, 'Request body must be valid JSON.');
  }
}

function createStore(dataDir) {
  const attachmentsDir = path.join(dataDir, 'attachments');
  const storePath = path.join(dataDir, 'store.json');

  ensureDir(dataDir);
  ensureDir(attachmentsDir);

  const initial = readJson(storePath, { requests: [] });
  const state = {
    requests: Array.isArray(initial.requests) ? initial.requests : []
  };
  const stateWasSanitized = stripOriginalPaths(state);

  function persist() {
    const tempPath = `${storePath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tempPath, JSON.stringify(state, null, 2));
    renameSync(tempPath, storePath);
  }

  if (stateWasSanitized) {
    persist();
  }

  function getRequest(requestId) {
    return state.requests.find((request) => request.id === requestId) || null;
  }

  function getFile(requestId, fileId) {
    const request = getRequest(requestId);

    if (!request) {
      return null;
    }

    const file = request.files.find((entry) => entry.id === fileId) || null;
    return file ? { file, request } : null;
  }

  function reorderRequests() {
    state.requests.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  }

  function buildTitle(payload) {
    if (typeof payload.title === 'string' && payload.title.trim()) {
      return payload.title.trim();
    }

    const firstPromptLine = String(payload.prompt || '')
      .split('\n')
      .map((line) => line.trim())
      .find(Boolean);

    return firstPromptLine?.slice(0, 80) || 'Untitled request';
  }

  function persistBuffer(requestId, name, buffer) {
    const fileId = createId('file');
    const storedName = `${requestId}_${fileId}_${sanitizeFilename(name)}`;
    const filePath = path.join(attachmentsDir, storedName);
    writeFileSync(filePath, buffer);
    return { fileId, filePath, storedName };
  }

  function createFileRecord(requestId, entry) {
    if (!entry || typeof entry !== 'object') {
      throw new HttpError(400, 'Each file entry must be an object.');
    }

    let buffer;
    let name;
    if (typeof entry.path === 'string' && entry.path.trim()) {
      if (!['1', 'true'].includes(String(process.env.PROMPT_ROUTER_ALLOW_FILE_PATHS || '').toLowerCase())) {
        throw new HttpError(
          400,
          'Server-side file path reads are disabled. Send "content" or "base64Content" instead.'
        );
      }

      const originalPath = path.resolve(entry.path.trim());
      buffer = readFileSync(originalPath);
      name = entry.name || entry.label || path.basename(originalPath);
    } else if (typeof entry.content === 'string') {
      buffer = Buffer.from(entry.content, 'utf8');
      name = entry.name || entry.label || 'attachment.txt';
    } else if (typeof entry.base64Content === 'string') {
      buffer = Buffer.from(entry.base64Content, 'base64');
      name = entry.name || entry.label || 'attachment.bin';
    } else {
      throw new HttpError(
        400,
        'Each file needs either a readable "path", a UTF-8 "content" string, or "base64Content".'
      );
    }

    const safeName = sanitizeFilename(name);
    const mediaType = entry.mediaType || inferMediaType(safeName);
    const textLike = looksLikeText(buffer, mediaType, safeName);
    const { fileId, storedName } = persistBuffer(requestId, safeName, buffer);
    const preview = textLike ? buildPreview(buffer.toString('utf8')) : null;

    return {
      createdAt: nowIso(),
      id: fileId,
      mediaType,
      name: safeName,
      preview,
      size: buffer.length,
      storedName,
      textLike
    };
  }

  function createRequest(payload) {
    const prompt = typeof payload.prompt === 'string' ? payload.prompt : '';

    if (!prompt.trim() && !(Array.isArray(payload.files) && payload.files.length)) {
      throw new HttpError(400, 'A request needs a prompt, at least one file, or both.');
    }

    const id = createId('req');
    const timestamp = nowIso();
    const request = {
      createdAt: timestamp,
      files: [],
      id,
      meta: {
        agent: typeof payload.agent === 'string' ? payload.agent.trim() : '',
        source: typeof payload.source === 'string' ? payload.source.trim() : ''
      },
      prompt,
      replies: [],
      routingMarker: `[PROMPT_ROUTER_REPLY request_id=${id}]`,
      status: 'waiting',
      title: buildTitle(payload),
      updatedAt: timestamp
    };

    if (Array.isArray(payload.files)) {
      request.files = payload.files.map((entry) => createFileRecord(id, entry));
    }

    state.requests.push(request);
    reorderRequests();
    persist();

    return request;
  }

  function addReply(payload) {
    const body = typeof payload.body === 'string' ? payload.body : '';

    if (!body.trim()) {
      throw new HttpError(400, 'Reply body is required.');
    }

    const detected = parseRoutingMarker(body);
    const explicitRequestId = typeof payload.requestId === 'string' ? payload.requestId.trim() : '';

    if (detected && explicitRequestId && explicitRequestId !== detected.requestId) {
      throw new HttpError(409, 'Reply marker does not match the selected request.');
    }

    const requestId = detected?.requestId || explicitRequestId;

    if (!requestId) {
      throw new HttpError(400, 'Reply routing is missing. Select a request or include a routing marker.');
    }

    const request = getRequest(requestId);

    if (!request) {
      throw new HttpError(404, `Request "${requestId}" was not found.`);
    }

    const timestamp = nowIso();
    const reply = {
      body,
      createdAt: timestamp,
      detectedRequestId: detected?.requestId || null,
      id: createId('reply'),
      markerPresent: Boolean(detected),
      source: typeof payload.source === 'string' && payload.source.trim() ? payload.source.trim() : DEFAULT_REPLY_SOURCE
    };

    request.replies.push(reply);
    request.status = 'answered';
    request.updatedAt = timestamp;
    reorderRequests();
    persist();

    return { reply, request };
  }

  function readFileBuffer(file) {
    return readFileSync(path.join(attachmentsDir, file.storedName));
  }

  function buildHandoffText(requestId) {
    const request = getRequest(requestId);

    if (!request) {
      throw new HttpError(404, `Request "${requestId}" was not found.`);
    }

    const lines = [
      `${request.title}`,
      '',
      `Request ID: ${request.id}`,
      `Created: ${request.createdAt}`
    ];

    if (request.meta.agent) {
      lines.push(`Agent: ${request.meta.agent}`);
    }

    lines.push('', 'Prompt:', request.prompt || '(no prompt)', '', 'Reply routing:');
    lines.push('Start your response with this exact first line:');
    lines.push(request.routingMarker);
    lines.push('If that line is missing, the reply can still be pasted back manually in the router.');

    if (request.files.length) {
      lines.push('', 'Attached context:');
    }

    for (const file of request.files) {
      if (file.textLike) {
        lines.push('', `--- BEGIN FILE: ${file.name} (${file.mediaType}) ---`);
        lines.push(readFileBuffer(file).toString('utf8'));
        lines.push(`--- END FILE: ${file.name} ---`);
      } else {
        lines.push(`- ${file.name} (${file.mediaType}, ${formatBytes(file.size)})`);
      }
    }

    return lines.join('\n');
  }

  return {
    addReply,
    buildHandoffText,
    createRequest,
    dataDir,
    getFile,
    getRequest,
    listRequests() {
      reorderRequests();
      return state.requests.map(summarizeRequest);
    },
    readFileBuffer,
    serializeRequest
  };
}

function serveStaticAsset(reqPath, res, headOnly = false) {
  let relativePath;

  try {
    relativePath = decodeURIComponent(reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, ''));
  } catch {
    return false;
  }

  const filePath = path.resolve(PUBLIC_DIR, relativePath);

  if ((filePath !== PUBLIC_DIR && !filePath.startsWith(`${PUBLIC_DIR}${path.sep}`)) || !existsSync(filePath)) {
    return false;
  }

  if (!statSync(filePath).isFile()) {
    return false;
  }

  const ext = path.extname(filePath).toLowerCase();
  streamFile(
    res,
    filePath,
    {
      'Content-Type': STATIC_TYPES.get(ext) || 'application/octet-stream'
    },
    headOnly
  );

  return true;
}

async function handleRequest(req, res, store) {
  if (!req.url) {
    throw new HttpError(400, 'Request URL is missing.');
  }

  assertAllowedHost(req);

  const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
  const pathname = url.pathname;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      Allow: 'GET,POST,OPTIONS'
    });
    res.end();
    return;
  }

  if (req.method === 'GET' && pathname === '/api/requests') {
    assertApiAccess(req);
    respondJson(res, 200, store.listRequests());
    return;
  }

  if (req.method === 'POST' && pathname === '/api/requests') {
    assertApiAccess(req);
    assertJsonRequest(req);
    const payload = await readJsonBody(req);
    const request = store.createRequest(payload);
    respondJson(res, 201, store.serializeRequest(request));
    return;
  }

  if (req.method === 'POST' && pathname === '/api/replies') {
    assertApiAccess(req);
    assertJsonRequest(req);
    const payload = await readJsonBody(req);
    const { request, reply } = store.addReply(payload);
    respondJson(res, 201, {
      reply,
      request: store.serializeRequest(request)
    });
    return;
  }

  const requestMatch = pathname.match(/^\/api\/requests\/([^/]+)$/);

  if (req.method === 'GET' && requestMatch) {
    assertApiAccess(req);
    const requestId = decodeURIComponent(requestMatch[1]);
    const request = store.getRequest(requestId);

    if (!request) {
      throw new HttpError(404, `Request "${requestId}" was not found.`);
    }

    respondJson(res, 200, store.serializeRequest(request));
    return;
  }

  const handoffMatch = pathname.match(/^\/api\/requests\/([^/]+)\/handoff\.txt$/);

  if (req.method === 'GET' && handoffMatch) {
    assertApiAccess(req);
    const requestId = decodeURIComponent(handoffMatch[1]);
    const handoff = store.buildHandoffText(requestId);
    const safeName = sanitizeFilename(`${requestId}-handoff.txt`);
    respondText(res, 200, handoff, {
      'Content-Disposition': `attachment; filename="${safeName}"`
    });
    return;
  }

  const rawFileMatch = pathname.match(/^\/api\/requests\/([^/]+)\/files\/([^/]+)\/raw$/);

  if (req.method === 'GET' && rawFileMatch) {
    assertApiAccess(req);
    const requestId = decodeURIComponent(rawFileMatch[1]);
    const fileId = decodeURIComponent(rawFileMatch[2]);
    const result = store.getFile(requestId, fileId);

    if (!result) {
      throw new HttpError(404, 'Attachment was not found.');
    }

    streamFile(res, path.join(store.dataDir, 'attachments', result.file.storedName), {
      'Content-Disposition': `attachment; filename="${result.file.name}"`,
      'Content-Type': result.file.mediaType
    });
    return;
  }

  const textFileMatch = pathname.match(/^\/api\/requests\/([^/]+)\/files\/([^/]+)\/text$/);

  if (req.method === 'GET' && textFileMatch) {
    assertApiAccess(req);
    const requestId = decodeURIComponent(textFileMatch[1]);
    const fileId = decodeURIComponent(textFileMatch[2]);
    const result = store.getFile(requestId, fileId);

    if (!result) {
      throw new HttpError(404, 'Attachment was not found.');
    }

    if (!result.file.textLike) {
      throw new HttpError(415, 'This attachment is not exposed as inline text.');
    }

    respondText(res, 200, store.readFileBuffer(result.file).toString('utf8'), {
      'Content-Disposition': `inline; filename="${result.file.name}"`
    });
    return;
  }

  if ((req.method === 'GET' || req.method === 'HEAD') && serveStaticAsset(pathname, res, req.method === 'HEAD')) {
    return;
  }

  throw new HttpError(404, 'Route not found.');
}

export function createServer(options = {}) {
  const dataDir = path.resolve(options.dataDir || DEFAULT_DATA_DIR);
  const store = createStore(dataDir);
  const server = http.createServer(async (req, res) => {
    try {
      await handleRequest(req, res, store);
    } catch (error) {
      const statusCode = error instanceof HttpError ? error.statusCode : 500;
      respondJson(res, statusCode, {
        error: error instanceof Error ? error.message : 'Unexpected error.'
      });
    }
  });

  return {
    dataDir,
    server,
    store
  };
}

export async function startServer(options = {}) {
  const host = options.host || process.env.PROMPT_ROUTER_HOST || process.env.HOST || '127.0.0.1';
  const port = Number(options.port ?? process.env.PROMPT_ROUTER_PORT ?? process.env.PORT ?? 4310);
  const { dataDir, server, store } = createServer(options);

  await new Promise((resolve) => server.listen(port, host, resolve));

  return {
    dataDir,
    host,
    port,
    server,
    store
  };
}

if (process.argv[1] === __filename) {
  const { host, port, dataDir } = await startServer();
  console.log(`Pro Prompt Bridge listening on http://${host}:${port}`);
  console.log(`Data directory: ${dataDir}`);
}
