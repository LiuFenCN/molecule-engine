import React from 'react';
import { useThemeColors } from '@/hooks/useTheme';

interface Props {
  children: React.ReactNode;
  fallback?: React.ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('ErrorBoundary caught:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }
      return <ErrorFallback error={this.state.error} />;
    }
    return this.props.children;
  }
}

function ErrorFallback({ error }: { error: Error | null }) {
  const tc = useThemeColors();
  return (
    <div
      className="flex flex-col items-center justify-center p-4 rounded-xl"
      style={{
        background: tc.glassBg,
        border: `1px solid ${tc.glassBorder}`,
        color: tc.textPrimary,
      }}
    >
      <p className="text-sm font-medium">加载出错</p>
      <p className="text-xs mt-1" style={{ color: tc.textMuted }}>
        {error?.message || '未知错误'}
      </p>
      <button
        onClick={() => window.location.reload()}
        className="mt-2 px-3 py-1 text-xs rounded-lg"
        style={{ background: tc.accent, color: '#fff' }}
      >
        刷新页面
      </button>
    </div>
  );
}
