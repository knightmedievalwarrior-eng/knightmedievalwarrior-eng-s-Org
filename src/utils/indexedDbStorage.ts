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

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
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
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveSessionToIndexedDb(
  session: Omit<PersistedSession, 'id' | 'updatedAt'>
): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_SESSIONS, 'readwrite');
      const store = tx.objectStore(STORE_SESSIONS);
      const payload: PersistedSession = {
        ...session,
        id: 'current_session',
        updatedAt: Date.now(),
      };
      store.put(payload);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function loadSessionFromIndexedDb(): Promise<PersistedSession | null> {
  const db = await openDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_SESSIONS, 'readonly');
      const store = tx.objectStore(STORE_SESSIONS);
      const req = store.get('current_session');
      req.onsuccess = () => {
        db.close();
        resolve((req.result as PersistedSession | undefined) ?? null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function clearSessionFromIndexedDb(): Promise<void> {
  const db = await openDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_SESSIONS, 'readwrite');
      tx.objectStore(STORE_SESSIONS).delete('current_session');
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function listRecipesFromIndexedDb(): Promise<MappingRecipe[]> {
  const db = await openDb();
  if (!db) return [];

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_RECIPES, 'readonly');
      const store = tx.objectStore(STORE_RECIPES);
      const req = store.getAll();
      req.onsuccess = () => {
        db.close();
        const list = ((req.result as MappingRecipe[] | undefined) ?? []).sort(
          (a, b) => b.updatedAt - a.updatedAt
        );
        resolve(list);
      };
      req.onerror = () => {
        db.close();
        resolve([]);
      };
    } catch {
      db.close();
      resolve([]);
    }
  });
}

export async function saveRecipeToIndexedDb(
  recipe: MappingRecipe
): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_RECIPES, 'readwrite');
      tx.objectStore(STORE_RECIPES).put(recipe);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function deleteRecipeFromIndexedDb(id: string): Promise<void> {
  const db = await openDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_RECIPES, 'readwrite');
      tx.objectStore(STORE_RECIPES).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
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
