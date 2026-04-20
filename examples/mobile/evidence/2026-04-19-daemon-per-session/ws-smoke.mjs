import WebSocket from 'ws';

const url = process.argv[2];
const sessionName = process.argv[3];
const timeoutMs = Number(process.argv[4] || 4000);

function waitForSnapshot() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const startedAt = Date.now();
    const result = {
      sessionName,
      connected: false,
      snapshot: null,
      prependCount: 0,
      appendCount: 0,
      titles: [],
      errors: [],
    };

    const timer = setTimeout(() => {
      try { ws.close(); } catch {}
      reject(new Error(`timeout after ${timeoutMs}ms`));
    }, timeoutMs);

    ws.on('open', () => {
      ws.send(JSON.stringify({
        type: 'connect',
        payload: {
          name: sessionName,
          bridgeHost: '127.0.0.1',
          bridgePort: 3333,
          sessionName,
        },
      }));
    });

    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'connected') {
        result.connected = true;
      }
      if (msg.type === 'title') {
        result.titles.push(msg.payload);
      }
      if (msg.type === 'error') {
        result.errors.push(msg.payload);
      }
      if (msg.type === 'scrollback-update') {
        if (msg.payload?.mode === 'prepend') result.prependCount += msg.payload.lines?.length || 0;
        if (msg.payload?.mode === 'append') result.appendCount += msg.payload.lines?.length || 0;
      }
      if (msg.type === 'snapshot') {
        result.snapshot = {
          cols: msg.payload.cols,
          rows: msg.payload.rows,
          scrollbackLines: msg.payload.scrollbackLines?.length || 0,
          scrollbackStartIndex: msg.payload.scrollbackStartIndex,
          viewportLastLine: (msg.payload.viewport || []).at(-1)?.map((cell) => (cell.width === 0 ? '' : String.fromCodePoint(cell.char >= 32 ? cell.char : 32))).join('').replace(/\s+$/u, ''),
          viewportFirstLine: (msg.payload.viewport || [])[0]?.map((cell) => (cell.width === 0 ? '' : String.fromCodePoint(cell.char >= 32 ? cell.char : 32))).join('').replace(/\s+$/u, ''),
          tailFirst: msg.payload.scrollbackLines?.[0] || null,
          tailLast: msg.payload.scrollbackLines?.at(-1) || null,
          cursor: msg.payload.cursor,
        };
        clearTimeout(timer);
        setTimeout(() => {
          try { ws.close(); } catch {}
          resolve({ ...result, elapsedMs: Date.now() - startedAt });
        }, 300);
      }
    });

    ws.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });

    ws.on('close', () => {
      if (!result.snapshot) {
        clearTimeout(timer);
      }
    });
  });
}

waitForSnapshot().then((value) => {
  console.log(JSON.stringify(value, null, 2));
}).catch((error) => {
  console.error(error.stack || String(error));
  process.exit(1);
});
