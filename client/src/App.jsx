import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge,
  Box,
  Button,
  Flex,
  Heading,
  IconButton,
  ScrollArea,
  Select,
  Separator,
  Text,
  TextArea,
  Theme,
  Tooltip
} from '@radix-ui/themes';
import {
  CheckCircledIcon,
  ClipboardCopyIcon,
  DotFilledIcon,
  DownloadIcon,
  FileTextIcon,
  PaperPlaneIcon,
  ReloadIcon
} from '@radix-ui/react-icons';

const ROUTING_REGEX = /\[PROMPT_ROUTER_REPLY\s+request_id=([A-Za-z0-9_-]+)\s*\]/;
const REPLY_SOURCE = 'GPT-5.5 Pro';
const ACCESS_TOKEN_KEY = 'pro-prompt-bridge-access-token';
const LEGACY_ACCESS_TOKEN_KEY = 'prompt-router-access-token';

function authHeaders(accessToken) {
  return accessToken ? { Authorization: `Bearer ${accessToken}` } : {};
}

async function fetchJson(url, options = {}) {
  const { accessToken = '', headers = {}, ...fetchOptions } = options;
  const response = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(accessToken),
      ...headers
    },
    ...fetchOptions
  });

  const text = await response.text();
  const payload = text ? JSON.parse(text) : {};

  if (!response.ok) {
    throw new Error(payload.error || `Request failed with status ${response.status}`);
  }

  return payload;
}

async function fetchText(url, accessToken) {
  const response = await fetch(url, {
    headers: authHeaders(accessToken)
  });

  if (!response.ok) {
    throw new Error(`Request failed with status ${response.status}`);
  }

  return response.text();
}

async function downloadWithAuth(url, filename, accessToken) {
  const response = await fetch(url, {
    headers: authHeaders(accessToken)
  });

  if (!response.ok) {
    throw new Error(`Request failed with status ${response.status}`);
  }

  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(objectUrl);
}

async function copyText(value) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }

  const helper = document.createElement('textarea');
  helper.value = value;
  document.body.appendChild(helper);
  helper.select();
  document.execCommand('copy');
  helper.remove();
}

function formatDate(value) {
  return new Date(value).toLocaleString([], {
    dateStyle: 'medium',
    timeStyle: 'short'
  });
}

function formatShortDate(value) {
  return new Date(value).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
}

function pluralize(count, single, plural = `${single}s`) {
  return `${count} ${count === 1 ? single : plural}`;
}

function shorten(value, length) {
  if (value.length <= length) {
    return value;
  }

  return `${value.slice(0, Math.max(0, length - 3))}...`;
}

function requestSummary(request) {
  return `${pluralize(request.fileCount, 'file')} · ${pluralize(request.replyCount, 'reply', 'replies')} · ${formatShortDate(
    request.updatedAt
  )}`;
}

function statusColor(status) {
  return status === 'answered' ? 'green' : 'orange';
}

function displayReplySource(source) {
  return source === 'user' ? REPLY_SOURCE : source || REPLY_SOURCE;
}

function EmptyPane({ title, detail }) {
  return (
    <div className="empty-pane">
      <Text size="2" weight="medium">
        {title}
      </Text>
      <Text color="gray" size="2">
        {detail}
      </Text>
    </div>
  );
}

function AuthControl({ accessToken, tokenDraft, onClear, onSave, onTokenDraftChange }) {
  return (
    <form className="auth-form" onSubmit={onSave}>
      <input
        aria-label="Access token"
        autoComplete="off"
        className="auth-input"
        onChange={(event) => onTokenDraftChange(event.target.value)}
        placeholder="Access token"
        type="password"
        value={tokenDraft}
      />
      <Button size="1" type="submit" variant="soft">
        Save
      </Button>
      {accessToken ? (
        <Button onClick={onClear} size="1" type="button" variant="ghost">
          Clear
        </Button>
      ) : null}
    </form>
  );
}

