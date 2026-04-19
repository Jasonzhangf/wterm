import { useMemo, useState } from 'react';
import {
  buildDaemonStartCommand,
  formatBridgeTarget,
  getDefaultBridgeServer,
  removeBridgeServer,
  setDefaultBridgeServer,
  sortBridgeServers,
  type BridgeSettings,
} from '../lib/bridge-settings';
import { DEFAULT_BRIDGE_PORT } from '../lib/mobile-config';
import { mobileTheme } from '../lib/mobile-ui';
import { formatTargetBadge } from '../lib/network-target';

interface SettingsPageProps {
  settings: BridgeSettings;
  onSave: (settings: BridgeSettings) => void;
  onBack: () => void;
}

function inputStyle() {
  return {
    width: '100%',
    minHeight: '56px',
    borderRadius: '20px',
    border: `1px solid ${mobileTheme.colors.lightBorder}`,
    backgroundColor: '#ffffff',
    color: mobileTheme.colors.lightText,
    fontSize: '18px',
    padding: '0 18px',
  } as const;
}

function sectionStyle() {
  return {
    borderRadius: '28px',
    padding: '24px',
    backgroundColor: '#ffffff',
    boxShadow: mobileTheme.shadow.soft,
    display: 'flex',
    flexDirection: 'column',
    gap: '14px',
  } as const;
}

