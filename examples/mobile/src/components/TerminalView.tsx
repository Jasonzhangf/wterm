import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import '@wterm/react/css';
import type { TerminalCell, TerminalSnapshot } from '../lib/types';

interface TerminalViewProps {
  sessionId: string | null;
  initialOutputHistory?: string;
  initialBufferLines?: string[];
  snapshot?: TerminalSnapshot;
  active?: boolean;
  allowDomFocus?: boolean;
  domInputOffscreen?: boolean;
  resumeNonce?: number;
  onInput?: (data: string) => void;
  onBufferLinesChange?: (sessionId: string, lines: string[]) => void;
  onTitleChange?: (title: string) => void;
  onResize?: (cols: number, rows: number) => void;
  focusNonce?: number;
  fontSize?: number;
  rowHeight?: string;
}

const DEFAULT_ROWS = 24;
const NORMAL_CURSOR_KEYS = {
  ArrowUp: '\x1b[A',
  ArrowDown: '\x1b[B',
  ArrowRight: '\x1b[C',
  ArrowLeft: '\x1b[D',
} as const;
const APP_CURSOR_KEYS = {
  ArrowUp: '\x1bOA',
  ArrowDown: '\x1bOB',
  ArrowRight: '\x1bOC',
  ArrowLeft: '\x1bOD',
} as const;

function buildFallbackViewport(lines: string[]) {
  return lines.map((line) =>
    Array.from(line).map((char) => ({
      char: char.codePointAt(0) || 32,
      fg: 256,
      bg: 256,
      flags: 0,
      width: 1,
    } satisfies TerminalCell)),
  );
}

function cellStyle(cell: TerminalCell, rowHeight: string) {
  const style: Record<string, string> = {
    display: 'inline-block',
    height: rowHeight,
    lineHeight: rowHeight,
    verticalAlign: 'top',
    overflow: 'hidden',
    whiteSpace: 'pre',
    width: cell.width === 2 ? '2ch' : cell.width === 0 ? '0px' : '1ch',
  };

  if (cell.width === 0) {
    return style;
  }

  if (cell.fg !== 256) {
    style.color = `var(--term-color-${Math.min(cell.fg, 15)}, var(--term-fg))`;
  }
  if (cell.bg !== 256) {
    style.background = `var(--term-color-${Math.min(cell.bg, 15)}, transparent)`;
  }
  if (cell.flags & 0x01) {
    style.fontWeight = '700';
  }
  if (cell.flags & 0x02) {
    style.opacity = '0.6';
  }
  if (cell.flags & 0x04) {
    style.fontStyle = 'italic';
  }

  const decorations: string[] = [];
  if (cell.flags & 0x08) {
    decorations.push('underline');
  }
  if (cell.flags & 0x80) {
    decorations.push('line-through');
  }
  if (decorations.length > 0) {
    style.textDecoration = decorations.join(' ');
  }

  return style;
}

