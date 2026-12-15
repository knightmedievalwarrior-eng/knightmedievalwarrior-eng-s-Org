import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Database, Loader2, RotateCcw, ShieldCheck } from 'lucide-react';
import { AppErrorBanner } from './components/AppErrorBanner';
import { ColumnMappingPanel } from './components/ColumnMappingPanel';
import { FileDropZone } from './components/FileDropZone';
import { FileScanPreviewModal } from './components/FileScanPreviewModal';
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
  AppError,
  ColumnMapping,
  MappingRecipe,
  ParsedCsv,
  PendingFileImport,
  ReconcileResult,
  StatusFilter,
} from './types/reconciliation';
import { mergeParsedFiles, parseCsvText } from './utils/csvParser';
import {
  createPendingFileImport,
  extractConfirmedSheetsFromFiles,
  resolveRecipeConfirmedSheet,
} from './utils/importWorkflow';
import {
  applyRecipeToCurrentHeaders,
  clearSessionWithResult,
  deleteRecipeWithResult,
  detectSchemaDrift,
  listRecipesWithResult,
  loadSessionWithResult,
  saveRecipeWithResult,
  saveSessionWithResult,
} from './utils/indexedDbStorage';
import { createReconcileCoordinator } from './utils/reconcileCoordinator';
import {
  autoDetectMapping,
  createEmptyBreakdownCols,
  runDryRunValidation,
} from './utils/reconcileEngine';
import {
  parseSelectedSheetInWorker,
  reconcileInWorker,
  rescanBufferInWorker,
  scanFilesInWorker,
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
  const [pendingImports, setPendingImports] = useState<PendingFileImport[]>([]);
  const [isPreviewWorking, setIsPreviewWorking] = useState(false);
  const [mappingConfirmed, setMappingConfirmed] = useState(false);
  const [appError, setAppError] = useState<AppError | null>(null);
  const [reconcileRetryNonce, setReconcileRetryNonce] = useState(0);
  const [restoreRetryNonce, setRestoreRetryNonce] = useState(0);

  const nextImportIdRef = useRef(1);
  const lastFailedParseRef = useRef<{
    files: File[];
    side: 'order' | 'payout' | 'bank';
  } | null>(null);
  const lastFailedPersistRef = useRef<(() => Promise<void>) | null>(null);
  const coordinatorRef = useRef<ReturnType<typeof createReconcileCoordinator> | null>(null);

  if (!coordinatorRef.current) {
    coordinatorRef.current = createReconcileCoordinator({
      onStateChange: (state) => {
        setIsReconciling(state.isReconciling);
        setReconcileResult(state.reconcileResult);
        if (state.appError) {
          console.error('[App] Reconciliation error:', state.appError.technicalDetail);
          setAppError(state.appError);
        } else if (!state.preserveNonReconcileError) {
          setAppError(null);
        } else {
          setAppError((prev) => (prev?.stage === 'reconcile' ? null : prev));
        }
      },
    });
  }

  // Merge multi-file arrays deterministically
  const orderCsv = useMemo(() => mergeParsedFiles(orderFiles, 'order'), [orderFiles]);
  const payoutCsv = useMemo(() => mergeParsedFiles(payoutFiles, 'payout'), [payoutFiles]);
  const bankCsv = useMemo(() => mergeParsedFiles(bankFiles, 'bank'), [bankFiles]);

  // Restore session & saved recipes from IndexedDB on mount
  useEffect(() => {
    let cancelled = false;
    async function restore() {
      setAppError(null);
      const [recipesRes, sessionRes] = await Promise.all([
        listRecipesWithResult(),
        loadSessionWithResult(),
      ]);
      if (cancelled) return;
      setRecipes(recipesRes.data ?? []);
      const savedSession = sessionRes.data;
      if (savedSession) {
        setOrderFiles(savedSession.orderFiles ?? []);
        setPayoutFiles(savedSession.payoutFiles ?? []);
        setBankFiles(savedSession.bankFiles ?? []);
        if (savedSession.mapping) setMapping(savedSession.mapping);
        if (typeof savedSession.toleranceSatang === 'number') {
          setToleranceSatang(savedSession.toleranceSatang);
        }
        setActiveRecipeId(savedSession.activeRecipeId ?? null);
        setMappingConfirmed(Boolean(savedSession.mappingConfirmed));
      }
      if (
        (!recipesRes.ok && !recipesRes.unavailable) ||
        (!sessionRes.ok && !sessionRes.unavailable)
      ) {
        const detail = [recipesRes.error, sessionRes.error]
          .filter(Boolean)
          .join(' | ');
        console.error('[App] IndexedDB restore error:', detail);
        setAppError({
          stage: 'restore',
          message:
            'ไม่สามารถกู้คืนข้อมูล Session หรือ Recipe จาก IndexedDB ได้ คุณยังสามารถอัปโหลดไฟล์ใหม่เพื่อใช้งานต่อได้',
          retryable: true,
          relatedTarget: 'ขั้นตอน: กู้คืนข้อมูลจากเบราว์เซอร์ (IndexedDB)',
          technicalDetail: detail,
        });
      }
      setIsRestored(true);
    }
    void restore();
    return () => {
      cancelled = true;
    };
  }, [restoreRetryNonce]);

  // Persist large session to IndexedDB (never localStorage)
  useEffect(() => {
    if (!isRestored) return;
    if (orderFiles.length === 0 && payoutFiles.length === 0 && bankFiles.length === 0) {
      return;
    }
    const persistSessionNow = async () => {
      const res = await saveSessionWithResult({
        orderFiles,
        payoutFiles,
        bankFiles,
        mapping,
        toleranceSatang,
        activeRecipeId,
        mappingConfirmed,
      });
      if (!res.ok && !res.unavailable) {
        console.error('[App] IndexedDB persist error:', res.error);
        lastFailedPersistRef.current = persistSessionNow;
        setAppError({
          stage: 'persist',
          message:
            'ไม่สามารถบันทึก Session ลง IndexedDB บนเครื่องได้ (พื้นที่จัดเก็บอาจเต็มหรือถูกบล็อก) ผลลัพธ์บนหน้าจอยังใช้งานและ Export ได้ตามปกติ',
          retryable: true,
          relatedTarget: 'ขั้นตอน: บันทึก Session ลง IndexedDB',
          technicalDetail: res.error,
        });
      }
    };

    const timer = window.setTimeout(() => {
      void persistSessionNow();
    }, 250);
    return () => window.clearTimeout(timer);
  }, [
    isRestored,
    orderFiles,
    payoutFiles,
    bankFiles,
    mapping,
    toleranceSatang,
    activeRecipeId,
    mappingConfirmed,
  ]);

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
    setMappingConfirmed(false);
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

  const commitParsedFilesToSide = (
    parsedFiles: ParsedCsv[],
    side: 'order' | 'payout' | 'bank'
  ) => {
    const sideLabel =
      side === 'order' ? 'Order' : side === 'payout' ? 'Payout' : 'Bank Statement';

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

    const brokenFiles = parsedFiles.filter((f) => Boolean(f.fatalError));
    if (brokenFiles.length > 0) {
      coordinatorRef.current?.invalidate();
      const detail = brokenFiles
        .map((f) => `${f.fileName}: ${f.fatalError}`)
        .join(' | ');
      console.error('[App] Parse fatalError:', detail);
      setAppError({
        stage: 'parse',
        message: `ไม่สามารถอ่านไฟล์ฝั่ง ${sideLabel} ได้ (${brokenFiles.map((f) => f.fileName).join(', ')}): ${brokenFiles[0].fatalError}`,
        retryable: false,
        relatedTarget: `ไฟล์ฝั่ง ${sideLabel}: ${brokenFiles.map((f) => f.fileName).join(', ')}`,
        technicalDetail: detail,
      });
    }
  };

  const handleAddFiles = async (
    files: File[],
    side: 'order' | 'payout' | 'bank'
  ) => {
    const sideLabel =
      side === 'order' ? 'Order' : side === 'payout' ? 'Payout' : 'Bank Statement';
    const fileLabel = files.map((f) => f.name).join(', ');

    setAppError(null);
    if (side === 'order') setIsLoadingOrder(true);
    if (side === 'payout') setIsLoadingPayout(true);
    if (side === 'bank') setIsLoadingBank(true);

    try {
      const scannedItems = await scanFilesInWorker(files, side);
      lastFailedParseRef.current = null;

      const autoConfirmedFiles: ParsedCsv[] = [];
      const toQueue: PendingFileImport[] = [];

      for (const item of scannedItems) {
        const recipeMatch = resolveRecipeConfirmedSheet(item.scanResult, activeRecipe);
        if (recipeMatch.autoConfirm && recipeMatch.sheetName) {
          const parsed = await parseSelectedSheetInWorker(
            item.buffer,
            item.fileName,
            item.fileSize,
            side,
            recipeMatch.sheetName,
            recipeMatch.headerRowIndex
          );
          autoConfirmedFiles.push(parsed);
        } else {
          const id = `imp_${nextImportIdRef.current++}`;
          toQueue.push(createPendingFileImport(id, item.buffer, item.scanResult));
        }
      }

      if (autoConfirmedFiles.length > 0) {
        commitParsedFilesToSide(autoConfirmedFiles, side);
      }

      if (toQueue.length > 0) {
        setPendingImports((prev) => [...prev, ...toQueue]);
      }
    } catch (err) {
      coordinatorRef.current?.invalidate();
      lastFailedParseRef.current = { files, side };
      const detail =
        err && typeof err === 'object' && 'detail' in err && typeof err.detail === 'string'
          ? err.detail
          : err instanceof Error
            ? `${err.name}: ${err.message}`
            : String(err);
      console.error('[App] Scan worker failure:', detail);
      setAppError({
        stage: 'parse',
        message: `เกิดข้อผิดพลาดขณะสแกนไฟล์ฝั่ง ${sideLabel}${fileLabel ? ` (${fileLabel})` : ''}: ${err instanceof Error && err.message ? err.message : 'ไม่สามารถอ่านไฟล์ได้'}`,
        retryable: true,
        relatedTarget: `ไฟล์ฝั่ง ${sideLabel}${fileLabel ? `: ${fileLabel}` : ''}`,
        technicalDetail: detail,
      });
    } finally {
      if (side === 'order') setIsLoadingOrder(false);
      if (side === 'payout') setIsLoadingPayout(false);
      if (side === 'bank') setIsLoadingBank(false);
    }
  };

  const handleSelectPreviewSheet = (importId: string, sheetName: string) => {
    setPendingImports((prev) =>
      prev.map((item) => {
        if (item.id !== importId) return item;
        const cand = item.scanResult.candidates.find((c) => c.sheetName === sheetName);
        return {
          ...item,
          selectedSheetName: sheetName,
          headerRowIndex: cand?.headerRowIndex ?? 0,
        };
      })
    );
  };

  const handleChangePreviewHeaderRow = async (
    importId: string,
    sheetName: string,
    nextHeaderRowIndex: number
  ) => {
    const target = pendingImports.find((item) => item.id === importId);
    if (!target || nextHeaderRowIndex < 0) return;

    setIsPreviewWorking(true);
    try {
      const updatedScan = await rescanBufferInWorker(
        target.buffer,
        target.scanResult.fileName,
        target.scanResult.fileSize,
        target.side,
        { [sheetName]: nextHeaderRowIndex }
      );
      setPendingImports((prev) =>
        prev.map((item) =>
          item.id === importId
            ? {
                ...item,
                scanResult: updatedScan,
                selectedSheetName: sheetName,
                headerRowIndex: nextHeaderRowIndex,
              }
            : item
        )
      );
    } catch (err) {
      const detail =
        err && typeof err === 'object' && 'detail' in err && typeof err.detail === 'string'
          ? err.detail
          : err instanceof Error
            ? `${err.name}: ${err.message}`
            : String(err);
      setAppError({
        stage: 'parse',
        message: `ไม่สามารถคำนวณตัวอย่างแถวหัวตารางใหม่สำหรับ ${target.scanResult.fileName} ได้`,
        retryable: false,
        relatedTarget: `ไฟล์: ${target.scanResult.fileName}`,
        technicalDetail: detail,
      });
    } finally {
      setIsPreviewWorking(false);
    }
  };

  const handleConfirmPreviewImport = async (
    importId: string,
    sheetName: string,
    headerRowIndex: number
  ) => {
    const target = pendingImports.find((item) => item.id === importId);
    if (!target) return;

    setAppError(null);
    setIsPreviewWorking(true);
    try {
      const parsed = await parseSelectedSheetInWorker(
        target.buffer,
        target.scanResult.fileName,
        target.scanResult.fileSize,
        target.side,
        target.scanResult.format === 'xlsx' ? sheetName : undefined,
        headerRowIndex
      );
      setPendingImports((prev) => prev.filter((item) => item.id !== importId));
      commitParsedFilesToSide([parsed], target.side);
    } catch (err) {
      coordinatorRef.current?.invalidate();
      const detail =
        err && typeof err === 'object' && 'detail' in err && typeof err.detail === 'string'
          ? err.detail
          : err instanceof Error
            ? `${err.name}: ${err.message}`
            : String(err);
      console.error('[App] Parse selected sheet failure:', detail);
      setAppError({
        stage: 'parse',
        message: `ไม่สามารถนำเข้าไฟล์ ${target.scanResult.fileName}${sheetName ? ` (ชีต ${sheetName})` : ''} ได้: ${err instanceof Error && err.message ? err.message : 'เกิดข้อผิดพลาด'}`,
        retryable: false,
        relatedTarget: `ไฟล์: ${target.scanResult.fileName}`,
        technicalDetail: detail,
      });
    } finally {
      setIsPreviewWorking(false);
    }
  };

  const handleCancelPreviewImport = (importId: string) => {
    setPendingImports((prev) => prev.filter((item) => item.id !== importId));
  };

  const handleCancelAllPreviewImports = () => {
    setPendingImports([]);
  };

  const handleRemoveFile = (side: 'order' | 'payout' | 'bank', idx: number) => {
    setAppError(null);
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
    setAppError(null);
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
    setAppError(null);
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
    setMappingConfirmed(true);
    setStatusFilter('all');
    setActiveView('orders');
  };

  const handleResetAll = () => {
    coordinatorRef.current?.invalidate(true);
    setOrderFiles([]);
    setPayoutFiles([]);
    setBankFiles([]);
    setPendingImports([]);
    setMapping(EMPTY_MAPPING);
    setMappingConfirmed(false);
    setStatusFilter('all');
    setActiveView('orders');
    setActiveRecipeId(null);
    setReconcileResult(null);
    setAppError(null);
    void clearSessionWithResult().then((res) => {
      if (!res.ok && !res.unavailable) {
        console.error('[App] Failed to clear IndexedDB session:', res.error);
        setAppError({
          stage: 'persist',
          message: 'ล้างข้อมูลบนหน้าจอแล้ว แต่ไม่สามารถลบ Session เก่าออกจาก IndexedDB ได้',
          retryable: false,
          relatedTarget: 'ขั้นตอน: ล้าง Session ใน IndexedDB',
          technicalDetail: res.error,
        });
      }
    });
  };

  const handleSaveRecipe = async (name: string) => {
    if (!orderCsv || !payoutCsv) return;
    setAppError(null);
    const now = Date.now();
    const confirmedSheets = extractConfirmedSheetsFromFiles(
      orderFiles,
      payoutFiles,
      bankFiles
    );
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
      confirmedSheets,
      createdAt: now,
      updatedAt: now,
    };
    const persistFn = async () => {
      const res = await saveRecipeWithResult(recipe);
      if (!res.ok && !res.unavailable) {
        console.error('[App] Failed to save recipe:', res.error);
        lastFailedPersistRef.current = persistFn;
        setAppError({
          stage: 'persist',
          message: `ไม่สามารถบันทึก Mapping Recipe "${name}" ลง IndexedDB ได้`,
          retryable: true,
          relatedTarget: `Recipe: ${name}`,
          technicalDetail: res.error,
        });
        return;
      }
      setRecipes((prev) => [recipe, ...prev.filter((r) => r.id !== recipe.id)]);
      setActiveRecipeId(recipe.id);
    };
    await persistFn();
  };

  const handleUpdateActiveRecipe = async () => {
    if (!activeRecipe || !orderCsv || !payoutCsv) return;
    setAppError(null);
    const confirmedSheets =
      extractConfirmedSheetsFromFiles(orderFiles, payoutFiles, bankFiles) ??
      activeRecipe.confirmedSheets;
    const updated: MappingRecipe = {
      ...activeRecipe,
      mapping,
      toleranceSatang,
      schemaSignature: {
        orderHeaders: orderCsv.headers,
        payoutHeaders: payoutCsv.headers,
        bankHeaders: bankCsv?.headers ?? [],
      },
      confirmedSheets,
      updatedAt: Date.now(),
    };
    const persistFn = async () => {
      const res = await saveRecipeWithResult(updated);
      if (!res.ok && !res.unavailable) {
        console.error('[App] Failed to update recipe:', res.error);
        lastFailedPersistRef.current = persistFn;
        setAppError({
          stage: 'persist',
          message: `ไม่สามารถอัปเดต Mapping Recipe "${updated.name}" ลง IndexedDB ได้`,
          retryable: true,
          relatedTarget: `Recipe: ${updated.name}`,
          technicalDetail: res.error,
        });
        return;
      }
      setRecipes((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
    };
    await persistFn();
  };

  const handleSelectRecipe = (recipeId: string) => {
    setAppError(null);
    setMappingConfirmed(false);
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
    setAppError(null);
    const persistFn = async () => {
      const res = await deleteRecipeWithResult(recipeId);
      if (!res.ok && !res.unavailable) {
        console.error('[App] Failed to delete recipe:', res.error);
        lastFailedPersistRef.current = persistFn;
        setAppError({
          stage: 'persist',
          message: 'ไม่สามารถลบ Mapping Recipe ออกจาก IndexedDB ได้',
          retryable: true,
          relatedTarget: `Recipe ID: ${recipeId}`,
          technicalDetail: res.error,
        });
        return;
      }
      setRecipes((prev) => prev.filter((r) => r.id !== recipeId));
      if (activeRecipeId === recipeId) {
        setActiveRecipeId(null);
      }
    };
    await persistFn();
  };

  const bothValid = Boolean(
    orderCsv && !orderCsv.fatalError && payoutCsv && !payoutCsv.fatalError
  );
  const hasBankFatalError = Boolean(bankCsv?.fatalError);

  const dryRunReport = useMemo(() => {
    if (!bothValid || !orderCsv || !payoutCsv) return null;
    return runDryRunValidation(
      orderCsv,
      payoutCsv,
      mapping,
      hasBankFatalError ? null : bankCsv
    );
  }, [bothValid, orderCsv, payoutCsv, mapping, bankCsv, hasBankFatalError]);

  const handleChangeMapping = (nextMapping: ColumnMapping) => {
    setMappingConfirmed(false);
    setMapping(nextMapping);
  };

  const handleChangeTolerance = (satang: number) => {
    setMappingConfirmed(false);
    setToleranceSatang(satang);
  };

  const handleConfirmMapping = () => {
    if (!dryRunReport?.canReconcile) return;
    setAppError(null);
    setMappingConfirmed(true);
  };

  // Run reconciliation inside Web Worker ONLY after Dry-Run passes AND user confirms mapping
  useEffect(() => {
    if (
      !bothValid ||
      !orderCsv ||
      !payoutCsv ||
      hasBankFatalError ||
      !mappingConfirmed ||
      !dryRunReport?.canReconcile
    ) {
      coordinatorRef.current?.invalidate();
      return;
    }

    const fileNames = [
      ...orderFiles.map((f) => f.fileName),
      ...payoutFiles.map((f) => f.fileName),
      ...bankFiles.map((f) => f.fileName),
    ]
      .filter(Boolean)
      .slice(0, 4)
      .join(', ');

    void coordinatorRef.current?.run(
      () => reconcileInWorker(orderCsv, payoutCsv, mapping, toleranceSatang, bankCsv),
      fileNames ? `ไฟล์: ${fileNames}` : 'ขั้นตอน: ประมวลผลกระทบยอด (Web Worker)'
    );
  }, [
    bothValid,
    hasBankFatalError,
    mappingConfirmed,
    dryRunReport?.canReconcile,
    orderCsv,
    payoutCsv,
    bankCsv,
    orderFiles,
    payoutFiles,
    bankFiles,
    mapping,
    toleranceSatang,
    reconcileRetryNonce,
  ]);

  const handleRetryAppError = () => {
    if (!appError) return;
    const stage = appError.stage;
    setAppError(null);
    if (stage === 'parse' && lastFailedParseRef.current) {
      const { files, side } = lastFailedParseRef.current;
      void handleAddFiles(files, side);
    } else if (stage === 'reconcile') {
      setReconcileRetryNonce((n) => n + 1);
    } else if (stage === 'restore') {
      setRestoreRetryNonce((n) => n + 1);
    } else if (stage === 'persist' && lastFailedPersistRef.current) {
      void lastFailedPersistRef.current();
    }
  };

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

        {/* Fatal / Operation Error Banner (separate from non-fatal data warnings) */}
        {appError && (
          <AppErrorBanner
            error={appError}
            onRetry={appError.retryable ? handleRetryAppError : undefined}
            onDismiss={() => setAppError(null)}
          />
        )}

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

        {/* Step 2: Column Mapping, Confidence, Dry-Run, Saved Recipes & Schema Drift */}
        {bothValid && orderCsv && payoutCsv && dryRunReport && (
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
            dryRunReport={dryRunReport}
            mappingConfirmed={mappingConfirmed}
            isReconciling={isReconciling}
            onConfirmMapping={handleConfirmMapping}
            onChangeMapping={handleChangeMapping}
            onChangeTolerance={handleChangeTolerance}
            onSaveRecipe={(name) => void handleSaveRecipe(name)}
            onUpdateActiveRecipe={() => void handleUpdateActiveRecipe()}
            onSelectRecipe={handleSelectRecipe}
            onDeleteRecipe={(id) => void handleDeleteRecipe(id)}
          />
        )}

        {/* Step 3 & 4: Summary KPIs & Reconciliation Table */}
        {bothValid &&
          !hasBankFatalError &&
          mappingConfirmed &&
          dryRunReport?.canReconcile &&
          reconcileResult &&
          hasRequiredMapping && (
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

      <FileScanPreviewModal
        pendingQueue={pendingImports}
        isWorking={isPreviewWorking}
        onSelectSheet={handleSelectPreviewSheet}
        onChangeHeaderRow={(id, sheet, idx) => void handleChangePreviewHeaderRow(id, sheet, idx)}
        onConfirm={(id, sheet, idx) => void handleConfirmPreviewImport(id, sheet, idx)}
        onCancel={handleCancelPreviewImport}
        onCancelAll={handleCancelAllPreviewImports}
      />
    </div>
  );
}
