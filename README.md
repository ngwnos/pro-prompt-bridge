# Pro Prompt Bridge

Minimal local bridge between coding agents and browser-mediated GPT Pro replies.

What it does:

- local agents `POST` prompt requests with files
- the browser UI lets the user copy a full GPT handoff or download attachments
- text-like attachments can be copied inline
- the UI has a reply inbox for pasting GPT output back
- replies can auto-route when GPT preserves the generated marker, but manual routing still works when the marker is missing

## Start

```bash
npm install
npm run build
npm start
```

Open `http://127.0.0.1:4310`.

The server stores runtime data in `./data` by default. Override with `PROMPT_ROUTER_DATA_DIR=/some/path`.
To delete saved prompts, replies, and attachments, run `npm run clear-data`.

The production server serves the static UI from `./public`. Frontend source lives in `./client/src`.

For host-specific settings, copy `.env.example` to `.env.local` and edit it there. `.env.local` is ignored by git. Put public tunnel domains or other allowed hosts in `PROMPT_ROUTER_ALLOWED_HOSTS` and `VITE_ALLOWED_HOSTS`, not in tracked source files.

If the server is reachable through a non-loopback host, set `PROMPT_ROUTER_ACCESS_TOKEN`. The browser UI stores that token locally and sends it as a bearer token for API calls. Same-origin browser access does not need CORS, so the API does not emit permissive CORS headers. Write endpoints reject non-JSON requests to avoid simple browser POSTs against a local loopback server.

The server and dev UI bind to `127.0.0.1` by default. For a trusted LAN or tunnel, opt in explicitly:

```bash
PROMPT_ROUTER_HOST=0.0.0.0 npm start
npm run dev -- --host 0.0.0.0
```

## Security Model

This is a local single-user tool, not a hosted multi-user service.

- Runtime prompt data lives in `./data` by default and is ignored by git.
- Non-loopback API access requires both an allowed host and `PROMPT_ROUTER_ACCESS_TOKEN`.
- The API intentionally avoids permissive CORS headers.
- Server-side file path reads are disabled unless `PROMPT_ROUTER_ALLOW_FILE_PATHS=1`.
- Use `npm run clear-data` when you want to remove saved prompt/reply history.

## Development

Run the API server and Vite UI separately:

```bash
npm start
npm run dev
```

The Vite dev server proxies `/api` to `http://127.0.0.1:4310`.

## Agent helper CLI

For local agents, use the bundled helper instead of writing raw `curl` by hand:

```bash
node cli.mjs send \
  --agent codex-worker \
  --title "Ask GPT Pro for a rewrite" \
  --prompt-file /tmp/prompt.txt \
  --file /path/to/project/context.md
```

For non-loopback hosts, set `PROMPT_ROUTER_ACCESS_TOKEN` in the agent environment so the CLI can authenticate.

Fetch the full request:

```bash
node cli.mjs get req_xxxxx
```

Read just the latest reply body:

```bash
node cli.mjs latest-reply req_xxxxx
```

## Agent API

Create a request:

```bash
curl -X POST http://127.0.0.1:4310/api/requests \
  -H 'content-type: application/json' \
  -d '{
    "agent": "codex-worker",
    "title": "Ask GPT Pro for a rewrite",
    "prompt": "Rewrite the attached text and preserve meaning.",
    "files": [
      { "name": "context.md", "content": "Inline text context." },
      { "name": "notes.txt", "content": "Extra inline context." }
    ]
  }'
```

The HTTP API does not read server-side file paths by default. Use the CLI `--file` option, `content`, or `base64Content` instead. If you are running a trusted local-only instance and need legacy path reads, set `PROMPT_ROUTER_ALLOW_FILE_PATHS=1`.

The response includes:

- `id`
- `routingMarker`
- `handoffUrl`
- file metadata and reply history

Poll a request for replies:

```bash
curl http://127.0.0.1:4310/api/requests/req_xxxxx
```

The latest reply is the last item in `replies`.

## GPT routing marker

Each request gets a marker like:

```text
[PROMPT_ROUTER_REPLY request_id=req_abc123]
```

The generated handoff tells GPT Pro to start its reply with that exact line. If the line comes back, the router can identify the target request from pasted text alone.

If GPT omits the line, the UI still works because the user can paste the response into the selected request in the reply inbox.

## Browser flow

1. Agent posts a request.
2. User opens the UI, selects the request, and clicks `Handoff`.
3. User sends that handoff to GPT Pro.
4. User pastes the reply into the inbox and submits it.
5. Agent polls the request detail endpoint and reads the stored reply.

## Checks

```bash
npm run check
```
