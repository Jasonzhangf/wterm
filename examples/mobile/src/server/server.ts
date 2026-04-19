/**
 * wterm-mobile WebSocket 服务端
 *
 * 目标：tmux/daemon 作为 authoritative terminal truth，移动端只接收低带宽镜像。
 * 连接时先发“最后一屏 + 少量尾部历史”，随后后台渐进补更早历史；运行时仅发 viewport 增量和 scrollback 增量。
 */

import { WebSocketServer, WebSocket, RawData } from 'ws';
import * as pty from 'node-pty';
import { v4 as uuidv4 } from 'uuid';
import { WasmBridge } from '@wterm/core';
import { spawnSync } from 'child_process';
import { join } from 'path';
import { homedir } from 'os';
import type {
  TerminalCell,
  TerminalScrollbackUpdate,
  TerminalSnapshot,
  TerminalViewportRowPatch,
  TerminalViewportUpdate,
} from '../lib/types';
import {
  buildDaemonSessionName,
  DEFAULT_BRIDGE_PORT,
  DEFAULT_DAEMON_HOST,
  DEFAULT_DAEMON_SESSION_NAME,
  DEFAULT_TERMINAL_CACHE_LINES,
} from '../lib/mobile-config';

interface TmuxConnectPayload {
  name: string;
  bridgeHost: string;
  bridgePort: number;
  sessionName: string;
  autoCommand?: string;
}

interface Session {
  id: string;
  ws: WebSocket;
  ptyProcess: pty.IPty | null;
  bridge: WasmBridge | null;
  state: 'idle' | 'connecting' | 'connected' | 'error' | 'closed';
  title: string;
  sessionName: string;
  cols: number;
  rows: number;
  lastScrollbackCount: number;
  missingPrefixCount: number;
  capturedScrollbackLines: string[];
  lastOutputAt: number;
  flushTimer: ReturnType<typeof setTimeout> | null;
  backfillTimer: ReturnType<typeof setTimeout> | null;
}

type ClientMessage =
  | { type: 'connect'; payload: TmuxConnectPayload }
  | { type: 'list-sessions' }
  | { type: 'tmux-create-session'; payload: { sessionName: string } }
  | { type: 'tmux-rename-session'; payload: { sessionName: string; nextSessionName: string } }
  | { type: 'tmux-kill-session'; payload: { sessionName: string } }
  | { type: 'input'; payload: string }
  | { type: 'resize'; payload: { cols: number; rows: number } }
  | { type: 'ping' }
  | { type: 'close' };

type ServerMessage =
  | { type: 'connected'; payload: { sessionId: string } }
  | { type: 'sessions'; payload: { sessions: string[] } }
  | { type: 'snapshot'; payload: TerminalSnapshot }
  | { type: 'viewport-update'; payload: TerminalViewportUpdate }
  | { type: 'scrollback-update'; payload: TerminalScrollbackUpdate }
  | { type: 'error'; payload: { message: string; code?: string } }
  | { type: 'title'; payload: string }
  | { type: 'closed'; payload: { reason: string } }
  | { type: 'pong' };

const PORT = parseInt(process.env.PORT || String(DEFAULT_BRIDGE_PORT), 10);
const HOST = process.env.HOST || DEFAULT_DAEMON_HOST;
const TMUX_BINARY = process.env.WTERM_MOBILE_TMUX_BINARY || 'tmux';
const DEFAULT_SESSION_NAME = process.env.WTERM_MOBILE_DEFAULT_SESSION || 'wterm-mobile';
const DAEMON_SESSION_NAME = process.env.WTERM_MOBILE_DAEMON_SESSION || buildDaemonSessionName(PORT);
const HIDDEN_TMUX_SESSIONS = new Set([DAEMON_SESSION_NAME, DEFAULT_DAEMON_SESSION_NAME]);
const AUTO_COMMAND_DELAY_MS = 180;
const REQUIRED_AUTH_TOKEN = process.env.WTERM_MOBILE_AUTH_TOKEN?.trim() || '';
const INITIAL_SCROLLBACK_TAIL_LINES = 192;
const SCROLLBACK_BACKFILL_CHUNK_LINES = 64;
const FLUSH_INTERVAL_MS = 96;
const BACKFILL_INTERVAL_MS = 260;
const IDLE_BEFORE_BACKFILL_MS = 250;
const MAX_CAPTURED_SCROLLBACK_LINES = DEFAULT_TERMINAL_CACHE_LINES;

const sessions = new Map<string, Session>();

function cleanEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) {
      env[key] = value;
    }
  }
  delete env.TMUX;
  delete env.TMUX_PANE;
  env.TERM = 'xterm-256color';
  return env;
}

