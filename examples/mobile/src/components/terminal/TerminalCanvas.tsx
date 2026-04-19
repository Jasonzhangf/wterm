import { useEffect, useRef, useState } from 'react';
import { mobileTheme } from '../../lib/mobile-ui';
import type { Session } from '../../lib/types';
import { TerminalView } from '../TerminalView';

interface TerminalCanvasProps {
  sessions: Session[];
  activeSession: Session | null;
  onTitleChange?: (title: string) => void;
  onResize?: (cols: number, rows: number) => void;
  onInput?: (data: string) => void;
  onBufferLinesChange?: (sessionId: string, lines: string[]) => void;
  focusNonce?: number;
  allowDomFocus?: boolean;
  domInputOffscreen?: boolean;
  resumeNonce?: number;
  fontSize: number;
  heightPx?: number;
  onFontSizeChange: (value: number | ((current: number) => number)) => void;
  onSwipeSession?: (direction: 'prev' | 'next') => void;
}

const MIN_FONT_SIZE = 5;
const MAX_FONT_SIZE = 16;
const PINCH_STEP_DIVISOR = 28;
const SWIPE_THRESHOLD_PX = 48;

function clampFontSize(value: number) {
  return Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, Math.round(value)));
}

function getTouchDistance(touchA: { clientX: number; clientY: number }, touchB: { clientX: number; clientY: number }) {
  return Math.hypot(touchA.clientX - touchB.clientX, touchA.clientY - touchB.clientY);
}

function getRowHeight(fontSize: number) {
  return `${Math.max(fontSize + 4, Math.ceil(fontSize * 1.5))}px`;
}

