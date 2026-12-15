import type {
  BreakdownFieldKey,
  ColumnMapping,
  MappingRecipe,
  PersistedSession,
  SchemaDriftMissingCol,
  SchemaDriftReport,
} from '../types/reconciliation';
import { BREAKDOWN_LABELS } from './reconcileEngine';

const DB_NAME = 'pgr_reconcile_db';
const DB_VERSION = 1;
const STORE_SESSIONS = 'sessions';
const STORE_RECIPES = 'recipes';

export interface StorageResult<T> {
  ok: boolean;
  data?: T;
  error?: string;
  unavailable?: boolean;
}

interface OpenDbResult {
  db: IDBDatabase | null;
  error?: string;
  unavailable?: boolean;
}

function formatIdbError(err: unknown, fallback: string): string {
  if (err && typeof err === 'object') {
    const domErr = err as { name?: unknown; message?: unknown };
    if (typeof domErr.name === 'string' && typeof domErr.message === 'string') {
      return `${domErr.name}: ${domErr.message}`;
    }
    if (typeof domErr.message === 'string') {
      return domErr.message;
    }
  }
  return fallback;
}

function openDbWithStatus(): Promise<OpenDbResult> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve({ db: null, unavailable: true });
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_SESSIONS)) {
          db.createObjectStore(STORE_SESSIONS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_RECIPES)) {
          db.createObjectStore(STORE_RECIPES, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve({ db: req.result });
      req.onerror = () =>
        resolve({
          db: null,
          error: formatIdbError(req.error, 'ไม่สามารถเปิด IndexedDB ได้'),
        });
      req.onblocked = () =>
        resolve({
          db: null,
          error: 'IndexedDB ถูกบล็อกโดยแท็บอื่นที่กำลังเปิดอยู่',
        });
    } catch (err) {
      resolve({
        db: null,
        error: formatIdbError(err, 'เกิดข้อผิดพลาดขณะเปิด IndexedDB'),
      });
    }
  });
}

export async function saveSessionWithResult(
  session: Omit<PersistedSession, 'id' | 'updatedAt'>
): Promise<StorageResult<void>> {
  const { db, error, unavailable } = await openDbWithStatus();
  if (!db) return { ok: false, error, unavailable };

  return new Promise((resolve) => {
    let settled = false;
    const finish = (res: StorageResult<void>) => {
      if (settled) return;
      settled = true;
      try {
        db.close();
      } catch {
        // ignore close error
      }
      resolve(res);
    };

    try {
      const tx = db.transaction(STORE_SESSIONS, 'readwrite');
      const store = tx.objectStore(STORE_SESSIONS);
      const payload: PersistedSession = {
        ...session,
        id: 'current_session',
        updatedAt: Date.now(),
      };
      store.put(payload);
      tx.oncomplete = () => finish({ ok: true });
      tx.onerror = () =>
        finish({
          ok: false,
          error: formatIdbError(tx.error, 'บันทึก Session ลง IndexedDB ไม่สำเร็จ'),
        });
      tx.onabort = () =>
        finish({
          ok: false,
          error: formatIdbError(
            tx.error,
            'การบันทึก Session ลง IndexedDB ถูกยกเลิก (พื้นที่จัดเก็บอาจเต็ม)'
          ),
        });
    } catch (err) {
      finish({
        ok: false,
        error: formatIdbError(err, 'เกิดข้อผิดพลาดขณะบันทึก Session'),
      });
    }
  });
}

export async function saveSessionToIndexedDb(
  session: Omit<PersistedSession, 'id' | 'updatedAt'>
): Promise<boolean> {
  const res = await saveSessionWithResult(session);
  return res.ok;
}

export async function loadSessionWithResult(): Promise<
  StorageResult<PersistedSession | null>
