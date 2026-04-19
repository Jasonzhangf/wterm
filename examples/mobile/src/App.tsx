/**
 * App - 主应用入口
 * 只负责页面级切换与跨页 orchestration。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TmuxSessionPickerSheet } from './components/tmux/TmuxSessionPickerSheet';
import { SessionProvider, useSession } from './contexts/SessionContext';
import { useBridgeSettingsStorage } from './hooks/useBridgeSettingsStorage';
import { useHostStorage } from './hooks/useHostStorage';
import { useQuickActionStorage } from './hooks/useQuickActionStorage';
import { useSessionHistoryStorage } from './hooks/useSessionHistoryStorage';
import { upsertBridgeServer } from './lib/bridge-settings';
import { openConnectionPropertiesPage, openConnectionsPage, openSettingsPage, openTerminalPage, type AppPageState } from './lib/page-state';
import {
  buildCleanDraft,
  buildDraftFromTmuxSession,
  buildPreferredTarget,
  buildTransientHostFromDraft,
  normalizeBridgeTarget,
  sortHostsForPicker,
  type BridgeTarget,
} from './lib/session-picker';
import type { Host } from './lib/types';
import { ConnectionsPage } from './pages/ConnectionsPage';
import { ConnectionPropertiesPage } from './pages/ConnectionPropertiesPage';
import { SettingsPage } from './pages/SettingsPage';
import { TerminalPage } from './pages/TerminalPage';

interface AppContentProps {
  bridgeSettings: ReturnType<typeof useBridgeSettingsStorage>['settings'];
  setBridgeSettings: ReturnType<typeof useBridgeSettingsStorage>['setSettings'];
}

type PickerMode = 'new-connection' | 'quick-tab' | null;

function AppContent({ bridgeSettings, setBridgeSettings }: AppContentProps) {
  const {
    state,
    createSession,
    closeSession,
    switchSession,
    renameSession,
    reconnectAllSessions,
    getActiveSession,
    sendInput,
    resizeTerminal,
    updateSessionBufferLines,
  } = useSession();
  const { hosts, addHost, upsertHost, updateHost, deleteHost } = useHostStorage();
  const { quickActions, setQuickActions } = useQuickActionStorage();
  const { sessionHistory, sessionGroups, recordSessionOpen, recordSessionGroupOpen } = useSessionHistoryStorage();
  const [pageState, setPageState] = useState<AppPageState>(openConnectionsPage());
  const [pickerMode, setPickerMode] = useState<PickerMode>(null);
  const [pickerTarget, setPickerTarget] = useState<BridgeTarget | null>(null);
  const [resumeNonce, setResumeNonce] = useState(0);
  const restoredRouteHandledRef = useRef(false);
  const wasHiddenRef = useRef(false);

  const activeSession = getActiveSession();
  const sessions = state.sessions;

  useEffect(() => {
    if (restoredRouteHandledRef.current || sessions.length === 0) {
      return;
    }

    restoredRouteHandledRef.current = true;
    setPageState(openTerminalPage(activeSession?.id || sessions[0].id));
  }, [activeSession, sessions]);

  useEffect(() => {
    const notifyResume = () => {
      setResumeNonce((current) => current + 1);
      reconnectAllSessions();
      window.requestAnimationFrame(() => {
        window.dispatchEvent(new Event('resize'));
      });
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        wasHiddenRef.current = true;
        return;
      }

      if (document.visibilityState === 'visible' && wasHiddenRef.current) {
        wasHiddenRef.current = false;
        notifyResume();
      }
    };

    const onFocus = () => {
      if (wasHiddenRef.current) {
        wasHiddenRef.current = false;
        notifyResume();
      }
    };

    window.addEventListener('focus', onFocus);
    window.addEventListener('pageshow', notifyResume);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pageshow', notifyResume);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [reconnectAllSessions]);

  const sortedHosts = useMemo(() => sortHostsForPicker(hosts, pickerTarget), [hosts, pickerTarget]);

  const editingHost = useMemo(() => {
    if (pageState.kind !== 'connection-properties' || !pageState.hostId) {
      return undefined;
    }
    return hosts.find((host) => host.id === pageState.hostId);
  }, [hosts, pageState]);

  const editingDraft = useMemo(() => {
    if (pageState.kind !== 'connection-properties') {
      return undefined;
    }
    return pageState.draft;
  }, [pageState]);

  const rememberBridgeTarget = useCallback((target: BridgeTarget, name?: string) => {
    setBridgeSettings((current) =>
      upsertBridgeServer(current, {
        name: name || target.bridgeHost,
        targetHost: target.bridgeHost,
        targetPort: target.bridgePort,
        authToken: target.authToken,
      }),
    );
  }, [setBridgeSettings]);

  const rememberConnectionHost = useCallback((host: Omit<Host, 'id' | 'createdAt'>) => {
    return upsertHost({
      ...host,
      lastConnected: Date.now(),
    });
  }, [upsertHost]);

  const openDraftAsSession = useCallback((
    draft: Omit<Host, 'id' | 'createdAt'>,
    options?: { rememberName?: string; activate?: boolean; navigate?: boolean },
  ) => {
    rememberBridgeTarget(normalizeBridgeTarget(draft), options?.rememberName || draft.name || draft.bridgeHost);
    const persistedHost = rememberConnectionHost(buildTransientHostFromDraft(draft));
    const sessionId = createSession(persistedHost, { activate: options?.activate !== false });
    recordSessionOpen({
      connectionName: persistedHost.name,
      bridgeHost: persistedHost.bridgeHost,
      bridgePort: persistedHost.bridgePort,
      sessionName: persistedHost.sessionName,
      authToken: persistedHost.authToken,
    });
    if (options?.navigate !== false) {
      setPageState(openTerminalPage(sessionId));
    }
    return { sessionId, host: persistedHost };
  }, [createSession, recordSessionOpen, rememberBridgeTarget, rememberConnectionHost]);

  const openSessionPicker = useCallback((mode: Exclude<PickerMode, null>) => {
    setPickerMode(mode);
    setPickerTarget(
      buildPreferredTarget(
        bridgeSettings.servers,
        {
          bridgeHost: bridgeSettings.targetHost,
          bridgePort: bridgeSettings.targetPort,
          authToken: bridgeSettings.targetAuthToken,
        },
        mode === 'quick-tab' ? activeSession : null,
      ),
    );
  }, [activeSession, bridgeSettings]);

  const handleConnect = useCallback((host: Host) => {
    openDraftAsSession(host, { rememberName: host.name, activate: true, navigate: true });
  }, [openDraftAsSession]);

  const handleQuickConnectDraft = useCallback((draft: Omit<Host, 'id' | 'createdAt'>, rememberName?: string) => {
    return openDraftAsSession(draft, { rememberName, activate: true, navigate: true }).sessionId;
  }, [openDraftAsSession]);

  const handleOpenMultipleTmuxSessions = useCallback((target: BridgeTarget, sessionNames: string[]) => {
    if (sessionNames.length === 0) {
      return;
    }
    let focusSessionId: string | null = null;
    sessionNames.forEach((sessionName, index) => {
      const draft = buildDraftFromTmuxSession(hosts, bridgeSettings.servers, target, sessionName);
      const sessionId = openDraftAsSession(draft, {
        rememberName: target.bridgeHost,
        activate: index === 0,
        navigate: false,
      }).sessionId;
      if (!focusSessionId) {
        focusSessionId = sessionId;
      }
    });
    recordSessionGroupOpen({
      name: `${target.bridgeHost} · ${sessionNames.length} tabs`,
      bridgeHost: target.bridgeHost,
      bridgePort: target.bridgePort,
      authToken: target.authToken,
      sessionNames,
    });
    setPickerMode(null);
    setPageState(openTerminalPage(focusSessionId || undefined));
  }, [bridgeSettings.servers, hosts, openDraftAsSession, recordSessionGroupOpen]);

  const handleOpenSingleTmuxSession = useCallback((target: BridgeTarget, sessionName: string) => {
    const draft = buildDraftFromTmuxSession(hosts, bridgeSettings.servers, target, sessionName);
    setPickerMode(null);
    handleQuickConnectDraft(draft, target.bridgeHost);
  }, [bridgeSettings.servers, handleQuickConnectDraft, hosts]);

  const handleResumeSession = useCallback((sessionId: string) => {
    switchSession(sessionId);
    setPageState(openTerminalPage(sessionId));
  }, [switchSession]);

  const handleRestoreHistorySession = useCallback((entry: { connectionName: string; bridgeHost: string; bridgePort: number; sessionName: string; authToken?: string }) => {
    handleQuickConnectDraft(
      {
        name: entry.connectionName,
        bridgeHost: entry.bridgeHost,
        bridgePort: entry.bridgePort,
        sessionName: entry.sessionName,
        authToken: entry.authToken || '',
        authType: 'password',
        password: undefined,
        privateKey: undefined,
        autoCommand: '',
        tags: ['tmux', entry.sessionName],
        pinned: false,
        lastConnected: Date.now(),
      },
      entry.connectionName,
    );
  }, [handleQuickConnectDraft]);

  const handleRestoreSessionGroup = useCallback((group: { name: string; bridgeHost: string; bridgePort: number; authToken?: string; sessionNames: string[] }) => {
    handleOpenMultipleTmuxSessions(
      {
        bridgeHost: group.bridgeHost,
        bridgePort: group.bridgePort,
        authToken: group.authToken,
      },
      group.sessionNames,
    );
  }, [handleOpenMultipleTmuxSessions]);

  const handleTitleChange = useCallback((title: string) => {
    console.log('[App] Terminal title:', title);
  }, []);

  const handleResize = useCallback((cols: number, rows: number) => {
    console.log('[App] Terminal resize:', cols, rows);
    resizeTerminal(cols, rows);
  }, [resizeTerminal]);

  const handleAddNew = useCallback(() => {
    openSessionPicker('new-connection');
  }, [openSessionPicker]);

  const handleEdit = useCallback((host: Host) => {
    setPageState(openConnectionPropertiesPage({ hostId: host.id }));
  }, []);

  const handleSaveHost = useCallback((hostData: Omit<Host, 'id' | 'createdAt'>) => {
    if (editingHost) {
      updateHost(editingHost.id, hostData);
    } else {
      addHost(hostData);
    }
    rememberBridgeTarget(normalizeBridgeTarget(hostData), hostData.name);
    setPageState(openConnectionsPage());
  }, [editingHost, addHost, updateHost, rememberBridgeTarget]);

  const handleCancelHostForm = useCallback(() => {
    setPageState(openConnectionsPage());
  }, []);

  const handleDelete = useCallback((host: Host) => {
    deleteHost(host.id);
  }, [deleteHost]);

  const handleSwipeSession = useCallback((direction: 'prev' | 'next') => {
    if (!activeSession || sessions.length < 2) {
      return;
    }

    const currentIndex = sessions.findIndex((session) => session.id === activeSession.id);
    if (currentIndex < 0) {
      return;
    }

    const nextIndex =
      direction === 'next'
        ? (currentIndex + 1) % sessions.length
        : (currentIndex - 1 + sessions.length) % sessions.length;

    switchSession(sessions[nextIndex].id);
  }, [activeSession, sessions, switchSession]);

  const handleSelectHistoryHost = useCallback((host: Host) => {
    setPickerMode(null);
    if (pickerMode === 'quick-tab') {
      handleConnect(host);
      return;
    }
    rememberBridgeTarget(normalizeBridgeTarget(host), host.name);
    setPageState(openConnectionPropertiesPage({ draft: host }));
  }, [handleConnect, pickerMode, rememberBridgeTarget]);

  const handleSelectCleanSession = useCallback((target: BridgeTarget) => {
    rememberBridgeTarget(target, target.bridgeHost);
    const draft = buildCleanDraft(target);
    setPickerMode(null);
    if (pickerMode === 'quick-tab') {
      handleQuickConnectDraft(draft, target.bridgeHost);
      return;
    }
    setPageState(openConnectionPropertiesPage({ draft }));
  }, [handleQuickConnectDraft, pickerMode, rememberBridgeTarget]);

  return (
    <div
      style={{
        height: '100dvh',
        width: '100vw',
        backgroundColor: '#edf2f6',
        display: 'flex',
        justifyContent: 'center',
        overflow: 'hidden',
        overscrollBehavior: 'none',
      }}
    >
      <div style={{ width: '100%', maxWidth: '430px', height: '100dvh', overflow: 'hidden' }}>
        {pageState.kind === 'connections' && (
          <ConnectionsPage
            hosts={sortedHosts}
            sessions={sessions}
            sessionHistory={sessionHistory}
            sessionGroups={sessionGroups}
            onConnect={handleConnect}
            onResumeSession={handleResumeSession}
            onRestoreHistorySession={handleRestoreHistorySession}
            onRestoreSessionGroup={handleRestoreSessionGroup}
            onCloseSession={closeSession}
            onEdit={handleEdit}
            onDelete={handleDelete}
            onAddNew={handleAddNew}
            onOpenSettings={() => setPageState(openSettingsPage())}
          />
        )}

        {pageState.kind === 'connection-properties' && (
          <ConnectionPropertiesPage
            host={editingHost}
            draft={editingDraft}
            bridgeSettings={bridgeSettings}
            onSave={handleSaveHost}
            onCancel={handleCancelHostForm}
          />
        )}

        {pageState.kind === 'settings' && (
          <SettingsPage
            settings={bridgeSettings}
            onSave={(next) => {
              setBridgeSettings(next);
              setPageState(openConnectionsPage());
            }}
            onBack={() => setPageState(openConnectionsPage())}
          />
        )}

        {pageState.kind === 'terminal' && (
          <TerminalPage
            sessions={sessions}
            activeSession={activeSession}
            resumeNonce={resumeNonce}
            onSwitchSession={switchSession}
            onRenameSession={renameSession}
            onCloseSession={(sessionId) => {
              closeSession(sessionId);
              if (sessions.length === 1) {
                setPageState(openConnectionsPage());
              }
            }}
            onOpenConnections={() => setPageState(openConnectionsPage())}
            onOpenQuickTabPicker={() => openSessionPicker('quick-tab')}
            onSwipeSession={handleSwipeSession}
          onTitleChange={handleTitleChange}
          onResize={handleResize}
          onTerminalInput={sendInput}
          onBufferLinesChange={updateSessionBufferLines}
          quickActions={quickActions}
          onQuickActionInput={sendInput}
          onQuickActionsChange={setQuickActions}
          />
        )}
      </div>

      <TmuxSessionPickerSheet
        mode={pickerMode === 'quick-tab' ? 'quick-tab' : 'new-connection'}
        open={pickerMode !== null}
        hosts={sortedHosts}
        servers={bridgeSettings.servers}
        initialTarget={pickerTarget}
        onClose={() => setPickerMode(null)}
        onSelectHistoryHost={handleSelectHistoryHost}
        onOpenTmuxSession={handleOpenSingleTmuxSession}
        onOpenMultipleTmuxSessions={handleOpenMultipleTmuxSessions}
        onSelectCleanSession={handleSelectCleanSession}
      />
    </div>
  );
}

export default function App() {
  const { settings: bridgeSettings, setSettings: setBridgeSettings } = useBridgeSettingsStorage();

  return (
    <SessionProvider terminalCacheLines={bridgeSettings.terminalCacheLines}>
      <AppContent bridgeSettings={bridgeSettings} setBridgeSettings={setBridgeSettings} />
    </SessionProvider>
  );
}
