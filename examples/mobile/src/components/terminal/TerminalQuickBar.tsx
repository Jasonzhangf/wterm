import { useMemo, useRef, useState } from 'react';
import { mobileTheme } from '../../lib/mobile-ui';
import { decodeKeySequence, encodeKeySequence } from '../../lib/key-sequence';
import type { QuickAction } from '../../lib/types';

const BASE_ACTIONS = [
  { id: 'esc', label: 'Esc', sequence: '\x1b' },
  { id: 'tab', label: 'Tab', sequence: '\t' },
  { id: 'left', label: '←', sequence: '\x1b[D' },
  { id: 'up', label: '↑', sequence: '\x1b[A' },
  { id: 'down', label: '↓', sequence: '\x1b[B' },
  { id: 'right', label: '→', sequence: '\x1b[C' },
  { id: 'backspace', label: '⌫', sequence: '\x7f' },
  { id: 'enter', label: '⏎', sequence: '\r' },
  { id: 'keyboard', label: '⌨', sequence: '' },
];

interface TerminalQuickBarProps {
  quickActions: QuickAction[];
  onSendSequence?: (sequence: string) => void;
  keyboardVisible?: boolean;
  onToggleKeyboard?: () => void;
  onQuickActionsChange?: (actions: QuickAction[]) => void;
}

interface DraftQuickAction extends QuickAction {
  sequenceInput: string;
}

function editorInputStyle() {
  return {
    width: '100%',
    minHeight: '44px',
    padding: '10px 12px',
    borderRadius: '14px',
    border: '1px solid rgba(255,255,255,0.12)',
    backgroundColor: '#1f2437',
    color: '#fff',
    fontSize: '14px',
  } as const;
}

