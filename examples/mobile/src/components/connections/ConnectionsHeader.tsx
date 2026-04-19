import { BRIDGE_URL_PLACEHOLDER } from '../../lib/mobile-config';
import { mobileTheme } from '../../lib/mobile-ui';

interface ConnectionsHeaderProps {
  title?: string;
  subtitle?: string;
}

const buttonStyle = {
  width: '52px',
  height: '52px',
  borderRadius: '18px',
  border: 'none',
  backgroundColor: '#ffffff',
  color: mobileTheme.colors.lightText,
  fontSize: '22px',
  fontWeight: 700,
  display: 'grid',
  placeItems: 'center',
  boxShadow: mobileTheme.shadow.soft,
};

export function ConnectionsHeader({
  title = 'Connections',
  subtitle = 'Your remote terminal bridges and active sessions',
}: ConnectionsHeaderProps) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '14px',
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
        <button style={buttonStyle} aria-label="关闭占位">
          ×
        </button>
        <div style={{ flex: 1, textAlign: 'center' }}>
          <div
            style={{
              color: mobileTheme.colors.lightText,
              fontSize: '18px',
              fontWeight: 800,
              lineHeight: 1.1,
            }}
          >
            {title}
          </div>
          <div
            style={{
              marginTop: '4px',
              color: mobileTheme.colors.lightMuted,
              fontSize: '12px',
            }}
          >
            {subtitle}
          </div>
        </div>
        <div style={{ display: 'flex', gap: '10px' }}>
          <button style={buttonStyle} aria-label="账户占位">
            ◌
          </button>
          <button style={buttonStyle} aria-label="更多占位">
            ⋯
          </button>
        </div>
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '12px',
          minHeight: '64px',
          borderRadius: '24px',
          backgroundColor: 'rgba(255,255,255,0.72)',
          padding: '0 18px',
          color: mobileTheme.colors.lightMuted,
          boxShadow: mobileTheme.shadow.soft,
        }}
      >
        <div style={{ flex: 1, fontSize: '16px' }}>{`Search or “${BRIDGE_URL_PLACEHOLDER}”`}</div>
        <button
          style={{
            border: 'none',
            background: 'transparent',
            color: mobileTheme.colors.lightText,
            fontWeight: 700,
            fontSize: '16px',
          }}
        >
          Connect
        </button>
      </div>
    </div>
  );
}