> {
  const { db, error, unavailable } = await openDbWithStatus();
  if (!db) return { ok: false, data: null, error, unavailable };

  return new Promise((resolve) => {
    let settled = false;
    const finish = (res: StorageResult<PersistedSession | null>) => {
      if (settled) return;
      settled = true;
      try {
        db.close();
      } catch {
        // ignore
      }
      resolve(res);
    };

    try {
      const tx = db.transaction(STORE_SESSIONS, 'readonly');
      const store = tx.objectStore(STORE_SESSIONS);
      const req = store.get('current_session');
      req.onsuccess = () => {
        const raw = req.result as PersistedSession | undefined;
        if (raw && (typeof raw !== 'object' || !Array.isArray(raw.orderFiles))) {
          finish({
            ok: false,
            data: null,
            error: 'ข้อมูล Session ที่บันทึกไว้ใน IndexedDB เสียหายหรือไม่ตรงรูปแบบ',
          });
          return;
        }
        finish({ ok: true, data: raw ?? null });
      };
      req.onerror = () =>
        finish({
          ok: false,
          data: null,
          error: formatIdbError(req.error, 'อ่าน Session จาก IndexedDB ไม่สำเร็จ'),
        });
      tx.onabort = () =>
        finish({
          ok: false,
          data: null,
          error: formatIdbError(tx.error, 'การอ่าน Session จาก IndexedDB ถูกยกเลิก'),
        });
    } catch (err) {
      finish({
        ok: false,
        data: null,
        error: formatIdbError(err, 'เกิดข้อผิดพลาดขณะโหลด Session'),
      });
    }
  });
}

export async function loadSessionFromIndexedDb(): Promise<PersistedSession | null> {
  const res = await loadSessionWithResult();
  return res.data ?? null;
}

export async function clearSessionWithResult(): Promise<StorageResult<void>> {
  const { db, error, unavailable } = await openDbWithStatus();
  if (!db) return { ok: false, error, unavailable };

  return new Promise((resolve) => {
    let settled = false;
    const finish = (res: StorageResult<void>) => {
      if (settled) return;
      settled = true;
      try {
        db.close();
      } catch {
        // ignore
      }
      resolve(res);
    };

    try {
      const tx = db.transaction(STORE_SESSIONS, 'readwrite');
      tx.objectStore(STORE_SESSIONS).delete('current_session');
      tx.oncomplete = () => finish({ ok: true });
      tx.onerror = () =>
        finish({
          ok: false,
          error: formatIdbError(tx.error, 'ล้าง Session ใน IndexedDB ไม่สำเร็จ'),
        });
      tx.onabort = () =>
        finish({
          ok: false,
          error: formatIdbError(tx.error, 'การล้าง Session ใน IndexedDB ถูกยกเลิก'),
        });
    } catch (err) {
      finish({
        ok: false,
        error: formatIdbError(err, 'เกิดข้อผิดพลาดขณะล้าง Session'),
      });
    }
  });
}

export async function clearSessionFromIndexedDb(): Promise<void> {
  await clearSessionWithResult();
}

export async function clearAllLocalDataWithResult(): Promise<StorageResult<void>> {
  const { db, error, unavailable } = await openDbWithStatus();
  if (!db) return { ok: false, error, unavailable };

  return new Promise((resolve) => {
    let settled = false;
    const finish = (res: StorageResult<void>) => {
      if (settled) return;
      settled = true;
      try {
        db.close();
      } catch {
        // ignore
      }
      resolve(res);
    };

    try {
      const tx = db.transaction([STORE_SESSIONS, STORE_RECIPES], 'readwrite');
      tx.objectStore(STORE_SESSIONS).clear();
      tx.objectStore(STORE_RECIPES).clear();
      tx.oncomplete = () => finish({ ok: true });
      tx.onerror = () =>
        finish({
          ok: false,
          error: formatIdbError(tx.error, 'ลบข้อมูลทั้งหมดใน IndexedDB ไม่สำเร็จ'),
        });
      tx.onabort = () =>
        finish({
          ok: false,
          error: formatIdbError(tx.error, 'การลบข้อมูลทั้งหมดใน IndexedDB ถูกยกเลิก'),
        });
    } catch (err) {
      finish({
        ok: false,
        error: formatIdbError(err, 'เกิดข้อผิดพลาดขณะลบข้อมูลใน IndexedDB'),
      });
    }
  });
}