function createDraftActionId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }

  return `quick-action-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}

function toDraftActions(actions: QuickAction[]): DraftQuickAction[] {
  return actions.map((action) => ({
    ...action,
    sequenceInput: encodeKeySequence(action.sequence),
  }));
}

function normalizeDraftActions(actions: DraftQuickAction[]): QuickAction[] {
  return actions.map(({ sequenceInput, ...action }, index) => ({
    ...action,
    order: index,
    sequence: decodeKeySequence(sequenceInput),
  }));
}

function moveItem<T>(items: T[], fromIndex: number, toIndex: number) {
  if (fromIndex === toIndex || toIndex < 0 || toIndex >= items.length) {
    return items;
  }

  const next = [...items];
  const [item] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, item);
  return next;
}

function blurCurrentTarget(target: EventTarget | null) {
  if (target instanceof HTMLButtonElement) {
    target.blur();
  }
}

export function TerminalQuickBar({
  quickActions,
  keyboardVisible = false,
  onToggleKeyboard,
  onQuickActionsChange,
  onSendSequence,
}: TerminalQuickBarProps) {
  const [editorOpen, setEditorOpen] = useState(false);
  const [draftActions, setDraftActions] = useState<DraftQuickAction[]>(() => toDraftActions(quickActions));
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftLabel, setDraftLabel] = useState('');
  const [draftSequenceInput, setDraftSequenceInput] = useState('');
  const suppressKeyboardClickRef = useRef(false);

  const sortedQuickActions = useMemo(() => quickActions.slice().sort((a, b) => a.order - b.order), [quickActions]);
  const editingIndex = editingId ? draftActions.findIndex((action) => action.id === editingId) : -1;

  const openEditor = () => {
    setDraftActions(toDraftActions(sortedQuickActions));
    setEditingId(null);
    setDraftLabel('');
    setDraftSequenceInput('');
    setEditorOpen(true);
  };

  const closeEditor = () => {
    setEditorOpen(false);
    setEditingId(null);
    setDraftLabel('');
    setDraftSequenceInput('');
  };

  const openDraftForm = (action?: DraftQuickAction) => {
    if (action) {
      setEditingId(action.id);
      setDraftLabel(action.label);
      setDraftSequenceInput(action.sequenceInput);
      return;
    }

    setEditingId('new');
    setDraftLabel('');
    setDraftSequenceInput('');
  };

  const saveDraftForm = () => {
    const nextLabel = draftLabel.trim() || 'New Key';
    const nextSequenceInput = draftSequenceInput;

    setDraftActions((current) => {
      if (editingId && editingId !== 'new') {
        return current.map((action) =>
          action.id === editingId
            ? { ...action, label: nextLabel, sequenceInput: nextSequenceInput }
            : action,
        );
      }

      return [
        ...current,
        {
          id: createDraftActionId(),
          label: nextLabel,
          sequenceInput: nextSequenceInput,
          sequence: decodeKeySequence(nextSequenceInput),
          order: current.length,
        },
      ];
    });

    setEditingId(null);
    setDraftLabel('');
    setDraftSequenceInput('');
  };

  const saveEditor = () => {
    onQuickActionsChange?.(normalizeDraftActions(draftActions));
    closeEditor();
  };

  const pinnedActions = useMemo(
    () => BASE_ACTIONS.filter((action) => ['keyboard', 'esc', 'tab', 'backspace'].includes(action.id)),
    [],
  );

  const scrollActions = useMemo(
    () => [
      ...BASE_ACTIONS.filter((action) => !['keyboard', 'esc', 'tab', 'backspace'].includes(action.id)),
      ...sortedQuickActions,
      { id: 'edit-combos', label: 'Keys', sequence: '' },
    ],
    [sortedQuickActions],
  );

  return (
    <div
      style={{
        padding: `8px 0 ${mobileTheme.safeArea.bottom}`,
        position: 'relative',
      }}
    >
      {editorOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 120,
            backgroundColor: 'rgba(8, 10, 18, 0.78)',
            backdropFilter: 'blur(10px)',
            display: 'flex',
            alignItems: 'flex-end',
          }}
        >
          <div
            style={{
              width: '100%',
              maxHeight: '88dvh',
              borderRadius: '26px 26px 0 0',
              backgroundColor: '#f7f8fb',
              color: mobileTheme.colors.lightText,
              boxShadow: '0 -20px 50px rgba(0,0,0,0.28)',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                padding: '10px 18px 12px',
                borderBottom: '1px solid rgba(23, 27, 45, 0.08)',
                backgroundColor: '#fff',
              }}
            >
              <div
                style={{
                  width: '42px',
                  height: '5px',
                  borderRadius: '999px',
                  backgroundColor: 'rgba(23, 27, 45, 0.15)',
                  margin: '0 auto 12px',
                }}
              />
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <button
                  onClick={closeEditor}
                  style={{
                    width: '34px',
                    height: '34px',
                    borderRadius: '999px',
                    border: 'none',
                    backgroundColor: '#eef2f8',
                    color: mobileTheme.colors.lightText,
                    fontSize: '20px',
                    cursor: 'pointer',
                    flexShrink: 0,
                  }}
                  aria-label="Close shortcut editor"
                >
                  ×
                </button>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: '20px', fontWeight: 800 }}>快捷键设置</div>
                  <div style={{ fontSize: '12px', color: mobileTheme.colors.lightMuted, marginTop: '2px' }}>
                    编辑 / 新增 / 调整顺序，保存后再更新终端快捷栏
                  </div>
                </div>
                <button
                  onClick={saveEditor}
                  style={{
                    minWidth: '72px',
                    minHeight: '38px',
                    padding: '0 16px',
                    borderRadius: '999px',
                    border: 'none',
                    backgroundColor: '#1677ff',
                    color: '#fff',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  保存
                </button>
              </div>
            </div>

            <div
              style={{
                padding: '16px',
                overflowY: 'auto',
                display: 'flex',
                flexDirection: 'column',
                gap: '14px',
                paddingBottom: 'calc(20px + env(safe-area-inset-bottom, 0px))',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '12px',
                }}
              >
                <div>
                  <div style={{ fontSize: '14px', fontWeight: 700 }}>当前快捷键</div>
                  <div style={{ fontSize: '12px', color: mobileTheme.colors.lightMuted, marginTop: '2px' }}>
                    长驻快捷栏仅保留轻量按钮，详细编辑放在覆盖层里
                  </div>
                </div>
                <button
                  onClick={() => openDraftForm()}
                  style={{
                    minHeight: '38px',
                    padding: '0 14px',
                    borderRadius: '999px',
                    border: 'none',
                    backgroundColor: 'rgba(22, 119, 255, 0.12)',
                    color: '#1677ff',
                    fontWeight: 800,
                    cursor: 'pointer',
                    flexShrink: 0,
                  }}
                >
                  + 添加
                </button>
              </div>

              <div
                style={{
                  borderRadius: '20px',
                  backgroundColor: '#fff',
                  border: '1px solid rgba(23, 27, 45, 0.08)',
                  overflow: 'hidden',
                }}
              >
                {draftActions.length === 0 ? (
                  <div
                    style={{
                      padding: '20px 16px',
                      color: mobileTheme.colors.lightMuted,
                      fontSize: '14px',
                    }}
                  >
                    还没有自定义快捷键，点右上角「添加」创建。
                  </div>
                ) : (
                  draftActions.map((action, index) => (
                    <div
                      key={action.id}
                      style={{
                        padding: '14px 16px',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '12px',
                        borderTop: index === 0 ? 'none' : '1px solid rgba(23, 27, 45, 0.08)',
                      }}
                    >
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: '17px', fontWeight: 600 }}>{action.label}</div>
                        <div
                          style={{
                            fontSize: '12px',
                            color: mobileTheme.colors.lightMuted,
                            marginTop: '4px',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {action.sequenceInput || '(空序列)'}
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                        <button
                          onClick={() => setDraftActions((current) => moveItem(current, index, index - 1))}
                          disabled={index === 0}
                          style={overlayIconButton(index === 0)}
                          aria-label={`Move ${action.label} up`}
                        >
                          ↑
                        </button>
                        <button
                          onClick={() => setDraftActions((current) => moveItem(current, index, index + 1))}
                          disabled={index === draftActions.length - 1}
                          style={overlayIconButton(index === draftActions.length - 1)}
                          aria-label={`Move ${action.label} down`}
                        >
                          ↓
                        </button>
                        <button
                          onClick={() => openDraftForm(action)}
                          style={overlayTextButton('#eef2f8', mobileTheme.colors.lightText)}
                        >
                          编辑
                        </button>
                        <button
                          onClick={() => {
                            setDraftActions((current) => current.filter((item) => item.id !== action.id));
                            if (editingId === action.id) {
                              setEditingId(null);
                              setDraftLabel('');
                              setDraftSequenceInput('');
                            }
                          }}
                          style={overlayTextButton('rgba(255, 124, 146, 0.12)', mobileTheme.colors.danger)}
                        >
                          删除
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {(editingId !== null || draftActions.length === 0) && (
                <div
                  style={{
                    borderRadius: '20px',
                    backgroundColor: '#fff',
                    border: '1px solid rgba(23, 27, 45, 0.08)',
                    padding: '16px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '12px',
                  }}
                >
                  <div>
                    <div style={{ fontSize: '16px', fontWeight: 700 }}>
                      {editingIndex >= 0 ? '编辑快捷键' : '新增快捷键'}
                    </div>
                    <div style={{ fontSize: '12px', color: mobileTheme.colors.lightMuted, marginTop: '4px' }}>
                      支持普通文本、<code>\r</code>、<code>\t</code>、<code>\x1b</code>、<code>^C</code>
                    </div>
                  </div>

                  <input
                    value={draftLabel}
                    onChange={(event) => setDraftLabel(event.target.value)}
                    placeholder="显示名称"
                    style={lightEditorInputStyle()}
                  />
                  <input
                    value={draftSequenceInput}
                    onChange={(event) => setDraftSequenceInput(event.target.value)}
                    placeholder="发送序列，如 ^C / \\x1b / tmux a"
                    style={lightEditorInputStyle()}
                  />

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                    {[
                      { label: 'Ctrl+C', value: '^C' },
                      { label: 'Ctrl+D', value: '^D' },
                      { label: 'Esc', value: '\\x1b' },
                      { label: 'Tab', value: '\\t' },
                      { label: '↑', value: '\\x1b[A' },
                      { label: 'tmux a', value: 'tmux a\r' },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        onClick={() => {
                          setDraftLabel((current) => current || preset.label);
                          setDraftSequenceInput(preset.value);
                        }}
                        style={{
                          minHeight: '34px',
                          padding: '0 12px',
                          borderRadius: '999px',
                          border: '1px solid rgba(22, 119, 255, 0.18)',
                          backgroundColor: 'rgba(22, 119, 255, 0.06)',
                          color: '#1677ff',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  <div style={{ display: 'flex', gap: '10px' }}>
                    <button
                      onClick={() => {
                        setEditingId(null);
                        setDraftLabel('');
                        setDraftSequenceInput('');
                      }}
                      style={{
                        flex: 1,
                        minHeight: '44px',
                        border: 'none',
                        borderRadius: '14px',
                        backgroundColor: '#eef2f8',
                        color: mobileTheme.colors.lightText,
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      取消
                    </button>
                    <button
                      onClick={saveDraftForm}
                      style={{
                        flex: 1,
                        minHeight: '44px',
                        border: 'none',
                        borderRadius: '14px',
                        backgroundColor: '#1677ff',
                        color: '#fff',
                        fontWeight: 800,
                        cursor: 'pointer',
                      }}
                    >
                      {editingIndex >= 0 ? '应用修改' : '添加快捷键'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <div
        style={{
          display: 'flex',
          gap: '8px',
          padding: '0 8px',
          marginBottom: '8px',
        }}
      >
        {pinnedActions.map((action) => (
          <button
            key={action.id}
            tabIndex={-1}
            onPointerDown={(event) => {
              blurCurrentTarget(event.currentTarget);
              if (action.id !== 'keyboard') {
                return;
              }
              event.preventDefault();
              suppressKeyboardClickRef.current = true;
              onToggleKeyboard?.();
              window.setTimeout(() => {
                suppressKeyboardClickRef.current = false;
              }, 220);
            }}
            onClick={(event) => {
              blurCurrentTarget(event.currentTarget);
              if (action.id === 'keyboard') {
                if (suppressKeyboardClickRef.current) {
                  return;
                }
                onToggleKeyboard?.();
                return;
              }
              onSendSequence?.(action.sequence);
            }}
            style={{
              minHeight: '44px',
              minWidth: action.id === 'keyboard' ? '52px' : '44px',
              padding: '0 12px',
              border: 'none',
              borderRadius: '14px',
              backgroundColor:
                action.id === 'keyboard' && keyboardVisible ? mobileTheme.colors.accentSoft : mobileTheme.colors.shellMuted,
              color: action.id === 'keyboard' && keyboardVisible ? mobileTheme.colors.accent : '#fff',
              fontSize: action.label.length > 2 ? '13px' : '18px',
              fontWeight: 700,
              cursor: 'pointer',
              flexShrink: 0 as const,
            }}
          >
            {action.label}
          </button>
        ))}
      </div>

      <div
        style={{
          display: 'flex',
          gap: '8px',
          overflowX: 'auto',
          padding: '0 8px',
        }}
      >
        {scrollActions.map((action) => (
          <button
            key={action.id}
            tabIndex={-1}
            onClick={(event) => {
              blurCurrentTarget(event.currentTarget);
              if (action.id === 'edit-combos') {
                openEditor();
                return;
              }
              onSendSequence?.(action.sequence);
            }}
            style={{
              minHeight: '44px',
              minWidth: action.label.length > 3 ? '58px' : '44px',
              padding: '0 12px',
              border: 'none',
              borderRadius: '14px',
              backgroundColor: action.id === 'edit-combos' ? mobileTheme.colors.accentSoft : mobileTheme.colors.shellMuted,
              color: action.id === 'edit-combos' ? mobileTheme.colors.accent : '#fff',
              fontSize: action.label.length > 2 ? '13px' : '18px',
              fontWeight: 700,
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            {action.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function lightEditorInputStyle() {
  return {
    ...editorInputStyle(),
    backgroundColor: '#f4f6fb',
    border: '1px solid rgba(23, 27, 45, 0.1)',
    color: mobileTheme.colors.lightText,
  } as const;
}

function overlayIconButton(disabled: boolean) {
  return {
    width: '32px',
    height: '32px',
    borderRadius: '999px',
    border: 'none',
    backgroundColor: disabled ? '#f3f5f9' : '#eef2f8',
    color: disabled ? '#c3cad7' : mobileTheme.colors.lightText,
    cursor: disabled ? 'not-allowed' : 'pointer',
    fontWeight: 700,
    flexShrink: 0,
  } as const;
}

function overlayTextButton(backgroundColor: string, color: string) {
  return {
    minHeight: '34px',
    padding: '0 12px',
    borderRadius: '999px',
    border: 'none',
    backgroundColor,
    color,
    cursor: 'pointer',
    fontWeight: 700,
    flexShrink: 0,
  } as const;
}
