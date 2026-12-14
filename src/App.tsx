import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Database, Loader2, RotateCcw, ShieldCheck } from 'lucide-react';
import { ColumnMappingPanel } from './components/ColumnMappingPanel';
import { FileDropZone } from './components/FileDropZone';
import { ReconciliationTable } from './components/ReconciliationTable';
import { SummaryMetrics } from './components/SummaryMetrics';
import {
  DEMO_BANK_FILENAME,
  DEMO_BANK_STATEMENT_CSV,
  DEMO_ORDER_CSV,
  DEMO_ORDER_FILENAME,
  DEMO_PAYOUT_CSV,
  DEMO_PAYOUT_FILENAME,
} from './data/demoDataset';
import type {
  ColumnMapping,
  MappingRecipe,
  ParsedCsv,
  ReconcileResult,
  StatusFilter,
} from './types/reconciliation';
import { mergeParsedFiles, parseCsvText } from './utils/csvParser';
import {
  applyRecipeToCurrentHeaders,
  clearSessionFromIndexedDb,
  deleteRecipeFromIndexedDb,
  detectSchemaDrift,
  listRecipesFromIndexedDb,
  loadSessionFromIndexedDb,
  saveRecipeToIndexedDb,
  saveSessionToIndexedDb,
} from './utils/indexedDbStorage';
import {
  autoDetectMapping,
  createEmptyBreakdownCols,
} from './utils/reconcileEngine';
import {
  parseFilesInWorker,
  reconcileInWorker,
} from './utils/workerClient';

const EMPTY_MAPPING: ColumnMapping = {
  orderKeyCol: '',
  orderAmountCol: '',
  orderDateCol: '',
  orderStatusCol: '',
  payoutKeyCol: '',
  payoutAmountCol: '',
  payoutDateCol: '',
  payoutNoteCol: '',
  payoutSettlementIdCol: '',
  orderMultiRowMode: 'auto',
  breakdownCols: createEmptyBreakdownCols(),
  bankDateCol: '',
  bankAmountCol: '',
  bankRefCol: '',
};