export async function listRecipesWithResult(): Promise<
  StorageResult<MappingRecipe[]>
> {
  const { db, error, unavailable } = await openDbWithStatus();
  if (!db) return { ok: false, data: [], error, unavailable };

  return new Promise((resolve) => {
    let settled = false;
    const finish = (res: StorageResult<MappingRecipe[]>) => {
      if (settled) return;
      settled = true;
      try {
        db.close();
      } catch {
        // ignore
      }
      resolve(res);
    };

    try {
      const tx = db.transaction(STORE_RECIPES, 'readonly');
      const store = tx.objectStore(STORE_RECIPES);
      const req = store.getAll();
      req.onsuccess = () => {
        const list = ((req.result as MappingRecipe[] | undefined) ?? []).sort(
          (a, b) => b.updatedAt - a.updatedAt
        );
        finish({ ok: true, data: list });
      };
      req.onerror = () =>
        finish({
          ok: false,
          data: [],
          error: formatIdbError(req.error, 'อ่านรายการ Recipe จาก IndexedDB ไม่สำเร็จ'),
        });
      tx.onabort = () =>
        finish({
          ok: false,
          data: [],
          error: formatIdbError(tx.error, 'การอ่าน Recipe จาก IndexedDB ถูกยกเลิก'),
        });
    } catch (err) {
      finish({
        ok: false,
        data: [],
        error: formatIdbError(err, 'เกิดข้อผิดพลาดขณะโหลด Recipe'),
      });
    }
  });
}

export async function listRecipesFromIndexedDb(): Promise<MappingRecipe[]> {
  const res = await listRecipesWithResult();
  return res.data ?? [];
}

export async function saveRecipeWithResult(
  recipe: MappingRecipe
): Promise<StorageResult<void>> {
  const { db, error, unavailable } = await openDbWithStatus();
  if (!db) return { ok: false, error, unavailable };

  return new Promise((resolve) => {
    let settled = false;
    const finish = (res: StorageResult<void>) => {
      if (settled) return;
      settled = true;
      try {
        db.close();
      } catch {
        // ignore
      }
      resolve(res);
    };

    try {
      const tx = db.transaction(STORE_RECIPES, 'readwrite');
      tx.objectStore(STORE_RECIPES).put(recipe);
      tx.oncomplete = () => finish({ ok: true });
      tx.onerror = () =>
        finish({
          ok: false,
          error: formatIdbError(tx.error, 'บันทึก Recipe ลง IndexedDB ไม่สำเร็จ'),
        });
      tx.onabort = () =>
        finish({
          ok: false,
          error: formatIdbError(tx.error, 'การบันทึก Recipe ลง IndexedDB ถูกยกเลิก'),
        });
    } catch (err) {
      finish({
        ok: false,
        error: formatIdbError(err, 'เกิดข้อผิดพลาดขณะบันทึก Recipe'),
      });
    }
  });
}

export async function saveRecipeToIndexedDb(
  recipe: MappingRecipe
): Promise<boolean> {
  const res = await saveRecipeWithResult(recipe);
  return res.ok;
}

