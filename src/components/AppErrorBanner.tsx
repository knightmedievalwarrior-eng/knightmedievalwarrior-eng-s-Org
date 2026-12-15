import React, { useEffect, useState } from 'react';
import {
  AlertOctagon,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  RefreshCw,
  X,
} from 'lucide-react';
import type { AppError, AppErrorStage } from '../types/reconciliation';

interface AppErrorBannerProps {
  error: AppError;
  onRetry?: () => void;
  onDismiss?: () => void;
}

export const STAGE_LABELS: Record<AppErrorStage, string> = {
  parse: 'ขั้นตอนอ่านไฟล์ (Parse)',
  reconcile: 'ขั้นตอนประมวลผลกระทบยอด (Reconcile)',
  restore: 'ขั้นตอนกู้คืนข้อมูล (IndexedDB Restore)',
  persist: 'ขั้นตอนบันทึกข้อมูล (IndexedDB Persist)',
  guard: 'ตรวจสอบขนาดไฟล์/หน่วยความจำ (Guard)',
};

export function formatAppErrorForCopy(
  error: AppError,
  options?: { timestamp?: string; userAgent?: string }
): string {
  const timestamp = options?.timestamp ?? new Date().toISOString();
  const userAgent =
    options?.userAgent ??
    (typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown');

  const lines = [
    '=== PGR Error Report ===',
    `Time: ${timestamp}`,
    `Stage: ${STAGE_LABELS[error.stage]} (${error.stage})`,
  ];

  if (error.relatedTarget) {
    lines.push(`Target: ${error.relatedTarget}`);
  }
  if (typeof error.requestId === 'number') {
    lines.push(`Request ID: #${error.requestId}`);
  }

  lines.push(`Retryable: ${error.retryable ? 'yes' : 'no'}`);
  lines.push(`Message: ${error.message}`);

  if (error.technicalDetail) {
    lines.push(`Technical Detail:\n${error.technicalDetail}`);
  }

  lines.push(`Browser: ${userAgent}`);
  return lines.join('\n');
}

export async function copyTextWithFallback(text: string): Promise<boolean> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function'
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }

  if (typeof document === 'undefined' || !document.body) {
    return false;
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  textarea.style.left = '-9999px';
  document.body.appendChild(textarea);
  textarea.select();

  try {
    return typeof document.execCommand === 'function'
      ? document.execCommand('copy')
      : false;
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
  }
}

export const AppErrorBanner: React.FC<AppErrorBannerProps> = ({
  error,
  onRetry,
  onDismiss,
}) => {
  const [showDetails, setShowDetails] = useState(false);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>(
    'idle'
  );

  useEffect(() => {
    setCopyStatus('idle');
    setShowDetails(false);
  }, [error]);

  useEffect(() => {
    if (copyStatus === 'idle') return;
    const timer = window.setTimeout(() => setCopyStatus('idle'), 2500);
    return () => window.clearTimeout(timer);
  }, [copyStatus]);

  const handleCopyError = async () => {
    const formatted = formatAppErrorForCopy(error);
    const ok = await copyTextWithFallback(formatted);
    setCopyStatus(ok ? 'copied' : 'failed');
    if (!ok && error.technicalDetail) {
      setShowDetails(true);
    }
  };

  return (
    <div
      role="alert"
      aria-live="assertive"
      data-testid="app-error-banner"
      data-error-stage={error.stage}
      className="rounded-xl border border-red-300 bg-red-50 p-4 text-red-950"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <AlertOctagon
            className="mt-0.5 h-5 w-5 shrink-0 text-red-600"
            aria-hidden="true"
          />
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-red-800">
              <span>{STAGE_LABELS[error.stage]}</span>
              {error.relatedTarget && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-red-700">
                    {error.relatedTarget}
                  </span>
                </>
              )}
              {typeof error.requestId === 'number' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular text-red-700">
                    Request #{error.requestId}
                  </span>
                </>
              )}
            </div>

            <p className="text-sm font-medium text-red-950">{error.message}</p>

            {error.stage === 'guard' && (
              <p className="text-xs text-red-800">
                ระบบหยุดก่อนอ่านไฟล์ทั้งหมดเข้าหน่วยความจำเพื่อป้องกันแท็บเบราว์เซอร์ค้างหรือปิดตัวเอง — แนะนำให้แบ่งไฟล์เป็นช่วงสัปดาห์/เดือน หรือแยกตามแพลตฟอร์ม
              </p>
            )}

            {error.stage !== 'persist' && error.stage !== 'guard' && (
              <p className="text-xs text-red-800">
                ระบบได้ล้างผลลัพธ์เก่าออกแล้วเพื่อป้องกันข้อมูลค้างที่อาจไม่ตรงกับไฟล์ล่าสุด
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {error.retryable && onRetry && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-red-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-red-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>ลองใหม่อีกครั้ง</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleCopyError()}
                data-testid="copy-error-button"
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  copyStatus === 'copied'
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                    : 'border-red-300 bg-white text-red-800 hover:bg-red-100/60'
                }`}
              >
                {copyStatus === 'copied' ? (
                  <>
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>คัดลอกข้อมูล error แล้ว</span>
                  </>
                ) : copyStatus === 'failed' ? (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>คัดลอกไม่สำเร็จ (กรุณาคัดลอกเอง)</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>คัดลอกข้อมูล error</span>
                  </>
                )}
              </button>

              {error.technicalDetail && (
                <button
                  type="button"
                  onClick={() => setShowDetails((v) => !v)}
                  aria-expanded={showDetails}
                  className="inline-flex items-center gap-1 rounded-lg border border-red-300 bg-white px-2.5 py-1.5 text-xs font-medium text-red-800 hover:bg-red-100/60"
                >
                  <span>รายละเอียดทางเทคนิค</span>
                  {showDetails ? (
                    <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>
              )}
            </div>

            {showDetails && error.technicalDetail && (
              <pre className="mt-2 overflow-x-auto rounded-lg border border-red-200 bg-white/90 p-2.5 text-xs text-red-900 font-mono-tabular whitespace-pre-wrap break-words">
                {error.technicalDetail}
              </pre>
            )}
          </div>
        </div>

        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="ปิดข้อความแจ้งเตือนข้อผิดพลาด"
            className="shrink-0 rounded-lg p-1 text-red-700 hover:bg-red-100 hover:text-red-900"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
};