function sanitizeSessionName(input?: string) {
  const candidate = (input || DEFAULT_SESSION_NAME).trim();
  const normalized = candidate.replace(/[^a-zA-Z0-9:_-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return normalized || DEFAULT_SESSION_NAME;
}

function sendMessage(session: Session, message: ServerMessage) {
  if (session.ws.readyState === WebSocket.OPEN) {
    session.ws.send(JSON.stringify(message));
  }
}

function runTmux(args: string[]) {
  const result = spawnSync(TMUX_BINARY, args, {
    encoding: 'utf-8',
    env: cleanEnv(),
  });

  if (result.status !== 0) {
    const stderr = result.stderr?.trim() || '';
    if (stderr.includes('no server running on') && args[0] === 'list-sessions') {
      return { ok: true as const, stdout: '' };
    }
    throw new Error(stderr || `tmux exited with status ${result.status}`);
  }

  return { ok: true as const, stdout: result.stdout || '' };
}

function listTmuxSessions() {
  const result = runTmux(['list-sessions', '-F', '#S']);

  return result.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => Boolean(line) && !HIDDEN_TMUX_SESSIONS.has(line));
}

function createDetachedTmuxSession(input?: string) {
  const sessionName = sanitizeSessionName(input);
  runTmux(['new-session', '-d', '-s', sessionName]);
  return sessionName;
}

function renameTmuxSession(currentName?: string, nextName?: string) {
  const sessionName = sanitizeSessionName(currentName);
  const nextSessionName = sanitizeSessionName(nextName);
  runTmux(['rename-session', '-t', sessionName, nextSessionName]);
  return nextSessionName;
}

function killTmuxSession(input?: string) {
  const sessionName = sanitizeSessionName(input);
  runTmux(['kill-session', '-t', sessionName]);
  return sessionName;
}

function clearSessionTimers(session: Session) {
  if (session.flushTimer) {
    clearTimeout(session.flushTimer);
    session.flushTimer = null;
  }
  if (session.backfillTimer) {
    clearTimeout(session.backfillTimer);
    session.backfillTimer = null;
  }
}

function createSession(ws: WebSocket): Session {
  const session: Session = {
    id: uuidv4(),
    ws,
    ptyProcess: null,
    bridge: null,
    state: 'idle',
    title: 'Terminal',
    sessionName: DEFAULT_SESSION_NAME,
    cols: 80,
    rows: 24,
    lastScrollbackCount: -1,
    missingPrefixCount: 0,
    capturedScrollbackLines: [],
    lastOutputAt: 0,
    flushTimer: null,
    backfillTimer: null,
  };
  sessions.set(session.id, session);
  return session;
}

function teardownSession(session: Session, reason: string, notifyClient = true) {
  if (session.state === 'closed') {
    return;
  }

  session.state = 'closed';
  clearSessionTimers(session);

  if (session.ptyProcess) {
    try {
      session.ptyProcess.kill();
    } catch (error) {
      console.warn(`[${new Date().toISOString()}] Failed to kill pty for ${session.id}:`, error);
    }
    session.ptyProcess = null;
  }

  session.bridge = null;
  session.lastScrollbackCount = -1;
  session.missingPrefixCount = 0;
  session.capturedScrollbackLines = [];

  if (notifyClient) {
    sendMessage(session, { type: 'closed', payload: { reason } });
  }

  sessions.delete(session.id);
}

function serializeCell(cell: ReturnType<WasmBridge['getCell']>): TerminalCell {
  return {
    char: cell.char,
    fg: cell.fg,
    bg: cell.bg,
    flags: cell.flags,
    width: cell.width,
  };
}

function cellsToLine(cells: TerminalCell[]) {
  let line = '';
  for (const cell of cells) {
    if (cell.width === 0) {
      continue;
    }
    line += cell.char >= 32 ? String.fromCodePoint(cell.char) : ' ';
  }
  return line.replace(/\s+$/u, '');
}

function buildViewport(bridge: WasmBridge) {
  const rows = bridge.getRows();
  const cols = bridge.getCols();
  const viewport: TerminalCell[][] = [];

  for (let row = 0; row < rows; row += 1) {
    const cells: TerminalCell[] = [];
    for (let col = 0; col < cols; col += 1) {
      cells.push(serializeCell(bridge.getCell(row, col)));
    }
    viewport.push(cells);
  }

  return viewport;
}

function readScrollbackLineByOldestIndex(bridge: WasmBridge, totalCount: number, oldestIndex: number) {
  const offset = totalCount - 1 - oldestIndex;
  const lineLen = bridge.getScrollbackLineLen(offset);
  const cells: TerminalCell[] = [];
  for (let col = 0; col < lineLen; col += 1) {
    cells.push(serializeCell(bridge.getScrollbackCell(offset, col)));
  }
  return cellsToLine(cells);
}

function readScrollbackRangeByOldestIndex(bridge: WasmBridge, startInclusive: number, endExclusive: number) {
  const totalCount = bridge.getScrollbackCount();
  if (totalCount <= 0 || endExclusive <= startInclusive) {
    return [];
  }

  const start = Math.max(0, Math.min(startInclusive, totalCount));
  const end = Math.max(start, Math.min(endExclusive, totalCount));
  const lines: string[] = [];
  for (let oldestIndex = start; oldestIndex < end; oldestIndex += 1) {
    lines.push(readScrollbackLineByOldestIndex(bridge, totalCount, oldestIndex));
  }
  return lines;
}

function captureTmuxLines(sessionName: string, limit: number) {
  const captureLimit = Math.max(0, Math.floor(limit));
  if (captureLimit <= 0) {
    return [];
  }

  const result = runTmux(['capture-pane', '-p', '-t', sessionName, '-S', `-${captureLimit}`]);
  return result.stdout
    .replace(/\r/g, '')
    .split('\n')
    .filter((line, index, source) => !(index === source.length - 1 && line === ''));
}

function sendInitialSnapshot(session: Session) {
  const bridge = session.bridge;
  if (!bridge) {
    return;
  }

  const capturedLines = captureTmuxLines(session.sessionName, MAX_CAPTURED_SCROLLBACK_LINES + bridge.getRows());
  const totalScrollback = Math.max(0, capturedLines.length - bridge.getRows());
  const capturedScrollbackLines = totalScrollback > 0 ? capturedLines.slice(0, totalScrollback) : [];
  const tailCount = Math.min(totalScrollback, INITIAL_SCROLLBACK_TAIL_LINES);
  const tailStart = totalScrollback - tailCount;
  const snapshot: TerminalSnapshot = {
    cols: bridge.getCols(),
    rows: bridge.getRows(),
    viewport: buildViewport(bridge),
    cursor: bridge.getCursor(),
    cursorKeysApp: bridge.cursorKeysApp(),
    scrollbackLines: capturedScrollbackLines.slice(tailStart, totalScrollback),
  };

  session.lastScrollbackCount = bridge.getScrollbackCount();
  session.capturedScrollbackLines = capturedScrollbackLines;
  session.missingPrefixCount = tailStart;
  bridge.clearDirty();
  sendMessage(session, { type: 'snapshot', payload: snapshot });
}

function buildViewportUpdate(bridge: WasmBridge): TerminalViewportUpdate {
  const rowsPatch: TerminalViewportRowPatch[] = [];
  const rows = bridge.getRows();
  const cols = bridge.getCols();

  for (let row = 0; row < rows; row += 1) {
    if (!bridge.isDirtyRow(row)) {
      continue;
    }
    const cells: TerminalCell[] = [];
    for (let col = 0; col < cols; col += 1) {
      cells.push(serializeCell(bridge.getCell(row, col)));
    }
    rowsPatch.push({ row, cells });
  }

  return {
    cols,
    rows,
    rowsPatch,
    cursor: bridge.getCursor(),
    cursorKeysApp: bridge.cursorKeysApp(),
  };
}

function scheduleBackfill(session: Session) {
  if (session.backfillTimer || session.state !== 'connected' || session.missingPrefixCount <= 0 || !session.bridge) {
    return;
  }

  session.backfillTimer = setTimeout(() => {
    session.backfillTimer = null;
    const bridge = session.bridge;
    if (!bridge || session.state !== 'connected' || session.missingPrefixCount <= 0) {
      return;
    }

    if (Date.now() - session.lastOutputAt < IDLE_BEFORE_BACKFILL_MS) {
      scheduleBackfill(session);
      return;
    }

    const chunkSize = Math.min(SCROLLBACK_BACKFILL_CHUNK_LINES, session.missingPrefixCount);
    const start = session.missingPrefixCount - chunkSize;
    const lines = session.capturedScrollbackLines.slice(start, session.missingPrefixCount);
    session.missingPrefixCount = start;

    if (lines.length > 0) {
      sendMessage(session, {
        type: 'scrollback-update',
        payload: {
          mode: 'prepend',
          lines,
          remaining: session.missingPrefixCount,
        },
      });
    }

    if (session.missingPrefixCount > 0) {
      scheduleBackfill(session);
    }
  }, BACKFILL_INTERVAL_MS);
}

function flushSessionUpdates(session: Session) {
  session.flushTimer = null;

  const bridge = session.bridge;
  if (!bridge || session.state !== 'connected') {
    return;
  }

  const currentScrollbackCount = bridge.getScrollbackCount();
  if (session.lastScrollbackCount < 0 || currentScrollbackCount < session.lastScrollbackCount) {
    sendInitialSnapshot(session);
    scheduleBackfill(session);
    return;
  }

  const newScrollbackLines = currentScrollbackCount - session.lastScrollbackCount;
  if (newScrollbackLines > 0) {
    const appended = readScrollbackRangeByOldestIndex(
      bridge,
      currentScrollbackCount - newScrollbackLines,
      currentScrollbackCount,
    );
    if (appended.length > 0) {
      sendMessage(session, {
        type: 'scrollback-update',
        payload: {
          mode: 'append',
          lines: appended,
          remaining: session.missingPrefixCount,
        },
      });
    }
  }

  const viewportUpdate = buildViewportUpdate(bridge);
  if (viewportUpdate.rowsPatch.length > 0 || viewportUpdate.cursor.visible) {
    sendMessage(session, { type: 'viewport-update', payload: viewportUpdate });
  }

  session.lastScrollbackCount = currentScrollbackCount;
  bridge.clearDirty();
  scheduleBackfill(session);
}

function scheduleFlush(session: Session) {
  if (session.flushTimer || session.state !== 'connected') {
    return;
  }

  session.flushTimer = setTimeout(() => flushSessionUpdates(session), FLUSH_INTERVAL_MS);
}

async function attachTmux(session: Session, payload: TmuxConnectPayload) {
  session.state = 'connecting';
  session.sessionName = sanitizeSessionName(payload.sessionName || payload.name);
  session.title = session.sessionName;
  session.cols = 80;
  session.rows = 24;
  session.lastScrollbackCount = -1;
  session.missingPrefixCount = 0;
  session.capturedScrollbackLines = [];
  clearSessionTimers(session);

  sendMessage(session, { type: 'title', payload: session.sessionName });

  try {
    session.bridge = await WasmBridge.load();
    session.bridge.init(session.cols, session.rows);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    session.state = 'error';
    sendMessage(session, { type: 'error', payload: { message: `Failed to initialize terminal mirror: ${message}`, code: 'mirror_init_failed' } });
    teardownSession(session, 'mirror init failed', false);
    return;
  }

  let ptyProcess: pty.IPty;
  try {
    ptyProcess = pty.spawn(TMUX_BINARY, ['new-session', '-A', '-s', session.sessionName], {
      name: 'xterm-256color',
      cols: session.cols,
      rows: session.rows,
      cwd: process.env.HOME || '/',
      env: cleanEnv(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    session.state = 'error';
    sendMessage(session, { type: 'error', payload: { message: `Failed to spawn tmux: ${message}`, code: 'spawn_failed' } });
    teardownSession(session, 'spawn failed', false);
    return;
  }

  session.ptyProcess = ptyProcess;
  session.state = 'connected';
  sendMessage(session, { type: 'connected', payload: { sessionId: session.id } });
  sendInitialSnapshot(session);
  scheduleBackfill(session);

  ptyProcess.onData((data: string) => {
    session.bridge?.writeString(data);
    session.lastOutputAt = Date.now();
    scheduleFlush(session);
  });

  ptyProcess.onExit(({ exitCode, signal }) => {
    const reason = `pty exited (code=${exitCode}, signal=${signal ?? 'none'})`;
    teardownSession(session, reason);
  });

  if (payload.autoCommand?.trim()) {
    const command = payload.autoCommand.endsWith('\r') ? payload.autoCommand : `${payload.autoCommand}\r`;
    setTimeout(() => {
      if (session.state === 'connected' && session.ptyProcess) {
        session.ptyProcess.write(command);
      }
    }, AUTO_COMMAND_DELAY_MS);
  }
}

function handleMessage(session: Session, rawData: RawData) {
  const text = typeof rawData === 'string' ? rawData : rawData.toString('utf-8');

  let message: ClientMessage;
  try {
    message = JSON.parse(text) as ClientMessage;
  } catch {
    if (session.state === 'connected' && session.ptyProcess) {
      session.ptyProcess.write(text);
    }
    return;
  }

  switch (message.type) {
    case 'list-sessions':
      try {
        sendMessage(session, { type: 'sessions', payload: { sessions: listTmuxSessions() } });
      } catch (error) {
        const err = error instanceof Error ? error.message : String(error);
        sendMessage(session, { type: 'error', payload: { message: `Failed to list tmux sessions: ${err}`, code: 'list_sessions_failed' } });
      }
      break;
    case 'connect':
      void attachTmux(session, message.payload);
      break;
    case 'tmux-create-session':
      try {
        createDetachedTmuxSession(message.payload.sessionName);
        sendMessage(session, { type: 'sessions', payload: { sessions: listTmuxSessions() } });
      } catch (error) {
        const err = error instanceof Error ? error.message : String(error);
        sendMessage(session, { type: 'error', payload: { message: `Failed to create tmux session: ${err}`, code: 'tmux_create_failed' } });
      }
      break;
    case 'tmux-rename-session':
      try {
        renameTmuxSession(message.payload.sessionName, message.payload.nextSessionName);
        sendMessage(session, { type: 'sessions', payload: { sessions: listTmuxSessions() } });
      } catch (error) {
        const err = error instanceof Error ? error.message : String(error);
        sendMessage(session, { type: 'error', payload: { message: `Failed to rename tmux session: ${err}`, code: 'tmux_rename_failed' } });
      }
      break;
    case 'tmux-kill-session':
      try {
        killTmuxSession(message.payload.sessionName);
        sendMessage(session, { type: 'sessions', payload: { sessions: listTmuxSessions() } });
      } catch (error) {
        const err = error instanceof Error ? error.message : String(error);
        sendMessage(session, { type: 'error', payload: { message: `Failed to kill tmux session: ${err}`, code: 'tmux_kill_failed' } });
      }
      break;
    case 'input':
      if (session.state === 'connected' && session.ptyProcess) {
        session.ptyProcess.write(message.payload);
      }
      break;
    case 'resize':
      if (session.state === 'connected' && session.ptyProcess) {
        session.cols = message.payload.cols;
        session.rows = message.payload.rows;
        session.ptyProcess.resize(message.payload.cols, message.payload.rows);
        session.bridge?.resize(message.payload.cols, message.payload.rows);
        session.lastScrollbackCount = -1;
        session.missingPrefixCount = 0;
        session.capturedScrollbackLines = [];
        clearSessionTimers(session);
        sendInitialSnapshot(session);
        scheduleBackfill(session);
      }
      break;
    case 'ping':
      sendMessage(session, { type: 'pong' });
      break;
    case 'close':
      teardownSession(session, 'client requested close');
      break;
  }
}

const wss = new WebSocketServer({
  port: PORT,
  host: HOST,
  perMessageDeflate: {
    threshold: 256,
    clientNoContextTakeover: true,
    serverNoContextTakeover: true,
  },
});

function extractAuthToken(rawUrl?: string) {
  try {
    const url = new URL(rawUrl || '/', 'ws://localhost');
    return url.searchParams.get('token')?.trim() || '';
  } catch {
    return '';
  }
}

wss.on('connection', (ws: WebSocket, request) => {
  const providedToken = extractAuthToken(request.url);
  if (REQUIRED_AUTH_TOKEN && providedToken !== REQUIRED_AUTH_TOKEN) {
    ws.send(JSON.stringify({ type: 'error', payload: { message: 'Unauthorized bridge token', code: 'unauthorized' } }));
    ws.close(4001, 'unauthorized');
    console.warn(`[${new Date().toISOString()}] unauthorized websocket from ${request.socket.remoteAddress || 'unknown'}`);
    return;
  }

  const session = createSession(ws);
  console.log(`[${new Date().toISOString()}] session ${session.id} created`);

  ws.on('message', (rawData) => {
    handleMessage(session, rawData);
  });

  ws.on('close', () => {
    console.log(`[${new Date().toISOString()}] session ${session.id} websocket closed`);
    teardownSession(session, 'websocket closed', false);
  });

  ws.on('error', (error) => {
    console.error(`[${new Date().toISOString()}] session ${session.id} websocket error: ${error.message}`);
    teardownSession(session, `websocket error: ${error.message}`, false);
  });
});

wss.on('listening', () => {
  console.log(`[${new Date().toISOString()}] wterm-mobile tmux bridge listening on ws://${HOST}:${PORT}`);
  console.log(`  - tmux binary: ${TMUX_BINARY}`);
  console.log(`  - default session: ${DEFAULT_SESSION_NAME}`);
  console.log(`  - active logs: ${join(homedir(), '.wterm-mobile', 'logs')}`);
  console.log(`  - auth: ${REQUIRED_AUTH_TOKEN ? 'enabled' : 'disabled'}`);
});