export async function deleteRecipeWithResult(
  id: string
): Promise<StorageResult<void>> {
  const { db, error, unavailable } = await openDbWithStatus();
  if (!db) return { ok: false, error, unavailable };

  return new Promise((resolve) => {
    let settled = false;
    const finish = (res: StorageResult<void>) => {
      if (settled) return;
      settled = true;
      try {
        db.close();
      } catch {
        // ignore
      }
      resolve(res);
    };

    try {
      const tx = db.transaction(STORE_RECIPES, 'readwrite');
      tx.objectStore(STORE_RECIPES).delete(id);
      tx.oncomplete = () => finish({ ok: true });
      tx.onerror = () =>
        finish({
          ok: false,
          error: formatIdbError(tx.error, 'ลบ Recipe จาก IndexedDB ไม่สำเร็จ'),
        });
      tx.onabort = () =>
        finish({
          ok: false,
          error: formatIdbError(tx.error, 'การลบ Recipe จาก IndexedDB ถูกยกเลิก'),
        });
    } catch (err) {
      finish({
        ok: false,
        error: formatIdbError(err, 'เกิดข้อผิดพลาดขณะลบ Recipe'),
      });
    }
  });
}

export async function deleteRecipeFromIndexedDb(id: string): Promise<void> {
  await deleteRecipeWithResult(id);
}

/**
 * Compares a saved MappingRecipe's schemaSignature & mapped columns against newly uploaded headers
 * to surface schema drift warnings before running monthly reconciliation.
 */
export function detectSchemaDrift(
  recipe: MappingRecipe,
  currentOrderHeaders: string[],
  currentPayoutHeaders: string[],
  currentBankHeaders: string[] = []
): SchemaDriftReport {
  const orderSet = new Set(currentOrderHeaders);
  const payoutSet = new Set(currentPayoutHeaders);
  const bankSet = new Set(currentBankHeaders);

  const missingMappedColumns: SchemaDriftMissingCol[] = [];
  const m = recipe.mapping;

  const checkCol = (
    side: 'order' | 'payout' | 'bank',
    col: string,
    label: string,
    set: Set<string>
  ) => {
    if (col && set.size > 0 && !set.has(col)) {
      missingMappedColumns.push({ side, fieldLabel: label, expectedCol: col });
    }
  };

  checkCol('order', m.orderKeyCol, 'Order รหัสอ้างอิง', orderSet);
  checkCol('order', m.orderAmountCol, 'Order ยอดคาดหวัง', orderSet);
  checkCol('order', m.orderDateCol, 'Order วันที่', orderSet);
  checkCol('order', m.orderStatusCol, 'Order สถานะ', orderSet);

  checkCol('payout', m.payoutKeyCol, 'Payout รหัสอ้างอิง', payoutSet);
  checkCol('payout', m.payoutAmountCol, 'Payout ยอดโอนจริง', payoutSet);
  checkCol('payout', m.payoutDateCol, 'Payout วันที่โอน', payoutSet);
  checkCol('payout', m.payoutNoteCol, 'Payout หมายเหตุ', payoutSet);
  checkCol('payout', m.payoutSettlementIdCol, 'Payout Settlement ID', payoutSet);

  if (currentBankHeaders.length > 0) {
    checkCol('bank', m.bankDateCol, 'Bank วันที่', bankSet);
    checkCol('bank', m.bankAmountCol, 'Bank ยอดเงินเข้า', bankSet);
    checkCol('bank', m.bankRefCol, 'Bank อ้างอิง', bankSet);
  }

  const combinedOrderPayoutSet = new Set([
    ...currentOrderHeaders,
    ...currentPayoutHeaders,
  ]);
  (Object.keys(BREAKDOWN_LABELS) as BreakdownFieldKey[]).forEach((k) => {
    const col = m.breakdownCols[k];
    if (col && !combinedOrderPayoutSet.has(col)) {
      missingMappedColumns.push({
        side: 'payout',
        fieldLabel: BREAKDOWN_LABELS[k],
        expectedCol: col,
      });
    }
  });

  const sigOrder = new Set(recipe.schemaSignature.orderHeaders);
  const sigPayout = new Set(recipe.schemaSignature.payoutHeaders);
  const sigBank = new Set(recipe.schemaSignature.bankHeaders);

  const addedOrder =
    currentOrderHeaders.length > 0 && sigOrder.size > 0
      ? currentOrderHeaders.filter((h) => !sigOrder.has(h))
      : [];
  const removedOrder =
    currentOrderHeaders.length > 0 && sigOrder.size > 0
      ? recipe.schemaSignature.orderHeaders.filter((h) => !orderSet.has(h))
      : [];

  const addedPayout =
    currentPayoutHeaders.length > 0 && sigPayout.size > 0
      ? currentPayoutHeaders.filter((h) => !sigPayout.has(h))
      : [];
  const removedPayout =
    currentPayoutHeaders.length > 0 && sigPayout.size > 0
      ? recipe.schemaSignature.payoutHeaders.filter((h) => !payoutSet.has(h))
      : [];

  const addedBank =
    currentBankHeaders.length > 0 && sigBank.size > 0
      ? currentBankHeaders.filter((h) => !sigBank.has(h))
      : [];
  const removedBank =
    currentBankHeaders.length > 0 && sigBank.size > 0
      ? recipe.schemaSignature.bankHeaders.filter((h) => !bankSet.has(h))
      : [];

  const hasDrift =
    missingMappedColumns.length > 0 ||
    addedOrder.length > 0 ||
    removedOrder.length > 0 ||
    addedPayout.length > 0 ||
    removedPayout.length > 0 ||
    addedBank.length > 0 ||
    removedBank.length > 0;

  return {
    recipeId: recipe.id,
    recipeName: recipe.name,
    hasDrift,
    missingMappedColumns,
    addedColumns: {
      order: addedOrder,
      payout: addedPayout,
      bank: addedBank,
    },
    removedColumns: {
      order: removedOrder,
      payout: removedPayout,
      bank: removedBank,
    },
  };
}