function RequestRail({ requests, selectedId, onSelect }) {
  return (
    <aside className="request-rail">
      <div className="rail-head">
        <Flex align="center" justify="between" gap="3">
          <Box>
            <Heading as="h2" size="3">
              Requests
            </Heading>
            <Text color="gray" size="1">
              Newest activity first
            </Text>
          </Box>
          <Badge color="gray" radius="full" variant="soft">
            {requests.length}
          </Badge>
        </Flex>
      </div>

      <ScrollArea className="rail-scroll" scrollbars="vertical" type="auto">
        <div className="request-list">
          {requests.length ? (
            requests.map((request) => (
              <button
                className={`request-row${request.id === selectedId ? ' is-active' : ''}`}
                key={request.id}
                onClick={() => onSelect(request.id)}
                type="button"
              >
                <Flex align="start" className="request-heading" gap="2" justify="between">
                  <span className="request-title">{request.title}</span>
                  <Badge className="request-status" color={statusColor(request.status)} radius="full" size="1" variant="soft">
                    {request.status}
                  </Badge>
                </Flex>
                <span className="request-id">{request.id}</span>
                <span className="request-meta">{requestSummary(request)}</span>
              </button>
            ))
          ) : (
            <EmptyPane detail="Waiting for agent traffic." title="No requests" />
          )}
        </div>
      </ScrollArea>
    </aside>
  );
}

function PromptPane({ request }) {
  return (
    <section className="content-pane">
      <div className="pane-head">
        <Flex align="center" gap="2" justify="between">
          <Heading as="h2" size="3">
            Prompt
          </Heading>
          {request ? (
            <Badge color="gray" radius="full" variant="surface">
              {request.prompt.length.toLocaleString()} chars
            </Badge>
          ) : null}
        </Flex>
      </div>

      <ScrollArea className="pane-scroll" scrollbars="vertical" type="auto">
        {request ? <pre className="prompt-body">{request.prompt}</pre> : <EmptyPane detail="Select a request to inspect it." title="No prompt selected" />}
      </ScrollArea>
    </section>
  );
}

function ReplyPane({ request }) {
  const replies = useMemo(() => {
    if (!request?.replies) {
      return [];
    }

    return [...request.replies].sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }, [request]);

  return (
    <section className="content-pane">
      <div className="pane-head">
        <Flex align="center" gap="2" justify="between">
          <Heading as="h2" size="3">
            Replies
          </Heading>
          {request ? (
            <Badge color="gray" radius="full" variant="surface">
              {pluralize(replies.length, 'reply', 'replies')}
            </Badge>
          ) : null}
        </Flex>
      </div>

      <ScrollArea className="pane-scroll" scrollbars="vertical" type="auto">
        {!request ? <EmptyPane detail="Select a request to see replies." title="No request selected" /> : null}
        {request && !replies.length ? <EmptyPane detail="No reply has been saved for this request." title="No replies" /> : null}
        {replies.length ? (
          <div className="reply-list">
            {replies.map((reply) => (
              <article className="reply-card" key={reply.id}>
                <Flex align="start" gap="2" justify="between">
                  <Box>
                    <Text size="2" weight="medium">
                      {displayReplySource(reply.source)}
                    </Text>
                    <Text as="p" color="gray" size="1">
                      {formatDate(reply.createdAt)}
                    </Text>
                  </Box>
                  <Badge color={reply.markerPresent ? 'green' : 'gray'} radius="full" size="1" variant="soft">
                    {reply.markerPresent ? 'routed' : 'manual'}
                  </Badge>
                </Flex>
                <pre className="reply-body">{reply.body}</pre>
              </article>
            ))}
          </div>
        ) : null}
      </ScrollArea>
    </section>
  );
}

function AttachmentList({ files, onCopyFile, onDownloadFile }) {
  if (!files.length) {
    return (
      <Text color="gray" size="2">
        No attachments
      </Text>
    );
  }

  return (
    <div className="attachment-list">
      {files.map((file) => (
        <div className="attachment-row" key={file.id}>
          <Flex align="start" gap="2">
            <FileTextIcon className="attachment-icon" />
            <Box className="attachment-copy">
              <Text as="p" size="2" weight="medium">
                {file.name}
              </Text>
              <Text as="p" color="gray" size="1">
                {file.sizeLabel} · {file.mediaType}
              </Text>
            </Box>
          </Flex>

          <Flex gap="1">
            {file.textLike ? (
              <Tooltip content="Copy attachment text">
                <IconButton aria-label={`Copy text from ${file.name}`} onClick={() => onCopyFile(file)} size="1" type="button" variant="soft">
                  <ClipboardCopyIcon />
                </IconButton>
              </Tooltip>
            ) : null}
            <Tooltip content="Download attachment">
              <IconButton aria-label={`Download ${file.name}`} onClick={() => onDownloadFile(file)} size="1" type="button" variant="soft">
                <DownloadIcon />
              </IconButton>
            </Tooltip>
          </Flex>
        </div>
      ))}
    </div>
  );
}