export function TerminalCanvas({
  sessions,
  activeSession,
  onTitleChange,
  onResize,
  onInput,
  onBufferLinesChange,
  focusNonce,
  allowDomFocus = true,
  domInputOffscreen = false,
  resumeNonce = 0,
  fontSize,
  heightPx,
  onFontSizeChange,
  onSwipeSession,
}: TerminalCanvasProps) {
  const pinchStartDistance = useRef<number | null>(null);
  const pinchStartFontSize = useRef(fontSize);
  const swipeStartPoint = useRef<{ x: number; y: number } | null>(null);
  const indicatorTimeout = useRef<number | null>(null);
  const [showScaleIndicator, setShowScaleIndicator] = useState(false);
  const [scrollRequest, setScrollRequest] = useState<{ direction: 'up' | 'down'; nonce: number } | undefined>(undefined);

  useEffect(() => {
    pinchStartFontSize.current = fontSize;
  }, [fontSize]);

  useEffect(() => () => {
    if (indicatorTimeout.current) {
      window.clearTimeout(indicatorTimeout.current);
    }
  }, []);

  const showIndicator = () => {
    setShowScaleIndicator(true);
    if (indicatorTimeout.current) {
      window.clearTimeout(indicatorTimeout.current);
    }
    indicatorTimeout.current = window.setTimeout(() => setShowScaleIndicator(false), 900);
  };

  return (
    <div
      style={{
        flex: heightPx ? '0 0 auto' : 1,
        height: heightPx ? `${heightPx}px` : undefined,
        margin: '0 4px',
        borderRadius: '14px',
        backgroundColor: mobileTheme.colors.canvas,
        overflow: 'hidden',
        boxShadow: mobileTheme.shadow.strong,
        border: `1px solid ${mobileTheme.colors.cardBorder}`,
        position: 'relative',
      }}
      onTouchStart={(event) => {
        if (event.touches.length === 2) {
          pinchStartDistance.current = getTouchDistance(event.touches[0], event.touches[1]);
          pinchStartFontSize.current = fontSize;
          swipeStartPoint.current = null;
          return;
        }

        if (event.touches.length === 1) {
          swipeStartPoint.current = {
            x: event.touches[0].clientX,
            y: event.touches[0].clientY,
          };
        }
      }}
      onTouchMove={(event) => {
        if (event.touches.length !== 2 || pinchStartDistance.current === null) {
          return;
        }

        event.preventDefault();
        const distance = getTouchDistance(event.touches[0], event.touches[1]);
        const delta = (distance - pinchStartDistance.current) / PINCH_STEP_DIVISOR;
        const nextFontSize = clampFontSize(pinchStartFontSize.current + delta);
        onFontSizeChange((current) => (current === nextFontSize ? current : nextFontSize));
        showIndicator();
      }}
      onTouchEnd={(event) => {
        if (event.touches.length < 2) {
          pinchStartDistance.current = null;
          pinchStartFontSize.current = fontSize;
        }
        if (event.changedTouches.length === 1 && swipeStartPoint.current && sessions.length > 1) {
          const dx = event.changedTouches[0].clientX - swipeStartPoint.current.x;
          const dy = event.changedTouches[0].clientY - swipeStartPoint.current.y;
          if (Math.abs(dx) > SWIPE_THRESHOLD_PX && Math.abs(dx) > Math.abs(dy) * 1.4) {
            onSwipeSession?.(dx < 0 ? 'next' : 'prev');
          }
        }
        swipeStartPoint.current = null;
      }}
    >
      {showScaleIndicator && (
        <div
          style={{
            position: 'absolute',
            top: '10px',
            right: '10px',
            zIndex: 2,
            padding: '6px 10px',
            borderRadius: '999px',
            backgroundColor: 'rgba(0,0,0,0.66)',
            color: '#fff',
            fontSize: '12px',
            fontWeight: 700,
          }}
        >
          {fontSize}px
        </div>
      )}
      {activeSession ? (
        <div
          style={{
            position: 'relative',
            width: '100%',
            height: '100%',
          }}
        >
          {sessions.map((session) => {
            const isActive = session.id === activeSession.id;
            return (
              <div
                key={session.id}
                data-session-id={session.id}
                data-active-terminal={isActive ? 'true' : 'false'}
                style={{
                  position: 'absolute',
                  inset: 0,
                  visibility: isActive ? 'visible' : 'hidden',
                  pointerEvents: isActive ? 'auto' : 'none',
                }}
              >
                <TerminalView
                  sessionId={session.id}
                  initialOutputHistory={session.outputHistory}
                  initialBufferLines={session.bufferLines}
                  bufferUpdateKind={session.bufferUpdateKind}
                  bufferRevision={session.bufferRevision}
                  scrollRequest={isActive ? scrollRequest : undefined}
                  snapshot={session.remoteSnapshot}
                  active={isActive}
                  allowDomFocus={allowDomFocus}
                  domInputOffscreen={domInputOffscreen}
                  onTitleChange={isActive ? onTitleChange : undefined}
                  onResize={isActive ? onResize : undefined}
                  onInput={isActive ? onInput : undefined}
                  onBufferLinesChange={onBufferLinesChange}
                  focusNonce={isActive ? focusNonce : 0}
                  fontSize={fontSize}
                  resumeNonce={resumeNonce}
                  rowHeight={getRowHeight(fontSize)}
                />
              </div>
            );
          })}
        </div>
      ) : (
        <div
          style={{
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            color: mobileTheme.colors.textSecondary,
            gap: '10px',
          }}
        >
          <div style={{ fontSize: '18px', fontWeight: 700 }}>No terminal attached</div>
          <div style={{ fontSize: '14px' }}>Go back to Connections and open a host card.</div>
        </div>
      )}
      {activeSession ? (
        <div
          style={{
            position: 'absolute',
            right: '12px',
            bottom: '16px',
            zIndex: 4,
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
          }}
        >
          {[
            { direction: 'up' as const, label: '↑' },
            { direction: 'down' as const, label: '↓' },
          ].map((item) => (
            <button
              key={item.direction}
              type="button"
              onClick={() =>
                setScrollRequest({
                  direction: item.direction,
                  nonce: Date.now(),
                })
              }
              style={{
                width: '42px',
                height: '42px',
                borderRadius: '999px',
                border: '1px solid rgba(255,255,255,0.14)',
                background: 'rgba(18, 24, 38, 0.88)',
                color: '#fff',
                fontSize: '22px',
                fontWeight: 700,
                boxShadow: '0 8px 24px rgba(0,0,0,0.28)',
                backdropFilter: 'blur(8px)',
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
