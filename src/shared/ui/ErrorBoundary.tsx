import { Component, ErrorInfo, ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  confirmReset: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
    confirmReset: false,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error, confirmReset: false };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Uncaught error in SomnaCare:', error, errorInfo);
  }

  private handleReload = () => {
    window.location.reload();
  };

  // 最后的逃生口：需要二次确认防止崩溃页误触清空全部睡眠数据
  private handleReset = () => {
    if (!this.state.confirmReset) {
      this.setState({ confirmReset: true });
      return;
    }
    try { localStorage.clear(); } catch { /* ignore */ }
    window.location.reload();
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#070a12] text-white flex flex-col items-center justify-center p-6 text-center">
          <div className="w-12 h-12 rounded-2xl bg-indigo-600/30 text-indigo-300 flex items-center justify-center mb-4 border border-indigo-500/40" aria-hidden="true">
            <svg viewBox="0 0 24 24" className="w-6 h-6 fill-current">
              <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
            </svg>
          </div>
          <h2 className="text-lg font-bold mb-2">应用界面出现小状况</h2>
          <p className="text-xs text-slate-400 mb-4 max-w-xs leading-relaxed">
            本地数据可能已损坏。可先尝试重新加载；若反复出现此页面，请重置本地数据
            （会清除睡眠记录，若此前导出过备份可随后从【偏好】导入恢复）。
          </p>
          <button
            type="button"
            onClick={this.handleReload}
            className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition-transform transition-colors shadow-lg cursor-pointer"
          >
            重新加载应用
          </button>
          <button
            type="button"
            onClick={this.handleReset}
            className={`mt-3 px-5 py-2.5 rounded-xl border text-xs font-bold transition-transform transition-colors cursor-pointer ${
              this.state.confirmReset
                ? 'bg-rose-600 border-rose-400 text-white'
                : 'bg-slate-800 border-slate-600 text-slate-300 hover:border-rose-500 hover:text-rose-300'
            }`}
          >
            {this.state.confirmReset ? '再次点击确认清空全部本地数据' : '重置本地数据并重启'}
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