export default function App() {
  const [orderFiles, setOrderFiles] = useState<ParsedCsv[]>([]);
  const [payoutFiles, setPayoutFiles] = useState<ParsedCsv[]>([]);
  const [bankFiles, setBankFiles] = useState<ParsedCsv[]>([]);

  const [isLoadingOrder, setIsLoadingOrder] = useState(false);
  const [isLoadingPayout, setIsLoadingPayout] = useState(false);
  const [isLoadingBank, setIsLoadingBank] = useState(false);
  const [isReconciling, setIsReconciling] = useState(false);
  const [isRestored, setIsRestored] = useState(false);

  const [mapping, setMapping] = useState<ColumnMapping>(EMPTY_MAPPING);
  const [toleranceSatang, setToleranceSatang] = useState<number>(1);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [activeView, setActiveView] = useState<'orders' | 'settlements'>('orders');

  const [recipes, setRecipes] = useState<MappingRecipe[]>([]);
  const [activeRecipeId, setActiveRecipeId] = useState<string | null>(null);
  const [reconcileResult, setReconcileResult] = useState<ReconcileResult | null>(null);

  const reconcileReqSeq = useRef(0);

  // Merge multi-file arrays deterministically
  const orderCsv = useMemo(() => mergeParsedFiles(orderFiles, 'order'), [orderFiles]);
  const payoutCsv = useMemo(() => mergeParsedFiles(payoutFiles, 'payout'), [payoutFiles]);
  const bankCsv = useMemo(() => mergeParsedFiles(bankFiles, 'bank'), [bankFiles]);

  // Restore session & saved recipes from IndexedDB on mount
  useEffect(() => {
    let cancelled = false;
    async function restore() {
      const [savedRecipes, savedSession] = await Promise.all([
        listRecipesFromIndexedDb(),
        loadSessionFromIndexedDb(),
      ]);
      if (cancelled) return;
      setRecipes(savedRecipes);
      if (savedSession) {
        setOrderFiles(savedSession.orderFiles ?? []);
        setPayoutFiles(savedSession.payoutFiles ?? []);
        setBankFiles(savedSession.bankFiles ?? []);
        if (savedSession.mapping) setMapping(savedSession.mapping);
        if (typeof savedSession.toleranceSatang === 'number') {
          setToleranceSatang(savedSession.toleranceSatang);
        }
        setActiveRecipeId(savedSession.activeRecipeId ?? null);
      }
      setIsRestored(true);
    }
    restore();
    return () => {
      cancelled = true;
    };
  }, []);

  // Persist large session to IndexedDB (never localStorage)
  useEffect(() => {
    if (!isRestored) return;
    if (orderFiles.length === 0 && payoutFiles.length === 0 && bankFiles.length === 0) {
      return;
    }
    const timer = window.setTimeout(() => {
      void saveSessionToIndexedDb({
        orderFiles,
        payoutFiles,
        bankFiles,
        mapping,
        toleranceSatang,
        activeRecipeId,
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [isRestored, orderFiles, payoutFiles, bankFiles, mapping, toleranceSatang, activeRecipeId]);

  const activeRecipe = useMemo(
    () => recipes.find((r) => r.id === activeRecipeId) ?? null,
    [recipes, activeRecipeId]
  );

  const schemaDrift = useMemo(() => {
    if (!activeRecipe || !orderCsv || !payoutCsv) return null;
    return detectSchemaDrift(
      activeRecipe,
      orderCsv.headers,
      payoutCsv.headers,
      bankCsv?.headers ?? []
    );
  }, [activeRecipe, orderCsv, payoutCsv, bankCsv]);

  const recomputeMappingForFiles = (
    nextOrder: ParsedCsv[],
    nextPayout: ParsedCsv[],
    nextBank: ParsedCsv[],
    recipeOverride: MappingRecipe | null = activeRecipe
  ) => {
    const mOrder = mergeParsedFiles(nextOrder, 'order');
    const mPayout = mergeParsedFiles(nextPayout, 'payout');
    const mBank = mergeParsedFiles(nextBank, 'bank');

    if (recipeOverride && mOrder && mPayout) {
      setMapping(
        applyRecipeToCurrentHeaders(
          recipeOverride,
          mOrder.headers,
          mPayout.headers,
          mBank?.headers ?? []
        )
      );
    } else {
      setMapping(autoDetectMapping(mOrder, mPayout, mBank));
    }
  };

  const handleAddFiles = async (
    files: File[],
    side: 'order' | 'payout' | 'bank'
  ) => {
    if (side === 'order') setIsLoadingOrder(true);
    if (side === 'payout') setIsLoadingPayout(true);
    if (side === 'bank') setIsLoadingBank(true);

    try {
      const { parsedFiles } = await parseFilesInWorker(files, side);
      if (side === 'order') {
        const nextOrder = [...orderFiles, ...parsedFiles];
        setOrderFiles(nextOrder);
        recomputeMappingForFiles(nextOrder, payoutFiles, bankFiles);
      } else if (side === 'payout') {
        const nextPayout = [...payoutFiles, ...parsedFiles];
        setPayoutFiles(nextPayout);
        recomputeMappingForFiles(orderFiles, nextPayout, bankFiles);
      } else {
        const nextBank = [...bankFiles, ...parsedFiles];
        setBankFiles(nextBank);
        recomputeMappingForFiles(orderFiles, payoutFiles, nextBank);
      }
    } finally {
      if (side === 'order') setIsLoadingOrder(false);
      if (side === 'payout') setIsLoadingPayout(false);
      if (side === 'bank') setIsLoadingBank(false);
    }
  };

  const handleRemoveFile = (side: 'order' | 'payout' | 'bank', idx: number) => {
    if (side === 'order') {
      const next = orderFiles.filter((_, i) => i !== idx);
      setOrderFiles(next);
      recomputeMappingForFiles(next, payoutFiles, bankFiles);
    } else if (side === 'payout') {
      const next = payoutFiles.filter((_, i) => i !== idx);
      setPayoutFiles(next);
      recomputeMappingForFiles(orderFiles, next, bankFiles);
    } else {
      const next = bankFiles.filter((_, i) => i !== idx);
      setBankFiles(next);
      recomputeMappingForFiles(orderFiles, payoutFiles, next);
    }
  };

  const handleClearSide = (side: 'order' | 'payout' | 'bank') => {
    if (side === 'order') {
      setOrderFiles([]);
      recomputeMappingForFiles([], payoutFiles, bankFiles);
      setStatusFilter('all');
    } else if (side === 'payout') {
      setPayoutFiles([]);
      recomputeMappingForFiles(orderFiles, [], bankFiles);
      setStatusFilter('all');
    } else {
      setBankFiles([]);
      recomputeMappingForFiles(orderFiles, payoutFiles, []);
    }
  };

  const handleLoadDemo = () => {
    const demoOrder = parseCsvText(
      DEMO_ORDER_CSV,
      DEMO_ORDER_FILENAME,
      new Blob([DEMO_ORDER_CSV]).size,
      'order'
    );
    const demoPayout = parseCsvText(
      DEMO_PAYOUT_CSV,
      DEMO_PAYOUT_FILENAME,
      new Blob([DEMO_PAYOUT_CSV]).size,
      'payout'
    );
    const demoBank = parseCsvText(
      DEMO_BANK_STATEMENT_CSV,
      DEMO_BANK_FILENAME,
      new Blob([DEMO_BANK_STATEMENT_CSV]).size,
      'bank'
    );
    setOrderFiles([demoOrder]);
    setPayoutFiles([demoPayout]);
    setBankFiles([demoBank]);
    setActiveRecipeId(null);
    setMapping(autoDetectMapping(demoOrder, demoPayout, demoBank));
    setToleranceSatang(1);
    setStatusFilter('all');
    setActiveView('orders');
  };

  const handleResetAll = () => {
    setOrderFiles([]);
    setPayoutFiles([]);
    setBankFiles([]);
    setMapping(EMPTY_MAPPING);
    setStatusFilter('all');
    setActiveView('orders');
    setActiveRecipeId(null);
    setReconcileResult(null);
    void clearSessionFromIndexedDb();
  };

  const handleSaveRecipe = async (name: string) => {
    if (!orderCsv || !payoutCsv) return;
    const now = Date.now();
    const recipe: MappingRecipe = {
      id: `rcp_${now}`,
      name,
      mapping,
      toleranceSatang,
      schemaSignature: {
        orderHeaders: orderCsv.headers,
        payoutHeaders: payoutCsv.headers,
        bankHeaders: bankCsv?.headers ?? [],
      },
      createdAt: now,
      updatedAt: now,
    };
    await saveRecipeToIndexedDb(recipe);
    setRecipes((prev) => [recipe, ...prev]);
    setActiveRecipeId(recipe.id);
  };

  const handleUpdateActiveRecipe = async () => {
    if (!activeRecipe || !orderCsv || !payoutCsv) return;
    const updated: MappingRecipe = {
      ...activeRecipe,
      mapping,
      toleranceSatang,
      schemaSignature: {
        orderHeaders: orderCsv.headers,
        payoutHeaders: payoutCsv.headers,
        bankHeaders: bankCsv?.headers ?? [],
      },
      updatedAt: Date.now(),
    };
    await saveRecipeToIndexedDb(updated);
    setRecipes((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
  };

  const handleSelectRecipe = (recipeId: string) => {
    if (!recipeId) {
      setActiveRecipeId(null);
      setMapping(autoDetectMapping(orderCsv, payoutCsv, bankCsv));
      return;
    }
    const found = recipes.find((r) => r.id === recipeId);
    if (!found) return;
    setActiveRecipeId(found.id);
    setToleranceSatang(found.toleranceSatang);
    if (orderCsv && payoutCsv) {
      setMapping(
        applyRecipeToCurrentHeaders(
          found,
          orderCsv.headers,
          payoutCsv.headers,
          bankCsv?.headers ?? []
        )
      );
    }
  };

  const handleDeleteRecipe = async (recipeId: string) => {
    await deleteRecipeFromIndexedDb(recipeId);
    setRecipes((prev) => prev.filter((r) => r.id !== recipeId));
    if (activeRecipeId === recipeId) {
      setActiveRecipeId(null);
    }
  };

  const bothValid = Boolean(
    orderCsv && !orderCsv.fatalError && payoutCsv && !payoutCsv.fatalError
  );

  // Run reconciliation inside Web Worker so 50k+ rows never freeze UI
  useEffect(() => {
    if (!bothValid || !orderCsv || !payoutCsv) {
      setReconcileResult(null);
      setIsReconciling(false);
      return;
    }

    const reqId = ++reconcileReqSeq.current;
    setIsReconciling(true);

    reconcileInWorker(orderCsv, payoutCsv, mapping, toleranceSatang, bankCsv)
      .then((res) => {
        if (reconcileReqSeq.current === reqId) {
          setReconcileResult(res);
          setIsReconciling(false);
        }
      })
      .catch(() => {
        if (reconcileReqSeq.current === reqId) {
          setIsReconciling(false);
        }
      });
  }, [bothValid, orderCsv, payoutCsv, bankCsv, mapping, toleranceSatang]);

  const hasRequiredMapping = Boolean(
    mapping.orderKeyCol &&
      mapping.orderAmountCol &&
      mapping.payoutKeyCol &&
      mapping.payoutAmountCol
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top Bar Contract: 3 zones */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-4 py-3.5 sm:px-6 lg:px-8">
          <a
            href="#upload-section"
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            PGR Reconciliation
          </a>

          <nav
            aria-label="ส่วนหลักของหน้า"
            className="hidden items-center gap-6 text-sm font-medium text-slate-600 md:flex"
          >
            <a
              href="#upload-section"
              className="hover:text-slate-900 hover:underline whitespace-nowrap shrink-0"
            >
              อัปโหลดไฟล์
            </a>
            <a
              href="#mapping-section"
              className="hover:text-slate-900 hover:underline whitespace-nowrap shrink-0"
            >
              จับคู่คอลัมน์
            </a>
            <a
              href="#summary-section"
              className="hover:text-slate-900 hover:underline whitespace-nowrap shrink-0"
            >
              สรุปยอด
            </a>
            <a
              href="#results-section"
              className="hover:text-slate-900 hover:underline whitespace-nowrap shrink-0"
            >
              ตารางผลลัพธ์
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={handleLoadDemo}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 whitespace-nowrap shrink-0"
            >
              <Database className="h-3.5 w-3.5" aria-hidden="true" />
              <span>โหลดข้อมูลตัวอย่าง (Demo Dataset)</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        {/* Page Heading */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 text-balance sm:text-3xl">
              กระทบยอดออเดอร์กับยอดโอนเงิน
            </h1>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 sm:text-sm">
              <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
                <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>ประมวลผล 100% บนเครื่อง (Web Worker + IndexedDB)</span>
              </span>
              <span aria-hidden="true">·</span>
              <span>รองรับหลายไฟล์ .csv / .xlsx จาก Shopee, TikTok Shop, Lazada</span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isReconciling && (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <span>กำลังกระทบยอดใน Web Worker...</span>
              </span>
            )}
            {(orderFiles.length > 0 || payoutFiles.length > 0 || bankFiles.length > 0) && (
              <button
                type="button"
                onClick={handleResetAll}
                className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap sm:self-auto"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>ล้างข้อมูลทั้งหมด</span>
              </button>
            )}
          </div>
        </div>

        {/* Step 1: Multi-file CSV/XLSX Uploads */}
        <section id="upload-section" aria-label="อัปโหลดไฟล์ CSV หรือ Excel">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <FileDropZone
              side="order"
              title="1. ไฟล์คำสั่งซื้อ (Order CSV/XLSX)"
              subtitle="เลือกได้หลายไฟล์พร้อมกัน รวม schema ต่างแพลตฟอร์มให้อัตโนมัติ"
              files={orderFiles}
              mergedCsv={orderCsv}
              isLoading={isLoadingOrder}
              onFilesAdded={(f) => void handleAddFiles(f, 'order')}
              onRemoveFile={(idx) => handleRemoveFile('order', idx)}
              onClearAll={() => handleClearSide('order')}
            />

            <FileDropZone
              side="payout"
              title="2. ไฟล์การโอนเงิน/รายได้ (Payout CSV/XLSX)"
              subtitle="เลือกได้หลายไฟล์พร้อมกัน รองรับค่าธรรมเนียม คืนเงิน และ Settlement ID"
              files={payoutFiles}
              mergedCsv={payoutCsv}
              isLoading={isLoadingPayout}
              onFilesAdded={(f) => void handleAddFiles(f, 'payout')}
              onRemoveFile={(idx) => handleRemoveFile('payout', idx)}
              onClearAll={() => handleClearSide('payout')}
            />

            <FileDropZone
              side="bank"
              title="3. Bank Statement (ไม่บังคับ)"
              subtitle="ไฟล์เดินบัญชีธนาคาร (.csv/.xlsx) เพื่อจับคู่ยอด Settlement กับเงินเข้าจริง"
              files={bankFiles}
              mergedCsv={bankCsv}
              isLoading={isLoadingBank}
              onFilesAdded={(f) => void handleAddFiles(f, 'bank')}
              onRemoveFile={(idx) => handleRemoveFile('bank', idx)}
              onClearAll={() => handleClearSide('bank')}
            />
          </div>
        </section>

        {/* Empty / Waiting State */}
        {!bothValid && (
          <section className="rounded-xl border border-slate-200 bg-white p-6 text-center sm:p-8">
            <h2 className="text-base font-semibold text-slate-900">
              {orderFiles.length > 0 || payoutFiles.length > 0
                ? 'อัปโหลดไฟล์ Order และ Payout ให้ครบทั้ง 2 ฝั่งเพื่อเริ่มกระทบยอด'
                : 'เริ่มต้นด้วยการอัปโหลดไฟล์ Order และ Payout (.csv หรือ .xlsx)'}
            </h2>
            <p className="mx-auto mt-1.5 max-w-xl text-sm text-slate-500">
              รองรับการอัปโหลดหลายไฟล์พร้อมกัน, บันทึก Mapping Recipe ใช้ซ้ำทุกเดือน, ประมวลผลใน Web Worker ไม่ค้างแม้ไฟล์หลายหมื่นแถว และเก็บ Session ไว้ใน IndexedDB บนเครื่องคุณ
            </p>
            <div className="mt-5">
              <button
                type="button"
                onClick={handleLoadDemo}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
              >
                <Database className="h-4 w-4 text-blue-700" aria-hidden="true" />
                <span>โหลดข้อมูลตัวอย่าง (Demo Dataset)</span>
              </button>
            </div>
          </section>
        )}

        {/* Step 2: Column Mapping, Saved Recipes & Schema Drift */}
        {bothValid && orderCsv && payoutCsv && (
          <ColumnMappingPanel
            orderCsv={orderCsv}
            payoutCsv={payoutCsv}
            bankCsv={bankCsv}
            mapping={mapping}
            toleranceSatang={toleranceSatang}
            warnings={reconcileResult?.warnings ?? []}
            recipes={recipes}
            activeRecipeId={activeRecipeId}
            schemaDrift={schemaDrift}
            onChangeMapping={setMapping}
            onChangeTolerance={setToleranceSatang}
            onSaveRecipe={(name) => void handleSaveRecipe(name)}
            onUpdateActiveRecipe={() => void handleUpdateActiveRecipe()}
            onSelectRecipe={handleSelectRecipe}
            onDeleteRecipe={(id) => void handleDeleteRecipe(id)}
          />
        )}

        {/* Step 3 & 4: Summary KPIs & Reconciliation Table */}
        {bothValid && reconcileResult && hasRequiredMapping && (
          <>
            <SummaryMetrics
              summary={reconcileResult.summary}
              onSelectIssuesFilter={() => {
                setActiveView('orders');
                setStatusFilter('issues');
                document
                  .getElementById('results-section')
                  ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
              onOpenSettlementView={() => {
                setActiveView('settlements');
                document
                  .getElementById('results-section')
                  ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
            />

            <ReconciliationTable
              result={reconcileResult}
              statusFilter={statusFilter}
              activeView={activeView}
              onChangeView={setActiveView}
              onChangeStatusFilter={setStatusFilter}
            />
          </>
        )}
      </main>

      <footer className="mt-10 border-t border-slate-200 bg-white">
        <div className="mx-auto max-w-7xl px-4 py-4 text-xs text-slate-500 sm:px-6 lg:px-8">
          PGR Order-to-Payout Reconciliation · ทำงานแบบ Local-First 100% (Web Worker + IndexedDB) ข้อมูลยอดขายของคุณไม่ออกจากอุปกรณ์
        </div>
      </footer>
    </div>
  );
}
