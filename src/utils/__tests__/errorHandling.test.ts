import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  copyTextWithFallback,
  formatAppErrorForCopy,
} from '../../components/AppErrorBanner';
import { AppErrorBoundary } from '../../components/AppErrorBoundary';
import { DEMO_ORDER_CSV, DEMO_PAYOUT_CSV } from '../../data/demoDataset';
import type { WorkerRequest, WorkerResponse } from '../../workers/reconcile.worker';
import { parseCsvText } from '../csvParser';
import {
  listRecipesWithResult,
  loadSessionWithResult,
  saveRecipeWithResult,
  saveSessionWithResult,
} from '../indexedDbStorage';
import {
  createReconcileCoordinator,
  type ReconcileCoordinatorState,
} from '../reconcileCoordinator';
import { autoDetectMapping, reconcileData } from '../reconcileEngine';
import {
  parseFilesInWorker,
  reconcileInWorker,
  resetWorkerClientForTests,
  setWorkerFactoryForTests,
  type WorkerLike,
  WorkerRequestError,
} from '../workerClient';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

class MockWorker implements WorkerLike {
  onmessage: ((event: MessageEvent<WorkerResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  terminated = false;
  postedMessages: WorkerRequest[] = [];
  onPostMessage?: (msg: WorkerRequest, worker: MockWorker) => void;

  postMessage(message: WorkerRequest): void {
    this.postedMessages.push(message);
    this.onPostMessage?.(message, this);
  }

  emitMessage(data: WorkerResponse): void {
    this.onmessage?.({ data } as MessageEvent<WorkerResponse>);
  }

  emitError(message = 'Simulated worker crash'): void {
    this.onerror?.({ message } as unknown as ErrorEvent);
  }

  emitMessageError(): void {
    this.onmessageerror?.({} as MessageEvent);
  }

  terminate(): void {
    this.terminated = true;
  }
}

function buildDemoInputs() {
  const orderCsv = parseCsvText(DEMO_ORDER_CSV, 'orders.csv', 1000, 'order');
  const payoutCsv = parseCsvText(DEMO_PAYOUT_CSV, 'payouts.csv', 1000, 'payout');
  const mapping = autoDetectMapping(orderCsv, payoutCsv);
  return { orderCsv, payoutCsv, mapping };
}

describe('Step 2: Error handling, worker failures, stale results & IndexedDB failures', () => {
  afterEach(() => {
    setWorkerFactoryForTests(null);
    resetWorkerClientForTests();
    vi.unstubAllGlobals();
  });

  it('rejects cleanly when worker returns an ERROR message and succeeds on retry', async () => {
    let attempt = 0;
    const { orderCsv, payoutCsv, mapping } = buildDemoInputs();
    const expectedResult = reconcileData(orderCsv, payoutCsv, mapping, 1, null);

    setWorkerFactoryForTests(() => {
      const worker = new MockWorker();
      worker.onPostMessage = (msg) => {
        attempt += 1;
        if (attempt === 1) {
          worker.emitMessage({
            type: 'ERROR',
            requestId: msg.requestId,
            message: 'คอลัมน์หรือข้อมูลเกิดข้อผิดพลาดใน Worker',
            detail: 'RangeError: simulated worker error',
          });
        } else {
          worker.emitMessage({
            type: 'RECONCILE_RESULT',
            requestId: msg.requestId,
            result: expectedResult,
          });
        }
      };
      return worker;
    });

    await expect(
      reconcileInWorker(orderCsv, payoutCsv, mapping, 1, null)
    ).rejects.toThrow('คอลัมน์หรือข้อมูลเกิดข้อผิดพลาดใน Worker');

    const retried = await reconcileInWorker(orderCsv, payoutCsv, mapping, 1, null);
    expect(retried.summary.totalRecords).toBe(expectedResult.summary.totalRecords);
  });

  it('rejects all pending requests and respawns a fresh worker after worker onerror crash', async () => {
    const workers: MockWorker[] = [];
    const { orderCsv, payoutCsv, mapping } = buildDemoInputs();
    const expectedResult = reconcileData(orderCsv, payoutCsv, mapping, 1, null);

    setWorkerFactoryForTests(() => {
      const w = new MockWorker();
      workers.push(w);
      w.onPostMessage = (msg) => {
        if (workers.length === 1) {
          w.emitError('Out of memory');
        } else {
          w.emitMessage({
            type: 'RECONCILE_RESULT',
            requestId: msg.requestId,
            result: expectedResult,
          });
        }
      };
      return w;
    });

    await expect(
      reconcileInWorker(orderCsv, payoutCsv, mapping, 1, null)
    ).rejects.toThrow(/Out of memory/);
    expect(workers[0].terminated).toBe(true);

    // Next retry creates a new worker instance and resolves cleanly
    const res = await reconcileInWorker(orderCsv, payoutCsv, mapping, 1, null);
    expect(workers).toHaveLength(2);
    expect(res.summary.totalRecords).toBe(expectedResult.summary.totalRecords);
  });

  it('rejects cleanly on worker onmessageerror and synchronous postMessage throw', async () => {
    const { orderCsv, payoutCsv, mapping } = buildDemoInputs();

    setWorkerFactoryForTests(() => {
      const w = new MockWorker();
      w.onPostMessage = () => {
        w.emitMessageError();
      };
      return w;
    });

    await expect(
      reconcileInWorker(orderCsv, payoutCsv, mapping, 1, null)
    ).rejects.toBeInstanceOf(WorkerRequestError);

    setWorkerFactoryForTests(() => {
      const w = new MockWorker();
      w.postMessage = () => {
        throw new Error('DataCloneError: buffer already detached');
      };
      return w;
    });

    const fakeFile = {
      name: 'bad.csv',
      size: 10,
      arrayBuffer: async () => new ArrayBuffer(10),
    } as unknown as File;

    await expect(parseFilesInWorker([fakeFile], 'order')).rejects.toThrow(
      'ไม่สามารถส่งไฟล์เข้า Web Worker ได้'
    );
  });

  it('prevents stale Request A from overwriting Request B when B finishes first', async () => {
    const { orderCsv, payoutCsv, mapping } = buildDemoInputs();
    const resultA = reconcileData(orderCsv, payoutCsv, mapping, 0, null);
    const resultB = reconcileData(orderCsv, payoutCsv, mapping, 100, null);

    const holder: { current: ReconcileCoordinatorState | null } = { current: null };
    const coordinator = createReconcileCoordinator({
      onStateChange: (s) => {
        holder.current = s;
      },
    });

    const deferredA = createDeferred<typeof resultA>();
    const deferredB = createDeferred<typeof resultB>();

    const promiseA = coordinator.run(() => deferredA.promise, 'request-A');
    expect(holder.current?.isReconciling).toBe(true);

    const promiseB = coordinator.run(() => deferredB.promise, 'request-B');

    // Request B resolves first and is displayed
    deferredB.resolve(resultB);
    const outcomeB = await promiseB;
    expect(outcomeB.status).toBe('applied');
    expect(holder.current?.isReconciling).toBe(false);
    expect(holder.current?.reconcileResult).toBe(resultB);
    expect(holder.current?.appError).toBeNull();

    // Request A resolves later — MUST NOT overwrite Result B
    deferredA.resolve(resultA);
    const outcomeA = await promiseA;
    expect(outcomeA.status).toBe('stale');
    expect(holder.current?.reconcileResult).toBe(resultB);
    expect(holder.current?.isReconciling).toBe(false);
  });

  it('clears previous Result A when Request B fails so stale Result A is never shown as current', async () => {
    const { orderCsv, payoutCsv, mapping } = buildDemoInputs();
    const resultA = reconcileData(orderCsv, payoutCsv, mapping, 0, null);

    const holder: { current: ReconcileCoordinatorState | null } = { current: null };
    const coordinator = createReconcileCoordinator({
      onStateChange: (s) => {
        holder.current = s;
      },
    });

    // Request A succeeds first
    await coordinator.run(async () => resultA, 'orders_v1.csv');
    expect(holder.current?.reconcileResult).toBe(resultA);
    expect(holder.current?.appError).toBeNull();

    // Request B starts and rejects
    const deferredB = createDeferred<typeof resultA>();
    const promiseB = coordinator.run(() => deferredB.promise, 'orders_v2.csv');
    // Immediately on starting Request B, stale Result A is cleared
    expect(holder.current?.reconcileResult).toBeNull();
    expect(holder.current?.isReconciling).toBe(true);

    deferredB.reject(new Error('Worker timeout'));
    const outcomeB = await promiseB;

    expect(outcomeB.status).toBe('error');
    expect(holder.current?.isReconciling).toBe(false);
    expect(holder.current?.reconcileResult).toBeNull();
    expect(holder.current?.appError).toMatchObject({
      stage: 'reconcile',
      retryable: true,
      relatedTarget: 'orders_v2.csv',
    });
    expect(holder.current?.appError?.message).toContain('Worker timeout');
  });

  it('ignores late error from stale Request A after Request B has already succeeded', async () => {
    const { orderCsv, payoutCsv, mapping } = buildDemoInputs();
    const resultB = reconcileData(orderCsv, payoutCsv, mapping, 1, null);

    const holder: { current: ReconcileCoordinatorState | null } = { current: null };
    const coordinator = createReconcileCoordinator({
      onStateChange: (s) => {
        holder.current = s;
      },
    });

    const deferredA = createDeferred<typeof resultB>();
    const deferredB = createDeferred<typeof resultB>();

    const promiseA = coordinator.run(() => deferredA.promise, 'request-A');
    const promiseB = coordinator.run(() => deferredB.promise, 'request-B');

    deferredB.resolve(resultB);
    await promiseB;
    expect(holder.current?.reconcileResult).toBe(resultB);
    expect(holder.current?.appError).toBeNull();

    // Stale Request A fails afterwards — must NOT clear Result B or show error
    deferredA.reject(new Error('Late A failure'));
    const outcomeA = await promiseA;
    expect(outcomeA.status).toBe('stale');
    expect(holder.current?.reconcileResult).toBe(resultB);
    expect(holder.current?.appError).toBeNull();
  });

  it('surfaces IndexedDB open/transaction failures explicitly instead of silently returning ok', async () => {
    // 1. Simulate open blocked / failed
    vi.stubGlobal('indexedDB', {
      open: () => {
        const req: Record<string, unknown> = {
          error: { name: 'SecurityError', message: 'IndexedDB access denied' },
        };
        queueMicrotask(() => {
          if (typeof req.onerror === 'function') {
            (req.onerror as () => void)();
          }
        });
        return req;
      },
    });

    const loadRes = await loadSessionWithResult();
    expect(loadRes.ok).toBe(false);
    expect(loadRes.unavailable).toBeFalsy();
    expect(loadRes.error).toContain('IndexedDB access denied');

    const recipesRes = await listRecipesWithResult();
    expect(recipesRes.ok).toBe(false);
    expect(recipesRes.error).toContain('IndexedDB access denied');

    // 2. Simulate transaction abort (QuotaExceededError) on save
    vi.stubGlobal('indexedDB', {
      open: () => {
        const req: Record<string, unknown> = {};
        const fakeDb = {
          objectStoreNames: { contains: () => true },
          close: vi.fn(),
          transaction: () => {
            const tx: Record<string, unknown> = {
              error: { name: 'QuotaExceededError', message: 'Storage quota exceeded' },
              objectStore: () => ({
                put: () => {
                  queueMicrotask(() => {
                    if (typeof tx.onabort === 'function') {
                      (tx.onabort as () => void)();
                    }
                  });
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

    const saveRes = await saveSessionWithResult({
      orderFiles: [],
      payoutFiles: [],
      bankFiles: [],
      mapping: buildDemoInputs().mapping,
      toleranceSatang: 1,
      activeRecipeId: null,
    });
    expect(saveRes.ok).toBe(false);
    expect(saveRes.error).toContain('QuotaExceededError');

    const saveRecipeRes = await saveRecipeWithResult({
      id: 'rcp_1',
      name: 'Test',
      mapping: buildDemoInputs().mapping,
      toleranceSatang: 1,
      schemaSignature: { orderHeaders: [], payoutHeaders: [], bankHeaders: [] },
      createdAt: 1,
      updatedAt: 1,
    });
    expect(saveRecipeRes.ok).toBe(false);
    expect(saveRecipeRes.error).toContain('QuotaExceededError');
  });

  it('AppErrorBoundary captures render errors cleanly without wiping source files automatically', () => {
    const derived = AppErrorBoundary.getDerivedStateFromError(
      new TypeError('Cannot read properties of undefined')
    );
    expect(derived).toEqual({
      hasError: true,
      errorName: 'TypeError',
      errorMessage: 'Cannot read properties of undefined',
    });
  });

  it('formats AppError details safely for copy-to-clipboard feedback', () => {
    const formatted = formatAppErrorForCopy(
      {
        stage: 'reconcile',
        message: 'ประมวลผลกระทบยอดล้มเหลว',
        technicalDetail: 'RangeError: out of memory',
        relatedTarget: 'orders_dec.csv',
        requestId: 7,
        retryable: true,
      },
      {
        timestamp: '2026-12-15T06:55:00.000Z',
        userAgent: 'TestAgent/1.0',
      }
    );

    expect(formatted).toContain('=== PGR Error Report ===');
    expect(formatted).toContain('Time: 2026-12-15T06:55:00.000Z');
    expect(formatted).toContain('(reconcile)');
    expect(formatted).toContain('Target: orders_dec.csv');
    expect(formatted).toContain('Request ID: #7');
    expect(formatted).toContain('Retryable: yes');
    expect(formatted).toContain('Message: ประมวลผลกระทบยอดล้มเหลว');
    expect(formatted).toContain('RangeError: out of memory');
    expect(formatted).toContain('Browser: TestAgent/1.0');
  });

  it('copies formatted error via navigator.clipboard and returns false cleanly when unavailable', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    const copied = await copyTextWithFallback('PGR Error Report');
    expect(copied).toBe(true);
    expect(writeText).toHaveBeenCalledWith('PGR Error Report');

    // When clipboard API rejects and DOM document is unavailable (node env)
    vi.stubGlobal('navigator', {
      clipboard: {
        writeText: vi.fn().mockRejectedValue(new Error('Permission denied')),
      },
    });
    const failed = await copyTextWithFallback('PGR Error Report');
    expect(failed).toBe(false);
  });
});
