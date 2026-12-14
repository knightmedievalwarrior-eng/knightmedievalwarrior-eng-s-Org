import React from 'react';
import { AlertTriangle, RefreshCw, RotateCcw } from 'lucide-react';
import { clearSessionWithResult } from '../utils/indexedDbStorage';

interface AppErrorBoundaryProps {
  children: React.ReactNode;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  errorName: string;
  errorMessage: string;
  isClearingSession: boolean;
  clearStatusMessage: string | null;
}

export class AppErrorBoundary extends React.Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  constructor(props: AppErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorName: '',
      errorMessage: '',
      isClearingSession: false,
      clearStatusMessage: null,
    };
  }

  static getDerivedStateFromError(error: Error): Partial<AppErrorBoundaryState> {
    return {
      hasError: true,
      errorName: error?.name || 'Error',
      errorMessage:
        error?.message || 'เกิดข้อผิดพลาดระหว่างการแสดงผลหน้าเว็บ',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[AppErrorBoundary] Uncaught render error:', {
      name: error?.name,
      message: error?.message,
      componentStack: info?.componentStack,
    });
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleTryRecoverRender = () => {
    this.setState({
      hasError: false,
      errorName: '',
      errorMessage: '',
      clearStatusMessage: null,
    });
  };

  private handleClearSessionAndReload = async () => {
    this.setState({ isClearingSession: true, clearStatusMessage: null });
    const res = await clearSessionWithResult();
    if (!res.ok && !res.unavailable) {
      this.setState({
        isClearingSession: false,
        clearStatusMessage:
          res.error || 'ไม่สามารถล้าง Session ใน IndexedDB ได้',
      });
      return;
    }
    window.location.reload();
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-slate-50 px-4 py-12 text-slate-900">
        <div
          role="alert"
          className="mx-auto max-w-xl rounded-xl border border-red-300 bg-white p-6 shadow-sm"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle
              className="mt-0.5 h-6 w-6 shrink-0 text-red-600"
              aria-hidden="true"
            />
            <div className="min-w-0 space-y-2">
              <h1 className="text-lg font-bold text-slate-900">
                เกิดข้อผิดพลาดระหว่างการแสดงผล
              </h1>
              <p className="text-sm text-slate-600">
                ระบบหยุดการแสดงผลส่วนที่มีปัญหาเพื่อป้องกันหน้าจอค้างหรือแสดงผลผิดพลาด
                ไฟล์ต้นฉบับและข้อมูลที่บันทึกไว้ในเบราว์เซอร์ของคุณ{' '}
                <strong className="font-semibold text-slate-900">
                  ไม่ถูกลบโดยอัตโนมัติ
                </strong>
              </p>

              <div className="flex flex-wrap items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={this.handleReload}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-800"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>โหลดหน้าใหม่</span>
                </button>

                <button
                  type="button"
                  onClick={this.handleTryRecoverRender}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <span>ลองแสดงผลอีกครั้ง</span>
                </button>

                <button
                  type="button"
                  onClick={() => void this.handleClearSessionAndReload()}
                  disabled={this.state.isClearingSession}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-800 hover:bg-red-100 disabled:opacity-60"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {this.state.isClearingSession
                      ? 'กำลังล้าง Session...'
                      : 'ล้าง Session ที่ค้างแล้วโหลดใหม่'}
                  </span>
                </button>
              </div>

              {this.state.clearStatusMessage && (
                <p className="text-xs font-medium text-red-700">
                  {this.state.clearStatusMessage}
                </p>
              )}

              <details className="pt-2 text-xs text-slate-500">
                <summary className="cursor-pointer font-medium text-slate-700">
                  รายละเอียดทางเทคนิค
                </summary>
                <pre className="mt-2 overflow-x-auto rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-slate-700 font-mono-tabular whitespace-pre-wrap break-words">
                  {this.state.errorName}: {this.state.errorMessage}
                </pre>
              </details>
            </div>
          </div>
        </div>
      </div>
    );
  }
}
