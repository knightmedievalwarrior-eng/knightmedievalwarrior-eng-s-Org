import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEMO_ORDER_CSV, DEMO_PAYOUT_CSV } from '../../data/demoDataset';
import type { ParsedCsv } from '../../types/reconciliation';
import type { WorkerRequest, WorkerResponse } from '../../workers/reconcile.worker';
import { parseCsvText } from '../csvParser';
import { clearAllLocalDataWithResult } from '../indexedDbStorage';
import {
  assessDatasetScale,
  FILE_SIZE_GUARD_LIMITS,
  ROW_COUNT_GUARD_LIMITS,
  validateFilesBeforeRead,
} from '../memoryGuards';
import {
  createReconcileCoordinator,
  type ReconcileCoordinatorState,
} from '../reconcileCoordinator';
import { autoDetectMapping, reconcileData } from '../reconcileEngine';
import {
  cancelActiveWorkerRequests,
  reconcileInWorker,
  resetWorkerClientForTests,
  scanFilesInWorker,
  setWorkerFactoryForTests,
  WorkerCancelledError,
  type WorkerLike,
} from '../workerClient';

class ProgressCancelMockWorker implements WorkerLike {
  onmessage: ((event: MessageEvent<WorkerResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  terminated = false;
  onPostMessage?: (msg: WorkerRequest, worker: ProgressCancelMockWorker) => void;

  postMessage(message: WorkerRequest): void {
    this.onPostMessage?.(message, this);
  }

  emitMessage(data: WorkerResponse): void {
    this.onmessage?.({ data } as MessageEvent<WorkerResponse>);
  }

  terminate(): void {
    this.terminated = true;
  }
}

function makeFakeParsedCsv(rowCount: number, fileSize = 1024): ParsedCsv {
  return {
    fileName: `synthetic_${rowCount}.csv`,
    fileSize,
    delimiter: ',',
    headers: ['Order ID', 'Total Amount'],
    rows: Array.from({ length: rowCount }, (_, i) => ({
      rowNumber: i + 2,
      data: { 'Order ID': `ORD-${i}`, 'Total Amount': '100.00' },
    })),
    parseWarnings: [],
  };
}

describe('Step 9 & 10: Memory guards, stage progress, cancel request & full IndexedDB clear', () => {
  afterEach(() => {
    setWorkerFactoryForTests(null);
    resetWorkerClientForTests();
    vi.unstubAllGlobals();
  });

  it('rejects oversized CSV/XLSX files BEFORE calling file.arrayBuffer()', async () => {
    const arrayBufferSpy = vi.fn(async () => new ArrayBuffer(10));
    const oversizedCsv = {
      name: 'huge_orders.csv',
      size: FILE_SIZE_GUARD_LIMITS.csvMaxBytes + 1,
      arrayBuffer: arrayBufferSpy,
    } as unknown as File;

    await expect(scanFilesInWorker([oversizedCsv], 'order')).rejects.toThrow(
      /เกินขีดจำกัดที่ปลอดภัย/
    );
    expect(arrayBufferSpy).not.toHaveBeenCalled();

    const oversizedXlsx = {
      name: 'huge_payout.xlsx',
      size: FILE_SIZE_GUARD_LIMITS.xlsxMaxBytes + 1,
      arrayBuffer: arrayBufferSpy,
    } as unknown as File;

    await expect(scanFilesInWorker([oversizedXlsx], 'payout')).rejects.toThrow(
      /Excel \.xlsx\/\.xls/
    );
    expect(arrayBufferSpy).not.toHaveBeenCalled();
  });

  it('enforces cumulative session byte budget and surfaces soft size warnings', () => {
    const guardWarn = validateFilesBeforeRead([
      { name: 'medium.csv', size: FILE_SIZE_GUARD_LIMITS.csvWarningBytes + 1024 },
    ]);
    expect(guardWarn.ok).toBe(true);
    expect(guardWarn.warnings).toHaveLength(1);

    const guardOverTotal = validateFilesBeforeRead(
      [{ name: 'next.csv', size: 12 * 1024 * 1024 }],
      [{ name: 'already.csv', size: 19 * 1024 * 1024 }]
    );
    expect(guardOverTotal.ok).toBe(false);
    expect(guardOverTotal.errorMessage).toContain('เกินขีดจำกัดรวม');
    expect(guardOverTotal.recommendation).toBeTruthy();
  });

  it('assesses dataset row thresholds (normal, warning + skip IndexedDB, blocked)', () => {
    const normal = assessDatasetScale(
      [makeFakeParsedCsv(5_000)],
      [makeFakeParsedCsv(5_000)],
      []
    );
    expect(normal.level).toBe('normal');
    expect(normal.skipIndexedDbSession).toBe(false);

    const warnKeepIdb = assessDatasetScale(
      [makeFakeParsedCsv(26_000)],
      [makeFakeParsedCsv(26_000)],
      []
    );
    expect(warnKeepIdb.level).toBe('warning');
    expect(warnKeepIdb.skipIndexedDbSession).toBe(false);

    const warnSkipIdb = assessDatasetScale(
      [makeFakeParsedCsv(35_000)],
      [makeFakeParsedCsv(35_000)],
      []
    );
    expect(warnSkipIdb.level).toBe('warning');
    expect(warnSkipIdb.skipIndexedDbSession).toBe(true);

    const blocked = assessDatasetScale(
      [makeFakeParsedCsv(ROW_COUNT_GUARD_LIMITS.maxTotalRows / 2 + 1)],
      [makeFakeParsedCsv(ROW_COUNT_GUARD_LIMITS.maxTotalRows / 2 + 1)],
      []
    );
    expect(blocked.level).toBe('blocked');
    expect(blocked.skipIndexedDbSession).toBe(true);
    expect(blocked.recommendation).toContain('แบ่งไฟล์');
  });

  it('forwards worker PROGRESS events and terminates worker cleanly when cancelled via AbortSignal', async () => {
    const orderCsv = parseCsvText(DEMO_ORDER_CSV, 'orders.csv', 1000, 'order');
    const payoutCsv = parseCsvText(DEMO_PAYOUT_CSV, 'payouts.csv', 1000, 'payout');
    const mapping = autoDetectMapping(orderCsv, payoutCsv);
    const expected = reconcileData(orderCsv, payoutCsv, mapping, 1, null);

    const progressStages: string[] = [];
    const workers: ProgressCancelMockWorker[] = [];

    setWorkerFactoryForTests(() => {
      const w = new ProgressCancelMockWorker();
      workers.push(w);
      w.onPostMessage = (msg) => {
        if (workers.length === 1) {
          w.emitMessage({
            type: 'PROGRESS',
            requestId: msg.requestId,
            stage: 'reconcile',
            detail: 'processing...',
            percent: 40,
          });
          // Intentionally stay pending until aborted
        } else {
          w.emitMessage({
            type: 'PROGRESS',
            requestId: msg.requestId,
            stage: 'reconcile',
            percent: 90,
          });
          w.emitMessage({
            type: 'RECONCILE_RESULT',
            requestId: msg.requestId,
            result: expected,
          });
        }
      };
      return w;
    });

    const controller = new AbortController();
    const coordinatorHolder: { current: ReconcileCoordinatorState | null } = {
      current: null,
    };
    const coordinator = createReconcileCoordinator({
      onStateChange: (s) => {
        coordinatorHolder.current = s;
      },
    });

    const runPromise = coordinator.run(() =>
      reconcileInWorker(orderCsv, payoutCsv, mapping, 1, null, {
        signal: controller.signal,
        onProgress: (ev) => progressStages.push(ev.stage),
      })
    );

    expect(progressStages).toEqual(['reconcile']);
    controller.abort();

    const outcome = await runPromise;
    expect(outcome.status).toBe('cancelled');
    expect(workers[0].terminated).toBe(true);
    expect(coordinatorHolder.current?.isReconciling).toBe(false);
    expect(coordinatorHolder.current?.appError).toBeNull();

    // Next request respawns fresh worker and completes normally
    const nextResult = await reconcileInWorker(orderCsv, payoutCsv, mapping, 1, null, {
      onProgress: (ev) => progressStages.push(ev.stage),
    });
    expect(nextResult.summary.totalRecords).toBe(expected.summary.totalRecords);
    expect(workers).toHaveLength(2);
  });

  it('cancelActiveWorkerRequests terminates active worker with WorkerCancelledError', async () => {
    const orderCsv = parseCsvText(DEMO_ORDER_CSV, 'orders.csv', 1000, 'order');
    const payoutCsv = parseCsvText(DEMO_PAYOUT_CSV, 'payouts.csv', 1000, 'payout');
    const mapping = autoDetectMapping(orderCsv, payoutCsv);
    const created: ProgressCancelMockWorker[] = [];

    setWorkerFactoryForTests(() => {
      const w = new ProgressCancelMockWorker();
      created.push(w);
      return w;
    });

    const pending = reconcileInWorker(orderCsv, payoutCsv, mapping, 1, null);
    cancelActiveWorkerRequests('Manual cancel');
    await expect(pending).rejects.toBeInstanceOf(WorkerCancelledError);
    expect(created[0].terminated).toBe(true);
  });

  it('clearAllLocalDataWithResult clears both sessions and recipes stores in IndexedDB', async () => {
    const clearedStores: string[] = [];

    vi.stubGlobal('indexedDB', {
      open: () => {
        const req: Record<string, unknown> = {};
        const fakeDb = {
          objectStoreNames: { contains: () => true },
          close: vi.fn(),
          transaction: (_stores: string[]) => {
            const tx: Record<string, unknown> = {
              objectStore: (name: string) => ({
                clear: () => {
                  clearedStores.push(name);
                  if (clearedStores.length === 2) {
                    queueMicrotask(() => {
                      if (typeof tx.oncomplete === 'function') {
                        (tx.oncomplete as () => void)();
                      }
                    });
                  }
                },
              }),
            };
            return tx;
          },
        };
        req.result = fakeDb;
        queueMicrotask(() => {
          if (typeof req.onsuccess === 'function') {
            (req.onsuccess as () => void)();
          }
        });
        return req;
      },
    });

    const res = await clearAllLocalDataWithResult();
    expect(res.ok).toBe(true);
    expect(clearedStores.sort()).toEqual(['recipes', 'sessions']);
  });
});
