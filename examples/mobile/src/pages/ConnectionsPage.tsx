import { ConnectionCard } from '../components/connections/ConnectionCard';
import { ConnectionFab } from '../components/connections/ConnectionFab';
import { ConnectionsBottomNav } from '../components/connections/ConnectionsBottomNav';
import { ConnectionsHeader } from '../components/connections/ConnectionsHeader';
import { formatBridgeEndpoint, getResolvedSessionName, getSessionConnectionLabel } from '../lib/connection-target';
import { mobileTheme } from '../lib/mobile-ui';
import type { Host, Session, SessionGroupHistory, SessionHistoryEntry } from '../lib/types';

interface ConnectionsPageProps {
  hosts: Host[];
  sessions: Session[];
  sessionHistory: SessionHistoryEntry[];
  sessionGroups: SessionGroupHistory[];
  onConnect: (host: Host) => void;
  onResumeSession: (sessionId: string) => void;
  onRestoreHistorySession: (entry: SessionHistoryEntry) => void;
  onRestoreSessionGroup: (group: SessionGroupHistory) => void;
  onCloseSession: (sessionId: string) => void;
  onEdit: (host: Host) => void;
  onDelete: (host: Host) => void;
  onAddNew: () => void;
  onOpenSettings: () => void;
}

function formatRelative(ts?: number) {
  if (!ts) return 'Never connected';
  const diff = Date.now() - ts;
  const minutes = Math.max(1, Math.floor(diff / 60000));
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return `${days} d ago`;
}

export function ConnectionsPage({
  hosts,
  sessions,
  sessionHistory,
  sessionGroups,
  onConnect,
  onResumeSession,
  onRestoreHistorySession,
  onRestoreSessionGroup,
  onCloseSession,
  onEdit,
  onDelete,
  onAddNew,
  onOpenSettings,
}: ConnectionsPageProps) {
  return (
    <div
      data-testid="connections-scroll"
      style={{
        minHeight: '100dvh',
        maxHeight: '100dvh',
        overflowY: 'auto',
        WebkitOverflowScrolling: 'touch',
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: mobileTheme.colors.lightBg,
        color: mobileTheme.colors.lightText,
      }}
    >
      <div style={{ padding: `${mobileTheme.safeArea.top} 18px 24px`, display: 'flex', flexDirection: 'column', gap: '22px' }}>
        <ConnectionsHeader />

        {sessions.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ fontSize: '14px', fontWeight: 800, color: mobileTheme.colors.lightMuted }}>LIVE SESSIONS</div>
            {sessions.map((session) => (
              <ConnectionCard
                key={session.id}
                title={session.customName || session.sessionName}
                subtitle={formatBridgeEndpoint(session)}
                preview={undefined}
                accentLabel={`${getSessionConnectionLabel(session)} · ${session.state}`}
                icon="⟡"
                actionLabel="Resume"
                secondaryLabel="Switch"
                tertiaryLabel="Close"
                onPrimaryAction={() => onResumeSession(session.id)}
                onSecondaryAction={() => onResumeSession(session.id)}
                onTertiaryAction={() => onCloseSession(session.id)}
              />
            ))}
          </div>
        )}

        {sessionGroups.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ fontSize: '14px', fontWeight: 800, color: mobileTheme.colors.lightMuted }}>SESSION GROUPS</div>
            {sessionGroups.map((group) => (
              <ConnectionCard
                key={group.id}
                title={group.name}
                subtitle={`${group.bridgeHost}:${group.bridgePort}`}
                preview={`Last active ${formatRelative(group.lastOpenedAt)}`}
                accentLabel={`${group.sessionNames.length} tabs · ${group.sessionNames.join(' · ')}`}
                icon="◫"
                actionLabel="Restore"
                onPrimaryAction={() => onRestoreSessionGroup(group)}
              />
            ))}
          </div>
        )}

        {sessionHistory.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ fontSize: '14px', fontWeight: 800, color: mobileTheme.colors.lightMuted }}>RECENT SESSIONS</div>
            {sessionHistory.map((entry) => (
              <ConnectionCard
                key={entry.id}
                title={entry.connectionName}
                subtitle={`${entry.bridgeHost}:${entry.bridgePort}`}
                preview={`Last active ${formatRelative(entry.lastOpenedAt)}`}
                accentLabel={`tmux · ${entry.sessionName}`}
                icon="⧉"
                actionLabel="Restore"
                onPrimaryAction={() => onRestoreHistorySession(entry)}
              />
            ))}
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', paddingBottom: '120px' }}>
          <div style={{ fontSize: '14px', fontWeight: 800, color: mobileTheme.colors.lightMuted }}>CONNECTIONS</div>

          {hosts.length === 0 ? (
            <div
              style={{
                borderRadius: '28px',
                padding: '28px',
                backgroundColor: '#ffffff',
                border: `1px dashed ${mobileTheme.colors.lightBorder}`,
                color: mobileTheme.colors.lightMuted,
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
              }}
            >
              <div style={{ fontSize: '20px', fontWeight: 800, color: mobileTheme.colors.lightText }}>No connections yet</div>
              <div style={{ lineHeight: 1.6 }}>Use the floating + button to create your first terminal bridge in the new mobile layout.</div>
            </div>
          ) : (
            hosts.map((host) => (
              <ConnectionCard
                key={host.id}
                title={host.name}
                subtitle={formatBridgeEndpoint(host)}
                preview={host.lastConnected ? `Last active ${formatRelative(host.lastConnected)}` : undefined}
                accentLabel={host.pinned ? `Pinned · ${getResolvedSessionName(host)}` : `Session · ${getResolvedSessionName(host)}`}
                icon={host.pinned ? '★' : '⌘'}
                actionLabel="Open"
                secondaryLabel="Edit"
                tertiaryLabel="Del"
                onPrimaryAction={() => onConnect(host)}
                onSecondaryAction={() => onEdit(host)}
                onTertiaryAction={() => onDelete(host)}
              />
            ))
          )}
        </div>
      </div>

      <ConnectionFab onClick={onAddNew} />
      <ConnectionsBottomNav
        activePage="connections"
        onOpenConnections={() => undefined}
        onOpenSettings={onOpenSettings}
      />
    </div>
  );
}
