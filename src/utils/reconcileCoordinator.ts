import type { AppError, ReconcileResult } from '../types/reconciliation';
import { WorkerCancelledError } from './workerClient';

export interface ReconcileCoordinatorState {
  isReconciling: boolean;
  reconcileResult: ReconcileResult | null;
  appError: AppError | null;
  activeRequestId: number | null;
  preserveNonReconcileError?: boolean;
  cancelled?: boolean;
}

export interface ReconcileCoordinatorOptions {
  onStateChange: (state: ReconcileCoordinatorState) => void;
  relatedTarget?: string;
}

function sanitizeErrorDetail(err: unknown): string {
  if (err && typeof err === 'object') {
    const maybeWorkerErr = err as {
      name?: unknown;
      message?: unknown;
      detail?: unknown;
    };
    const parts: string[] = [];
    if (typeof maybeWorkerErr.name === 'string' && maybeWorkerErr.name) {
      parts.push(maybeWorkerErr.name);
    }
    if (typeof maybeWorkerErr.message === 'string' && maybeWorkerErr.message) {
      parts.push(maybeWorkerErr.message);
    }
    if (typeof maybeWorkerErr.detail === 'string' && maybeWorkerErr.detail) {
      parts.push(maybeWorkerErr.detail);
    }
    if (parts.length > 0) {
      return parts.join(' — ').slice(0, 400);
    }
  }
  return String(err ?? 'Unknown error').slice(0, 400);
}

function isCancelledError(err: unknown): boolean {
  if (err instanceof WorkerCancelledError) return true;
  if (err && typeof err === 'object') {
    const e = err as { name?: unknown };
    return e.name === 'WorkerCancelledError' || e.name === 'AbortError';
  }
  return false;
}

/**
 * Coordinates async reconciliation requests so:
 * 1. Starting a new request clears prior errors and invalidates stale results.
 * 2. Out-of-order completion of an older request never overwrites a newer request's result.
 * 3. If the latest request fails, stale results are cleared and an AppError is surfaced.
 * 4. If an older request fails after a newer request has started, it is ignored cleanly.
 * 5. User cancellations reset state cleanly without surfacing an error banner.
 */
export function createReconcileCoordinator(options: ReconcileCoordinatorOptions) {
  let latestRequestId = 0;

  const invalidate = (clearAllErrors = false, cancelled = false) => {
    latestRequestId += 1;
    options.onStateChange({
      isReconciling: false,
      reconcileResult: null,
      appError: null,
      activeRequestId: null,
      preserveNonReconcileError: !clearAllErrors,
      cancelled,
    });
  };

  const run = async (
    executor: () => Promise<ReconcileResult>,
    relatedTargetOverride?: string
  ): Promise<{ requestId: number; status: 'applied' | 'stale' | 'error' | 'cancelled' }> => {
    const requestId = ++latestRequestId;

    options.onStateChange({
      isReconciling: true,
      reconcileResult: null,
      appError: null,
      activeRequestId: requestId,
    });

    try {
      const result = await executor();
      if (latestRequestId !== requestId) {
        return { requestId, status: 'stale' };
      }

      options.onStateChange({
        isReconciling: false,
        reconcileResult: result,
        appError: null,
        activeRequestId: requestId,
      });
      return { requestId, status: 'applied' };
    } catch (err) {
      if (latestRequestId !== requestId) {
        return { requestId, status: 'stale' };
      }

      if (isCancelledError(err)) {
        options.onStateChange({
          isReconciling: false,
          reconcileResult: null,
          appError: null,
          activeRequestId: null,
          preserveNonReconcileError: true,
          cancelled: true,
        });
        return { requestId, status: 'cancelled' };
      }

      const detail = sanitizeErrorDetail(err);
      const userMessage =
        err instanceof Error && err.message.trim()
          ? `ไม่สามารถกระทบยอดได้: ${err.message.trim()}`
          : 'ไม่สามารถกระทบยอดได้เนื่องจากเกิดข้อผิดพลาดระหว่างประมวลผล';

      options.onStateChange({
        isReconciling: false,
        reconcileResult: null,
        appError: {
          stage: 'reconcile',
          message: userMessage,
          retryable: true,
          requestId,
          relatedTarget:
            relatedTargetOverride ??
            options.relatedTarget ??
            'ขั้นตอน: ประมวลผลกระทบยอด (Web Worker)',
          technicalDetail: detail,
        },
        activeRequestId: requestId,
      });
      return { requestId, status: 'error' };
    }
  };

  return {
    run,
    invalidate,
    getLatestRequestId: () => latestRequestId,
  };
}