function ActionPanel({
  currentRequest,
  requests,
  replyBody,
  replyTargetId,
  routeMessage,
  sending,
  statusMessage,
  onCopyFile,
  onCopyHandoff,
  onCopyPrompt,
  onDownloadFile,
  onDownloadHandoff,
  onReplyBodyChange,
  onReplyTargetChange,
  onSubmitReply
}) {
  const hasRequest = Boolean(currentRequest);

  return (
    <aside className="action-panel">
      <section className="detail-panel">
        <Flex align="start" gap="3" justify="between">
          <Box>
            <Heading as="h2" size="3">
              Selected
            </Heading>
            <Text color="gray" size="1">
              {hasRequest ? currentRequest.id : 'No active request'}
            </Text>
          </Box>
          {currentRequest ? (
            <Badge color={statusColor(currentRequest.status)} radius="full" variant="soft">
              {currentRequest.status}
            </Badge>
          ) : null}
        </Flex>

        {currentRequest ? (
          <>
            <Box className="selected-title">
              <Text as="p" size="3" weight="medium">
                {currentRequest.title}
              </Text>
              <Text as="p" color="gray" size="1">
                Created {formatDate(currentRequest.createdAt)}
              </Text>
              <Text as="p" color="gray" size="1">
                Updated {formatDate(currentRequest.updatedAt)}
              </Text>
            </Box>

            <div className="marker-box">
              <Text as="p" color="gray" size="1">
                Reply marker
              </Text>
              <code>{currentRequest.routingMarker}</code>
            </div>

            <div className="action-grid">
              <Button onClick={onCopyHandoff} type="button" variant="solid">
                <ClipboardCopyIcon />
                Handoff
              </Button>
              <Button onClick={onCopyPrompt} type="button" variant="soft">
                <ClipboardCopyIcon />
                Prompt
              </Button>
              <Button onClick={onDownloadHandoff} type="button" variant="soft">
                <DownloadIcon />
                File
              </Button>
            </div>

            <Separator size="4" />

            <Flex align="center" justify="between">
              <Text size="2" weight="medium">
                Attachments
              </Text>
              <Badge color="gray" radius="full" variant="soft">
                {currentRequest.files.length}
              </Badge>
            </Flex>
            <ScrollArea className="attachment-scroll" scrollbars="vertical" type="auto">
              <AttachmentList files={currentRequest.files} onCopyFile={onCopyFile} onDownloadFile={onDownloadFile} />
            </ScrollArea>
          </>
        ) : (
          <EmptyPane detail="Incoming requests will appear in the rail." title="Nothing selected" />
        )}
      </section>

      <section className="reply-panel">
        <Flex align="center" justify="between">
          <Heading as="h2" size="3">
            Reply Inbox
          </Heading>
          <PaperPlaneIcon className="panel-icon" />
        </Flex>

        <form className="reply-form" onSubmit={onSubmitReply}>
          <label className="field">
            <Text size="2" weight="medium">
              Target
            </Text>
            <Select.Root disabled={!requests.length} onValueChange={onReplyTargetChange} value={replyTargetId || undefined}>
              <Select.Trigger placeholder="No requests" />
              <Select.Content position="popper">
                {requests.map((request) => (
                  <Select.Item key={request.id} value={request.id}>
                    {shorten(request.title, 32)}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select.Root>
          </label>

          <label className="field is-reply">
            <Text size="2" weight="medium">
              Response
            </Text>
            <TextArea
              className="reply-input"
              disabled={!requests.length}
              onChange={(event) => onReplyBodyChange(event.target.value)}
              placeholder="Paste the GPT response here"
              value={replyBody}
            />
          </label>

          <Text className="route-status" color={routeMessage.kind === 'ready' ? 'green' : routeMessage.kind === 'warn' ? 'orange' : 'gray'} size="1">
            {routeMessage.text}
          </Text>

          {statusMessage ? (
            <Text className="notice" color="gray" size="1">
              <CheckCircledIcon />
              {statusMessage}
            </Text>
          ) : null}

          <Button disabled={!requests.length || sending} type="submit">
            <PaperPlaneIcon />
            {sending ? 'Sending' : 'Send Reply'}
          </Button>
        </form>
      </section>
    </aside>
  );
}

export function App() {
  const [requests, setRequests] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [currentRequest, setCurrentRequest] = useState(null);
  const [replyBody, setReplyBody] = useState('');
  const [replyTargetId, setReplyTargetId] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [accessToken, setAccessToken] = useState(
    () => window.localStorage.getItem(ACCESS_TOKEN_KEY) || window.localStorage.getItem(LEGACY_ACCESS_TOKEN_KEY) || ''
  );
  const [tokenDraft, setTokenDraft] = useState(
    () => window.localStorage.getItem(ACCESS_TOKEN_KEY) || window.localStorage.getItem(LEGACY_ACCESS_TOKEN_KEY) || ''
  );
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const selectedIdRef = useRef('');
  const noticeTimeoutRef = useRef(0);
  const refreshSeqRef = useRef(0);

  const setNotice = useCallback((message) => {
    setStatusMessage(message);
    window.clearTimeout(noticeTimeoutRef.current);
    noticeTimeoutRef.current = window.setTimeout(() => setStatusMessage(''), 3000);
  }, []);

  const saveAccessToken = useCallback(
    (event) => {
      event.preventDefault();
      const nextToken = tokenDraft.trim();

      if (nextToken) {
        window.localStorage.setItem(ACCESS_TOKEN_KEY, nextToken);
        window.localStorage.removeItem(LEGACY_ACCESS_TOKEN_KEY);
      } else {
        window.localStorage.removeItem(ACCESS_TOKEN_KEY);
        window.localStorage.removeItem(LEGACY_ACCESS_TOKEN_KEY);
      }

      setAccessToken(nextToken);
      setNotice(nextToken ? 'Access token saved.' : 'Access token cleared.');
    },
    [setNotice, tokenDraft]
  );

  const clearAccessToken = useCallback(() => {
    window.localStorage.removeItem(ACCESS_TOKEN_KEY);
    window.localStorage.removeItem(LEGACY_ACCESS_TOKEN_KEY);
    setAccessToken('');
    setTokenDraft('');
    setNotice('Access token cleared.');
  }, [setNotice]);

  const refresh = useCallback(async (options = {}) => {
    const keepSelection = options.keepSelection ?? true;
    const sequence = ++refreshSeqRef.current;

    setLoading(true);
    try {
      const nextRequests = await fetchJson('/api/requests', { accessToken });
      const requestedId = keepSelection ? selectedIdRef.current : '';
      const nextSelectedId =
        requestedId && nextRequests.some((request) => request.id === requestedId) ? requestedId : nextRequests[0]?.id || '';

      const nextCurrentRequest = nextSelectedId ? await fetchJson(`/api/requests/${nextSelectedId}`, { accessToken }) : null;

      if (sequence !== refreshSeqRef.current) {
        return;
      }

      selectedIdRef.current = nextSelectedId;
      setRequests(nextRequests);
      setSelectedId(nextSelectedId);
      setReplyTargetId((previous) => {
        if (!nextRequests.length) {
          return '';
        }

        if (previous && nextRequests.some((request) => request.id === previous)) {
          return previous;
        }

        return nextSelectedId;
      });
      setCurrentRequest(nextCurrentRequest);
      setErrorMessage('');
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unexpected error.');
    } finally {
      if (sequence === refreshSeqRef.current) {
        setLoading(false);
      }
    }
  }, [accessToken]);

  useEffect(() => {
    refresh({ keepSelection: true });
    const intervalId = window.setInterval(() => refresh({ keepSelection: true }), 3000);

    return () => {
      window.clearInterval(intervalId);
      window.clearTimeout(noticeTimeoutRef.current);
    };
  }, [refresh, setNotice]);

  const selectRequest = useCallback(async (requestId) => {
    selectedIdRef.current = requestId;
    setSelectedId(requestId);
    setReplyTargetId(requestId);
    setLoading(true);

    try {
      const request = await fetchJson(`/api/requests/${requestId}`, { accessToken });
      setCurrentRequest(request);
      setErrorMessage('');
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unexpected error.');
    } finally {
      setLoading(false);
    }
  }, [accessToken]);

  const routeMessage = useMemo(() => {
    const match = replyBody.match(ROUTING_REGEX);

    if (!match) {
      return { kind: 'idle', text: 'No marker detected. The selected target will be used.' };
    }

    const routedId = match[1];
    const request = requests.find((entry) => entry.id === routedId);

    if (!request) {
      return { kind: 'warn', text: `Marker points to ${routedId}, which is not loaded.` };
    }

    return { kind: 'ready', text: `Marker routes to ${request.title} (${routedId}).` };
  }, [replyBody, requests]);

  const effectiveReplyTargetId = replyTargetId || selectedId || requests[0]?.id || '';

  useEffect(() => {
    const match = replyBody.match(ROUTING_REGEX);

    if (match && requests.some((request) => request.id === match[1])) {
      setReplyTargetId(match[1]);
    }
  }, [replyBody, requests]);

  const copyPrompt = useCallback(async () => {
    if (!currentRequest) {
      return;
    }

    await copyText(currentRequest.prompt);
    setNotice(`Copied prompt for ${currentRequest.title}.`);
  }, [currentRequest, setNotice]);

  const copyHandoff = useCallback(async () => {
    if (!currentRequest) {
      return;
    }

    try {
      const handoff = await fetchText(currentRequest.handoffUrl, accessToken);
      await copyText(handoff);
      setNotice(`Copied handoff for ${currentRequest.title}.`);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unexpected error.');
    }
  }, [accessToken, currentRequest, setNotice]);

  const downloadHandoff = useCallback(async () => {
    if (!currentRequest) {
      return;
    }

    try {
      await downloadWithAuth(currentRequest.handoffUrl, `${currentRequest.id}-handoff.txt`, accessToken);
      setNotice(`Downloaded handoff for ${currentRequest.title}.`);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unexpected error.');
    }
  }, [accessToken, currentRequest, setNotice]);

  const copyFile = useCallback(
    async (file) => {
      try {
        const text = await fetchText(file.textUrl, accessToken);
        await copyText(text);
        setNotice(`Copied ${file.name}.`);
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : 'Unexpected error.');
      }
    },
    [accessToken, setNotice]
  );

  const downloadFile = useCallback(
    async (file) => {
      try {
        await downloadWithAuth(file.downloadUrl, file.name, accessToken);
        setNotice(`Downloaded ${file.name}.`);
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : 'Unexpected error.');
      }
    },
    [accessToken, setNotice]
  );

  const submitReply = useCallback(
    async (event) => {
      event.preventDefault();

      if (!replyBody.trim()) {
        setNotice('Reply text is empty.');
        return;
      }

      const requestId = replyTargetId || selectedId || requests[0]?.id || '';

      if (!requestId) {
        setNotice('No request target selected.');
        return;
      }

      setSending(true);

      try {
        await fetchJson('/api/replies', {
          accessToken,
          body: JSON.stringify({
            body: replyBody,
            requestId,
            source: REPLY_SOURCE
          }),
          method: 'POST'
        });

        setReplyBody('');
        selectedIdRef.current = requestId;
        setSelectedId(requestId);
        setReplyTargetId(requestId);
        setNotice(`Reply saved for ${requestId}.`);
        await refresh({ keepSelection: true });
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : 'Unexpected error.');
      } finally {
        setSending(false);
      }
    },
    [accessToken, refresh, replyBody, replyTargetId, requests, selectedId, setNotice]
  );

  return (
    <Theme accentColor="teal" grayColor="sage" panelBackground="solid" radius="small">
      <div className="app-shell">
        <header className="app-header">
          <Flex align="center" gap="3" minWidth="0">
            <DotFilledIcon className="brand-dot" />
            <Box minWidth="0">
              <Heading as="h1" size="4" truncate>
                Pro Prompt Bridge
              </Heading>
              <Text color="gray" size="1">
                Local GPT Pro handoff console
              </Text>
            </Box>
          </Flex>

          <Flex align="center" className="header-actions" gap="3">
            <AuthControl
              accessToken={accessToken}
              onClear={clearAccessToken}
              onSave={saveAccessToken}
              onTokenDraftChange={setTokenDraft}
              tokenDraft={tokenDraft}
            />
            {errorMessage ? (
              <Badge color="red" radius="full" variant="soft">
                {errorMessage}
              </Badge>
            ) : (
              <Badge color={loading ? 'orange' : 'green'} radius="full" variant="soft">
                {loading ? 'Refreshing' : 'Live'}
              </Badge>
            )}
            <Tooltip content="Refresh requests">
              <IconButton aria-label="Refresh requests" onClick={() => refresh({ keepSelection: true })} type="button" variant="soft">
                <ReloadIcon />
              </IconButton>
            </Tooltip>
          </Flex>
        </header>

        <main className="app-grid">
          <RequestRail onSelect={selectRequest} requests={requests} selectedId={selectedId} />
          <div className="content-grid">
            <PromptPane request={currentRequest} />
            <ReplyPane request={currentRequest} />
          </div>
          <ActionPanel
            currentRequest={currentRequest}
            onCopyFile={copyFile}
            onCopyHandoff={copyHandoff}
            onCopyPrompt={copyPrompt}
            onDownloadFile={downloadFile}
            onDownloadHandoff={downloadHandoff}
            onReplyBodyChange={setReplyBody}
            onReplyTargetChange={setReplyTargetId}
            onSubmitReply={submitReply}
            replyBody={replyBody}
            replyTargetId={effectiveReplyTargetId}
            requests={requests}
            routeMessage={routeMessage}
            sending={sending}
            statusMessage={statusMessage}
          />
        </main>
      </div>
    </Theme>
  );
}