export function TerminalView({
  sessionId,
  initialOutputHistory = '',
  initialBufferLines,
  snapshot,
  active = false,
  allowDomFocus = true,
  domInputOffscreen = false,
  resumeNonce = 0,
  onInput,
  onTitleChange: _onTitleChange,
  onResize,
  focusNonce = 0,
  fontSize = 14,
  rowHeight = '17px',
}: TerminalViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const [resolvedRowHeight, setResolvedRowHeight] = useState(rowHeight);

  const fallbackLines = useMemo(() => {
    if (initialBufferLines?.length) {
      return initialBufferLines;
    }
    return initialOutputHistory ? initialOutputHistory.split('\n') : [];
  }, [initialBufferLines, initialOutputHistory]);

  const viewportRows = snapshot?.viewport?.length ? snapshot.viewport : buildFallbackViewport(fallbackLines.slice(-DEFAULT_ROWS));
  const scrollbackLines = snapshot?.scrollbackLines ?? fallbackLines.slice(0, Math.max(0, fallbackLines.length - viewportRows.length));
  const cursor = snapshot?.cursor;
  const cursorKeysApp = snapshot?.cursorKeysApp ?? false;

  const focusTerminal = useCallback(() => {
    const input = inputRef.current;
    if (!input) {
      return;
    }
    input.focus({ preventScroll: true });
    const end = input.value.length;
    input.setSelectionRange(end, end);
  }, []);

  const syncTerminalMetrics = useCallback(() => {
    const host = containerRef.current;
    if (!host) {
      return;
    }

    const probe = document.createElement('span');
    probe.textContent = 'W';
    probe.style.position = 'absolute';
    probe.style.visibility = 'hidden';
    probe.style.fontFamily = "'Roboto Mono', 'Noto Sans Mono', 'Menlo', 'Consolas', monospace";
    probe.style.fontSize = `${fontSize}px`;
    probe.style.lineHeight = '1.4';
    host.appendChild(probe);
    const rect = probe.getBoundingClientRect();
    probe.remove();

    if (!rect.width || !rect.height) {
      return;
    }

    const measuredRowHeight = Math.max(Math.ceil(rect.height), parseInt(rowHeight, 10) || 0);
    const nextRowHeight = `${measuredRowHeight}px`;
    setResolvedRowHeight((current) => (current === nextRowHeight ? current : nextRowHeight));

    const colsFromViewport = Math.max(1, Math.floor(host.clientWidth / rect.width));
    const rowsFromViewport = Math.max(1, Math.floor(host.clientHeight / measuredRowHeight));
    onResize?.(colsFromViewport, rowsFromViewport);
  }, [fontSize, onResize, rowHeight]);

  useEffect(() => {
    if (!allowDomFocus || !active) {
      return;
    }
    focusTerminal();
  }, [active, allowDomFocus, focusNonce, focusTerminal]);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) {
      return;
    }

    input.readOnly = !allowDomFocus;
    input.tabIndex = allowDomFocus ? 0 : -1;
    input.style.pointerEvents = allowDomFocus && !domInputOffscreen ? 'auto' : 'none';
    input.style.opacity = domInputOffscreen ? '0' : '0.01';
    input.style.width = domInputOffscreen ? '1px' : '140px';
    input.style.height = domInputOffscreen ? '1px' : '36px';
    input.style.left = domInputOffscreen ? '-9999px' : '50%';
    input.style.bottom = domInputOffscreen ? 'auto' : '12px';
    input.style.top = domInputOffscreen ? '0' : 'auto';
    input.style.transform = domInputOffscreen ? 'none' : 'translateX(-50%)';
  }, [allowDomFocus, domInputOffscreen]);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) {
      return;
    }

    let composing = false;
    let skipNextInput = false;

    const handleCompositionStart = () => {
      composing = true;
      skipNextInput = false;
      input.value = '';
    };

    const handleCompositionEnd = (event: CompositionEvent) => {
      composing = false;
      const value = event.data || input.value;
      if (value) {
        skipNextInput = true;
        onInput?.(value);
      }
      input.value = '';
      focusTerminal();
    };

    const handleInput = () => {
      if (composing) {
        return;
      }
      if (skipNextInput) {
        skipNextInput = false;
        input.value = '';
        return;
      }
      if (input.value) {
        onInput?.(input.value);
        input.value = '';
        focusTerminal();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey) {
        return;
      }

      if (event.ctrlKey && event.key.length === 1) {
        const code = event.key.toUpperCase().charCodeAt(0);
        if (code >= 64 && code <= 95) {
          event.preventDefault();
          onInput?.(String.fromCharCode(code - 64));
          return;
        }
      }

      const arrows = cursorKeysApp ? APP_CURSOR_KEYS : NORMAL_CURSOR_KEYS;
      if (event.key in arrows) {
        event.preventDefault();
        onInput?.(arrows[event.key as keyof typeof arrows]);
        return;
      }

      switch (event.key) {
        case 'Enter':
          event.preventDefault();
          onInput?.('\r');
          input.value = '';
          return;
        case 'Backspace':
          event.preventDefault();
          onInput?.('\x7f');
          input.value = '';
          return;
        case 'Tab':
          event.preventDefault();
          onInput?.('\t');
          input.value = '';
          return;
        case 'Escape':
          event.preventDefault();
          onInput?.('\x1b');
          input.value = '';
          return;
        default:
          return;
      }
    };

    input.addEventListener('compositionstart', handleCompositionStart);
    input.addEventListener('compositionend', handleCompositionEnd);
    input.addEventListener('input', handleInput);
    input.addEventListener('keydown', handleKeyDown);

    return () => {
      input.removeEventListener('compositionstart', handleCompositionStart);
      input.removeEventListener('compositionend', handleCompositionEnd);
      input.removeEventListener('input', handleInput);
      input.removeEventListener('keydown', handleKeyDown);
    };
  }, [cursorKeysApp, focusTerminal, onInput]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(syncTerminalMetrics);
    return () => window.cancelAnimationFrame(frame);
  }, [fontSize, resumeNonce, sessionId, syncTerminalMetrics, snapshot]);

  useEffect(() => {
    const host = containerRef.current;
    if (!host) {
      return;
    }

    const observer = new ResizeObserver(() => syncTerminalMetrics());
    observer.observe(host);
    return () => observer.disconnect();
  }, [sessionId, syncTerminalMetrics]);

  useEffect(() => {
    const handleViewportChange = () => {
      window.requestAnimationFrame(syncTerminalMetrics);
    };

    window.addEventListener('resize', handleViewportChange);
    window.visualViewport?.addEventListener('resize', handleViewportChange);
    window.visualViewport?.addEventListener('scroll', handleViewportChange);

    return () => {
      window.removeEventListener('resize', handleViewportChange);
      window.visualViewport?.removeEventListener('resize', handleViewportChange);
      window.visualViewport?.removeEventListener('scroll', handleViewportChange);
    };
  }, [syncTerminalMetrics]);

  return (
    <div
      ref={containerRef}
      className="wterm"
      style={{
        width: '100%',
        height: '100%',
        backgroundColor: '#000',
        overflowY: 'auto',
        overflowX: 'hidden',
        WebkitOverflowScrolling: 'touch',
        touchAction: 'pan-y pinch-zoom',
        padding: '0',
        borderRadius: '0',
        boxShadow: 'none',
        ['--term-font-family' as string]: "'Roboto Mono', 'Noto Sans Mono', 'Menlo', 'Consolas', monospace",
        ['--term-font-size' as string]: `${fontSize}px`,
        ['--term-line-height' as string]: '1.4',
        ['--term-row-height' as string]: resolvedRowHeight || rowHeight,
      }}
    >
      <div className="term-grid" data-cursor-source={snapshot ? 'remote' : 'hydrated'}>
        {scrollbackLines.map((line, index) => (
          <div key={`sb-${index}`} className="term-row term-scrollback-row" style={{ height: resolvedRowHeight || rowHeight, lineHeight: resolvedRowHeight || rowHeight }}>
            {line || ' '}
          </div>
        ))}
        {viewportRows.map((row, rowIndex) => (
          <div key={`vp-${rowIndex}`} className="term-row" style={{ height: resolvedRowHeight || rowHeight, lineHeight: resolvedRowHeight || rowHeight }}>
            {row.length > 0
              ? row.map((cell, cellIndex) => {
                  const isCursor = Boolean(snapshot && cursor?.visible && cursor.row === rowIndex && cursor.col === cellIndex);
                  const content = cell.width === 0 ? '' : cell.char >= 32 ? String.fromCodePoint(cell.char) : ' ';
                  return (
                    <span
                      key={`cell-${rowIndex}-${cellIndex}`}
                      className={isCursor ? 'term-cell term-cursor' : cell.width === 0 ? 'term-cell term-cell-continuation' : 'term-cell'}
                      style={cellStyle(cell, resolvedRowHeight || rowHeight)}
                    >
                      {content}
                    </span>
                  );
                })
              : ' '}
          </div>
        ))}
      </div>
      <textarea
        ref={inputRef}
        data-wterm-input="true"
        aria-hidden="true"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="send"
        style={{
          position: 'fixed',
          caretColor: 'transparent',
          color: 'transparent',
          background: 'transparent',
          border: '0',
          padding: '0',
          margin: '0',
          outline: 'none',
          resize: 'none',
          whiteSpace: 'pre',
          fontSize: '16px',
          zIndex: 0,
        }}
      />
    </div>
  );
}