/**
 * Applies a saved MappingRecipe safely to current headers, keeping matching mapped columns
 * and falling back to empty string only for columns that disappeared.
 */
export function applyRecipeToCurrentHeaders(
  recipe: MappingRecipe,
  currentOrderHeaders: string[],
  currentPayoutHeaders: string[],
  currentBankHeaders: string[]
): ColumnMapping {
  const orderSet = new Set(currentOrderHeaders);
  const payoutSet = new Set(currentPayoutHeaders);
  const bankSet = new Set(currentBankHeaders);
  const combinedSet = new Set([...currentOrderHeaders, ...currentPayoutHeaders]);
  const src = recipe.mapping;

  const breakdownCols = { ...src.breakdownCols };
  (Object.keys(breakdownCols) as BreakdownFieldKey[]).forEach((k) => {
    if (breakdownCols[k] && !combinedSet.has(breakdownCols[k])) {
      breakdownCols[k] = '';
    }
  });

  return {
    orderKeyCol: orderSet.has(src.orderKeyCol) ? src.orderKeyCol : '',
    orderAmountCol: orderSet.has(src.orderAmountCol) ? src.orderAmountCol : '',
    orderDateCol: orderSet.has(src.orderDateCol) ? src.orderDateCol : '',
    orderStatusCol: orderSet.has(src.orderStatusCol) ? src.orderStatusCol : '',
    payoutKeyCol: payoutSet.has(src.payoutKeyCol) ? src.payoutKeyCol : '',
    payoutAmountCol: payoutSet.has(src.payoutAmountCol) ? src.payoutAmountCol : '',
    payoutDateCol: payoutSet.has(src.payoutDateCol) ? src.payoutDateCol : '',
    payoutNoteCol: payoutSet.has(src.payoutNoteCol) ? src.payoutNoteCol : '',
    payoutSettlementIdCol: payoutSet.has(src.payoutSettlementIdCol)
      ? src.payoutSettlementIdCol
      : '',
    orderMultiRowMode: src.orderMultiRowMode,
    breakdownCols,
    bankDateCol: bankSet.has(src.bankDateCol) ? src.bankDateCol : '',
    bankAmountCol: bankSet.has(src.bankAmountCol) ? src.bankAmountCol : '',
    bankRefCol: bankSet.has(src.bankRefCol) ? src.bankRefCol : '',
  };
}
