import React, { useState } from 'react';
import {
  AlertOctagon,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  X,
} from 'lucide-react';
import type { AppError, AppErrorStage } from '../types/reconciliation';

interface AppErrorBannerProps {
  error: AppError;
  onRetry?: () => void;
  onDismiss?: () => void;
}

const STAGE_LABELS: Record<AppErrorStage, string> = {
  parse: 'ขั้นตอนอ่านไฟล์ (Parse)',
  reconcile: 'ขั้นตอนประมวลผลกระทบยอด (Reconcile)',
  restore: 'ขั้นตอนกู้คืนข้อมูล (IndexedDB Restore)',
  persist: 'ขั้นตอนบันทึกข้อมูล (IndexedDB Persist)',
  guard: 'ตรวจสอบขนาดไฟล์/หน่วยความจำ (Guard)',
};

export const AppErrorBanner: React.FC<AppErrorBannerProps> = ({
  error,
  onRetry,
  onDismiss,
}) => {
  const [showDetails, setShowDetails] = useState(false);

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