export function SettingsPage({ settings, onSave, onBack }: SettingsPageProps) {
  const [draft, setDraft] = useState({ ...settings, servers: sortBridgeServers(settings.servers) });
  const daemonCommand = useMemo(() => buildDaemonStartCommand(draft), [draft]);
  const targetSummary = useMemo(() => formatBridgeTarget(draft), [draft]);
  const defaultServer = useMemo(() => getDefaultBridgeServer(draft), [draft]);

  return (
    <div
      data-testid="settings-scroll"
      style={{
        minHeight: '100dvh',
        maxHeight: '100dvh',
        overflowY: 'auto',
        WebkitOverflowScrolling: 'touch',
        backgroundColor: mobileTheme.colors.lightBg,
        color: mobileTheme.colors.lightText,
      }}
    >
      <div
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 10,
          padding: `${mobileTheme.safeArea.top} 18px 18px`,
          backgroundColor: 'rgba(237, 242, 246, 0.94)',
          backdropFilter: 'blur(14px)',
          display: 'flex',
          alignItems: 'center',
          gap: '12px',
          borderBottom: `1px solid ${mobileTheme.colors.lightBorder}`,
        }}
      >
        <button
          onClick={onBack}
          style={{
            width: '56px',
            height: '56px',
            borderRadius: '20px',
            border: 'none',
            backgroundColor: '#ffffff',
            color: mobileTheme.colors.lightText,
            fontSize: '26px',
            boxShadow: mobileTheme.shadow.soft,
            cursor: 'pointer',
          }}
        >
          ‹
        </button>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: '20px', fontWeight: 800 }}>Settings</div>
          <div style={{ marginTop: '4px', fontSize: '13px', color: mobileTheme.colors.lightMuted }}>
            Tailscale IP priority + daemon auth token.
          </div>
        </div>
        <button
          onClick={() => onSave(draft)}
          style={{
            minWidth: '92px',
            height: '56px',
            borderRadius: '20px',
            border: 'none',
            backgroundColor: mobileTheme.colors.shell,
            color: '#ffffff',
            fontWeight: 800,
            boxShadow: mobileTheme.shadow.soft,
            cursor: 'pointer',
          }}
        >
          Save
        </button>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', padding: '18px 18px 32px' }}>
        <div style={sectionStyle()}>
          <div style={{ fontSize: '24px', fontWeight: 800 }}>Client Target</div>
          <div style={{ color: mobileTheme.colors.lightMuted, lineHeight: 1.6 }}>
            New connections will default to this bridge target. Current target: {targetSummary}
          </div>

          <div>
            <div style={{ marginBottom: '8px', fontSize: '14px', fontWeight: 700 }}>Target Tailscale IP / Host</div>
            <input
              value={draft.targetHost}
              onChange={(event) => setDraft((current) => ({ ...current, targetHost: event.target.value }))}
              placeholder="例如：100.127.23.27"
              style={inputStyle()}
            />
          </div>

          <div>
            <div style={{ marginBottom: '8px', fontSize: '14px', fontWeight: 700 }}>Bridge Port</div>
            <input
              type="number"
              value={draft.targetPort}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  targetPort: Number.parseInt(event.target.value, 10) || DEFAULT_BRIDGE_PORT,
                }))
              }
              style={inputStyle()}
            />
          </div>

          <div>
            <div style={{ marginBottom: '8px', fontSize: '14px', fontWeight: 700 }}>Bridge Auth Token</div>
            <input
              value={draft.targetAuthToken || ''}
              onChange={(event) => setDraft((current) => ({ ...current, targetAuthToken: event.target.value }))}
              placeholder="连接 daemon 时附带的共享 token"
              style={inputStyle()}
            />
          </div>

          <div>
            <div style={{ marginBottom: '8px', fontSize: '14px', fontWeight: 700 }}>Terminal Cache Lines</div>
            <input
              type="number"
              value={draft.terminalCacheLines}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  terminalCacheLines: Math.max(200, Number.parseInt(event.target.value, 10) || current.terminalCacheLines),
                }))
              }
              style={inputStyle()}
            />
          </div>
        </div>

        <div style={sectionStyle()}>
          <div style={{ fontSize: '24px', fontWeight: 800 }}>Server Daemon</div>
          <div style={{ color: mobileTheme.colors.lightMuted, lineHeight: 1.6 }}>
            Daemon must start with the same token. If you use Tailscale IP, keep this target/token pair remembered so the picker can re-query tmux sessions automatically.
          </div>

          <div
            style={{
              borderRadius: '20px',
              padding: '16px',
              backgroundColor: mobileTheme.colors.shell,
              color: '#dce5ff',
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              fontSize: '14px',
              lineHeight: 1.6,
              wordBreak: 'break-all',
            }}
          >
            {daemonCommand}
          </div>

          <div style={{ color: mobileTheme.colors.lightMuted, lineHeight: 1.6 }}>
            Server entry:
            <br />- `pnpm --filter @wterm/mobile daemon start|status|stop|restart`
            <br />- `examples/mobile/scripts/wterm-mobile-daemon.sh`
            <br />- auth token comes from `WTERM_MOBILE_AUTH_TOKEN`
          </div>
        </div>

        <div style={sectionStyle()}>
          <div style={{ fontSize: '24px', fontWeight: 800 }}>Remembered Servers</div>
          <div style={{ color: mobileTheme.colors.lightMuted, lineHeight: 1.6 }}>
            Tailscale targets are sorted first. Saving a connection or opening sessions from the picker will remember the latest IP + token pair.
          </div>

          {draft.servers.length === 0 ? (
            <div style={{ color: mobileTheme.colors.lightMuted }}>No remembered server yet.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {sortBridgeServers(draft.servers).map((server) => {
                const active = server.id === draft.defaultServerId;
                return (
                  <button
                    key={server.id}
                    onClick={() => setDraft((current) => setDefaultBridgeServer(current, server.id))}
                    style={{
                      border: 'none',
                      borderRadius: '20px',
                      padding: '14px 16px',
                      textAlign: 'left',
                      backgroundColor: active ? mobileTheme.colors.shell : '#ffffff',
                      color: active ? '#ffffff' : mobileTheme.colors.lightText,
                      boxShadow: mobileTheme.shadow.soft,
                      cursor: 'pointer',
                      display: 'flex',
                      justifyContent: 'space-between',
                      gap: '12px',
                      alignItems: 'center',
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 800 }}>{server.name}</div>
                      <div style={{ fontSize: '13px', opacity: 0.8 }}>{server.targetHost}:{server.targetPort}</div>
                      <div style={{ marginTop: '4px', fontSize: '11px', opacity: 0.78 }}>
                        {formatTargetBadge(server.targetHost)} · {server.authToken ? 'Auth on' : 'No token'}
                      </div>
                    </div>
                    <span style={{ fontSize: '12px', opacity: 0.8 }}>{active ? 'Default' : 'Use'}</span>
                  </button>
                );
              })}
            </div>
          )}

          {draft.servers.length > 0 && (
            <button
              onClick={() => setDraft((current) => removeBridgeServer(current, defaultServer?.id || current.defaultServerId || ''))}
              style={{
                height: '52px',
                borderRadius: '18px',
                border: 'none',
                backgroundColor: 'rgba(255,124,146,0.16)',
                color: mobileTheme.colors.danger,
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              Remove Default Server
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
