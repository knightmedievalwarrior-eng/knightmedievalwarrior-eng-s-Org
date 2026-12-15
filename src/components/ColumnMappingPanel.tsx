import React, { useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Play,
  Save,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import type {
  BreakdownFieldKey,
  ColumnMapping,
  DryRunValidationReport,
  MappingAssessment,
  MappingConfidence,
  MappingRecipe,
  OrderMultiRowMode,
  ParsedCsv,
  RowWarning,
  SchemaDriftReport,
} from '../types/reconciliation';
import { BREAKDOWN_LABELS } from '../utils/reconcileEngine';

interface ColumnMappingPanelProps {
  orderCsv: ParsedCsv;
  payoutCsv: ParsedCsv;
  bankCsv: ParsedCsv | null;
  mapping: ColumnMapping;
  toleranceSatang: number;
  warnings: RowWarning[];
  recipes: MappingRecipe[];
  activeRecipeId: string | null;
  schemaDrift: SchemaDriftReport | null;
  dryRunReport: DryRunValidationReport;
  mappingConfirmed: boolean;
  isReconciling: boolean;
  isBusy?: boolean;
  scaleBlocked?: boolean;
  onConfirmMapping: () => void;
  onChangeMapping: (next: ColumnMapping) => void;
  onChangeTolerance: (satang: number) => void;
  onSaveRecipe: (name: string) => void;
  onUpdateActiveRecipe: () => void;
  onSelectRecipe: (recipeId: string) => void;
  onDeleteRecipe: (recipeId: string) => void;
}

const CONFIDENCE_STYLE: Record<
  MappingConfidence,
  { badge: string; border: string; label: string }
> = {
  high: {
    badge: 'bg-emerald-100 text-emerald-800',
    border: 'border-slate-300',
    label: 'High',
  },
  medium: {
    badge: 'bg-blue-100 text-blue-800',
    border: 'border-blue-300',
    label: 'Medium',
  },
  low: {
    badge: 'bg-amber-100 text-amber-900',
    border: 'border-amber-400',
    label: 'Low',
  },
  blocked: {
    badge: 'bg-red-100 text-red-800',
    border: 'border-red-400',
    label: 'Blocked',
  },
};

function renderFieldAssessment(assessment?: MappingAssessment) {
  if (!assessment) return null;
  const style = CONFIDENCE_STYLE[assessment.confidence];
  const parsePct =
    assessment.parseRate !== undefined ? Math.round(assessment.parseRate * 100) : null;

  return (
    <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50/80 p-2.5 text-[11px]">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span
          className={`inline-flex items-center rounded px-1.5 py-0.5 font-semibold ${style.badge}`}
        >
          ความมั่นใจ: {style.label}
        </span>
        <div className="flex items-center gap-2 text-slate-600 tabular-nums">
          {parsePct !== null && <span>อ่านได้ {parsePct}%</span>}
          {assessment.duplicateRate !== undefined && assessment.duplicateRate > 0 && (
            <span>ซ้ำ {Math.round(assessment.duplicateRate * 100)}%</span>
          )}
        </div>
      </div>

      {assessment.reasons.length > 0 && (
        <p className="mt-1.5 leading-snug text-slate-600">
          {assessment.reasons[0]}
        </p>
      )}

      {assessment.sampleValues.length > 0 && (
        <div className="mt-1.5">
          <span className="text-[10px] font-medium text-slate-500">ตัวอย่างค่าดิบ: </span>
          <div className="mt-0.5 flex flex-wrap gap-1">
            {assessment.sampleValues.map((val, idx) => (
              <code
                key={`${val}-${idx}`}
                className="max-w-[140px] truncate rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-800"
                title={val}
              >
                {val}
              </code>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export const ColumnMappingPanel: React.FC<ColumnMappingPanelProps> = ({
  orderCsv,
  payoutCsv,
  bankCsv,
  mapping,
  toleranceSatang,
  warnings,
  recipes,
  activeRecipeId,
  schemaDrift,
  dryRunReport,
  mappingConfirmed,
  isReconciling,
  isBusy = false,
  scaleBlocked = false,
  onConfirmMapping,
  onChangeMapping,
  onChangeTolerance,
  onSaveRecipe,
  onUpdateActiveRecipe,
  onSelectRecipe,
  onDeleteRecipe,
}) => {
  const [showOptional, setShowOptional] = useState(false);
  const [showBreakdownCols, setShowBreakdownCols] = useState(false);
  const [showWarnings, setShowWarnings] = useState(false);
  const [showSamplePairs, setShowSamplePairs] = useState(true);
  const [recipeNameInput, setRecipeNameInput] = useState('');

  const assessmentByField = new Map<string, MappingAssessment>(
    dryRunReport.assessments.map((a) => [a.field, a])
  );

  const missingRequiredMapping =
    !mapping.orderKeyCol ||
    !mapping.orderAmountCol ||
    !mapping.payoutKeyCol ||
    !mapping.payoutAmountCol;

  const updateField = <K extends keyof ColumnMapping>(
    field: K,
    value: ColumnMapping[K]
  ) => {
    onChangeMapping({ ...mapping, [field]: value });
  };

  const updateBreakdownField = (field: BreakdownFieldKey, value: string) => {
    onChangeMapping({
      ...mapping,
      breakdownCols: {
        ...mapping.breakdownCols,
        [field]: value,
      },
    });
  };

  const handleSaveNewRecipe = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = recipeNameInput.trim();
    if (!trimmed) return;
    onSaveRecipe(trimmed);
    setRecipeNameInput('');
  };

  const combinedHeaders = Array.from(
    new Set([...payoutCsv.headers, ...orderCsv.headers])
  );
  const mappedBreakdownCount = Object.values(mapping.breakdownCols).filter(Boolean).length;

  const orderKeyAssm = assessmentByField.get('orderKeyCol');
  const orderAmtAssm = assessmentByField.get('orderAmountCol');
  const payoutKeyAssm = assessmentByField.get('payoutKeyCol');
  const payoutAmtAssm = assessmentByField.get('payoutAmountCol');

  return (
    <section
      id="mapping-section"
      aria-labelledby="mapping-heading"
      className="rounded-xl border border-slate-200 bg-white p-5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 id="mapping-heading" className="text-base font-semibold text-slate-900">
            จับคู่คอลัมน์ ความมั่นใจ และผลตรวจ Dry-Run
          </h2>
          <p className="mt-0.5 text-sm text-slate-500">
            ตรวจสอบความมั่นใจ ตัวอย่างค่าดิบ และสถิติ Dry-Run ก่อนกดยืนยันกระทบยอด (พบ Breakdown {mappedBreakdownCount}/13 ฟิลด์)
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowOptional((v) => !v)}
          className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap sm:self-auto"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
          <span>
            {showOptional
              ? 'ซ่อนตัวเลือกเสริม'
              : 'ตั้งค่า Settlement, Bank & ฟิลด์ส่วนต่าง (13 ฟิลด์)'}
          </span>
          {showOptional ? (
            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>
      </div>

      {/* Saved Mapping Recipes Bar */}
      <div className="mt-4 flex flex-col gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <Bookmark className="h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" />
          <label htmlFor="recipe-select" className="text-xs font-semibold text-slate-800">
            สูตรที่บันทึกไว้ (IndexedDB):
          </label>
          <select
            id="recipe-select"
            value={activeRecipeId ?? ''}
            onChange={(e) => onSelectRecipe(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
          >
            <option value="">-- ตรวจจับอัตโนมัติ (ไม่ใช้สูตร) --</option>
            {recipes.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>

          {activeRecipeId && (
            <>
              <button
                type="button"
                onClick={onUpdateActiveRecipe}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
              >
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                <span>อัปเดตสูตรนี้</span>
              </button>
              <button
                type="button"
                onClick={() => onDeleteRecipe(activeRecipeId)}
                className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>ลบสูตร</span>
              </button>
            </>
          )}
        </div>

        <form onSubmit={handleSaveNewRecipe} className="flex items-center gap-2">
          <input
            type="text"
            value={recipeNameInput}
            onChange={(e) => setRecipeNameInput(e.target.value)}
            placeholder="ตั้งชื่อสูตรใหม่ เช่น Shopee รายเดือน..."
            aria-label="ตั้งชื่อสูตร Mapping Recipe ใหม่"
            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none sm:w-56"
          />
          <button
            type="submit"
            disabled={!recipeNameInput.trim()}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            <span>บันทึก Recipe</span>
          </button>
        </form>
      </div>

      {/* Schema Drift Warning */}
      {schemaDrift && schemaDrift.hasDrift && (
        <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
            <div className="space-y-1">
              <div className="font-semibold">
                ตรวจพบ Schema เปลี่ยนแปลงเทียบกับสูตร &ldquo;{schemaDrift.recipeName}&rdquo;
              </div>
              {schemaDrift.missingMappedColumns.length > 0 && (
                <div>
                  <span className="font-semibold text-red-800">คอลัมน์ที่เคยจับคู่หายไป: </span>
                  {schemaDrift.missingMappedColumns
                    .map((c) => `${c.fieldLabel} ("${c.expectedCol}")`)
                    .join(', ')}
                </div>
              )}
              {(schemaDrift.addedColumns.order.length > 0 ||
                schemaDrift.addedColumns.payout.length > 0 ||
                schemaDrift.addedColumns.bank.length > 0) && (
                <div>
                  <span className="font-semibold">คอลัมน์ใหม่ที่เพิ่มขึ้น: </span>
                  {[
                    schemaDrift.addedColumns.order.length > 0
                      ? `Order: ${schemaDrift.addedColumns.order.join(', ')}`
                      : '',
                    schemaDrift.addedColumns.payout.length > 0
                      ? `Payout: ${schemaDrift.addedColumns.payout.join(', ')}`
                      : '',
                    schemaDrift.addedColumns.bank.length > 0
                      ? `Bank: ${schemaDrift.addedColumns.bank.join(', ')}`
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' | ')}
                </div>
              )}
              {(schemaDrift.removedColumns.order.length > 0 ||
                schemaDrift.removedColumns.payout.length > 0 ||
                schemaDrift.removedColumns.bank.length > 0) && (
                <div>
                  <span className="font-semibold">คอลัมน์เดิมที่ถูกตัดออก: </span>
                  {[
                    schemaDrift.removedColumns.order.length > 0
                      ? `Order: ${schemaDrift.removedColumns.order.join(', ')}`
                      : '',
                    schemaDrift.removedColumns.payout.length > 0
                      ? `Payout: ${schemaDrift.removedColumns.payout.join(', ')}`
                      : '',
                    schemaDrift.removedColumns.bank.length > 0
                      ? `Bank: ${schemaDrift.removedColumns.bank.join(', ')}`
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' | ')}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {missingRequiredMapping && (
        <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
          <span>
            ไม่พบคอลัมน์รหัสอ้างอิงหรือคอลัมน์ยอดเงินครบทั้งสองไฟล์ กรุณาเลือกคอลัมน์ที่ต้องการด้านล่าง
          </span>
        </div>
      )}

      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label
            htmlFor="map-order-key"
            className="block text-xs font-medium text-slate-700"
          >
            Order: คอลัมน์รหัสอ้างอิง
          </label>
          <select
            id="map-order-key"
            value={mapping.orderKeyCol}
            onChange={(e) => updateField('orderKeyCol', e.target.value)}
            className={`mt-1.5 w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none ${
              orderKeyAssm
                ? CONFIDENCE_STYLE[orderKeyAssm.confidence].border
                : !mapping.orderKeyCol
                  ? 'border-amber-400'
                  : 'border-slate-300'
            }`}
          >
            <option value="">-- เลือกคอลัมน์ --</option>
            {orderCsv.headers.map((h) => (
              <option key={h} value={h}>
                {h}
              </option>
            ))}
          </select>
          {renderFieldAssessment(orderKeyAssm)}
        </div>

        <div>
          <label
            htmlFor="map-order-amt"
            className="block text-xs font-medium text-slate-700"
          >
            Order: คอลัมน์ยอดคาดหวัง
          </label>
          <select
            id="map-order-amt"
            value={mapping.orderAmountCol}
            onChange={(e) => updateField('orderAmountCol', e.target.value)}
            className={`mt-1.5 w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none ${
              orderAmtAssm
                ? CONFIDENCE_STYLE[orderAmtAssm.confidence].border
                : !mapping.orderAmountCol
                  ? 'border-amber-400'
                  : 'border-slate-300'
            }`}
          >
            <option value="">-- เลือกคอลัมน์ --</option>
            {orderCsv.headers.map((h) => (
              <option key={h} value={h}>
                {h}
              </option>
            ))}
          </select>
          {renderFieldAssessment(orderAmtAssm)}
        </div>

        <div>
          <label
            htmlFor="map-payout-key"
            className="block text-xs font-medium text-slate-700"
          >
            Payout: คอลัมน์รหัสอ้างอิง
          </label>
          <select
            id="map-payout-key"
            value={mapping.payoutKeyCol}
            onChange={(e) => updateField('payoutKeyCol', e.target.value)}
            className={`mt-1.5 w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none ${
              payoutKeyAssm
                ? CONFIDENCE_STYLE[payoutKeyAssm.confidence].border
                : !mapping.payoutKeyCol
                  ? 'border-amber-400'
                  : 'border-slate-300'
            }`}
          >
            <option value="">-- เลือกคอลัมน์ --</option>
            {payoutCsv.headers.map((h) => (
              <option key={h} value={h}>
                {h}
              </option>
            ))}
          </select>
          {renderFieldAssessment(payoutKeyAssm)}
        </div>

        <div>
          <label
            htmlFor="map-payout-amt"
            className="block text-xs font-medium text-slate-700"
          >
            Payout: คอลัมน์ยอดโอนจริง
          </label>
          <select
            id="map-payout-amt"
            value={mapping.payoutAmountCol}
            onChange={(e) => updateField('payoutAmountCol', e.target.value)}
            className={`mt-1.5 w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none ${
              payoutAmtAssm
                ? CONFIDENCE_STYLE[payoutAmtAssm.confidence].border
                : !mapping.payoutAmountCol
                  ? 'border-amber-400'
                  : 'border-slate-300'
            }`}
          >
            <option value="">-- เลือกคอลัมน์ --</option>
            {payoutCsv.headers.map((h) => (
              <option key={h} value={h}>
                {h}
              </option>
            ))}
          </select>
          {renderFieldAssessment(payoutAmtAssm)}
        </div>
      </div>

      {/* Dry-Run Validation Report & Confirmation Gate */}
      <div
        className={`mt-5 rounded-xl border p-4 ${
          !dryRunReport.canReconcile
            ? 'border-red-300 bg-red-50/40'
            : mappingConfirmed
              ? 'border-emerald-200 bg-emerald-50/35'
              : 'border-blue-200 bg-blue-50/40'
        }`}
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              {!dryRunReport.canReconcile ? (
                <ShieldAlert className="h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
              ) : (
                <CheckCircle2
                  className={`h-4 w-4 shrink-0 ${
                    mappingConfirmed ? 'text-emerald-600' : 'text-blue-700'
                  }`}
                  aria-hidden="true"
                />
              )}
              <h3 className="text-sm font-semibold text-slate-900">
                ผลตรวจ Dry-Run ก่อนเริ่มกระทบยอด
              </h3>
            </div>
            <p className="mt-0.5 text-xs text-slate-600">
              {!dryRunReport.canReconcile
                ? 'พบข้อผิดพลาดในคอลัมน์จำเป็นหรือข้อมูลไม่เพียงพอ ระบบจึงยังไม่เริ่มคำนวณเพื่อป้องกันผลลัพธ์ผิดพลาด'
                : mappingConfirmed
                  ? 'ยืนยันการจับคู่คอลัมน์รอบนี้แล้ว และกำลังแสดงผลกระทบยอดจากตารางด้านล่าง'
                  : 'กรุณาตรวจสอบตัวเลข Dry-Run และตัวอย่างค่าดิบด้านล่าง แล้วกดยืนยันเพื่อเริ่มคำนวณกระทบยอด'}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {dryRunReport.sampleRowPairs.length > 0 && (
              <button
                type="button"
                onClick={() => setShowSamplePairs((v) => !v)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                {showSamplePairs ? 'ซ่อนตัวอย่างค่าดิบ' : 'ดูตัวอย่างค่าดิบ'}
              </button>
            )}

            <button
              type="button"
              disabled={
                !dryRunReport.canReconcile ||
                mappingConfirmed ||
                isReconciling ||
                isBusy ||
                scaleBlocked
              }
              onClick={onConfirmMapping}
              className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                mappingConfirmed && dryRunReport.canReconcile && !scaleBlocked
                  ? 'bg-emerald-700 text-white opacity-90 cursor-default'
                  : 'bg-blue-700 text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-300'
              }`}
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {scaleBlocked
                  ? 'ข้อมูลเกินขีดจำกัด (กรุณาแบ่งไฟล์)'
                  : isReconciling || isBusy
                    ? 'กำลังประมวลผล...'
                    : mappingConfirmed && dryRunReport.canReconcile
                      ? 'ยืนยัน Mapping แล้ว'
                      : 'ยืนยัน Mapping และเริ่มกระทบยอด'}
              </span>
            </button>
          </div>
        </div>

        {!dryRunReport.canReconcile && dryRunReport.blockingReasons.length > 0 && (
          <ul className="mt-3 list-disc space-y-1 rounded-lg border border-red-200 bg-white px-6 py-2.5 text-xs text-red-800">
            {dryRunReport.blockingReasons.map((reason, idx) => (
              <li key={idx}>{reason}</li>
            ))}
          </ul>
        )}

        {/* Dry-Run Side Metrics Grid */}
        <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-3">
          <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs">
            <div className="font-semibold text-slate-900">
              Order ({dryRunReport.order.totalRows.toLocaleString('th-TH')} แถว)
            </div>
            <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 tabular-nums">
              <dt className="text-slate-500">Key อ่านได้:</dt>
              <dd className="text-right font-semibold text-slate-900">
                {Math.round(dryRunReport.order.keyReadableRate * 100)}%
              </dd>
              <dt className="text-slate-500">Amount อ่านได้:</dt>
              <dd className="text-right font-semibold text-slate-900">
                {Math.round(dryRunReport.order.amountParseRate * 100)}%
              </dd>
              <dt className="text-slate-500">Duplicate Key:</dt>
              <dd className="text-right font-medium text-slate-800">
                {dryRunReport.order.duplicateKeyCount.toLocaleString('th-TH')} key (
                {dryRunReport.order.duplicateKeyRowCount.toLocaleString('th-TH')} แถว)
              </dd>
              <dt className="text-slate-500">Negative / Zero:</dt>
              <dd className="text-right font-medium text-slate-800">
                -{dryRunReport.order.negativeAmountCount.toLocaleString('th-TH')} · 0:{' '}
                {dryRunReport.order.zeroAmountCount.toLocaleString('th-TH')}
              </dd>
              <dt className="text-slate-500">ถูก Quarantine:</dt>
              <dd
                className={`text-right font-semibold ${
                  dryRunReport.order.quarantinedRowCount > 0 ? 'text-amber-700' : 'text-emerald-700'
                }`}
              >
                {dryRunReport.order.quarantinedRowCount.toLocaleString('th-TH')} แถว
              </dd>
            </dl>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs">
            <div className="font-semibold text-slate-900">
              Payout ({dryRunReport.payout.totalRows.toLocaleString('th-TH')} แถว)
            </div>
            <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 tabular-nums">
              <dt className="text-slate-500">Key อ่านได้:</dt>
              <dd className="text-right font-semibold text-slate-900">
                {Math.round(dryRunReport.payout.keyReadableRate * 100)}%
              </dd>
              <dt className="text-slate-500">Amount อ่านได้:</dt>
              <dd className="text-right font-semibold text-slate-900">
                {Math.round(dryRunReport.payout.amountParseRate * 100)}%
              </dd>
              <dt className="text-slate-500">Duplicate Key:</dt>
              <dd className="text-right font-medium text-slate-800">
                {dryRunReport.payout.duplicateKeyCount.toLocaleString('th-TH')} key (
                {dryRunReport.payout.duplicateKeyRowCount.toLocaleString('th-TH')} แถว)
              </dd>
              <dt className="text-slate-500">Negative / Zero:</dt>
              <dd className="text-right font-medium text-slate-800">
                -{dryRunReport.payout.negativeAmountCount.toLocaleString('th-TH')} · 0:{' '}
                {dryRunReport.payout.zeroAmountCount.toLocaleString('th-TH')}
              </dd>
              <dt className="text-slate-500">ถูก Quarantine:</dt>
              <dd
                className={`text-right font-semibold ${
                  dryRunReport.payout.quarantinedRowCount > 0 ? 'text-amber-700' : 'text-emerald-700'
                }`}
              >
                {dryRunReport.payout.quarantinedRowCount.toLocaleString('th-TH')} แถว
              </dd>
            </dl>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs">
            <div className="font-semibold text-slate-900">ประมาณการจับคู่เบื้องต้น</div>
            <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 tabular-nums">
              <dt className="text-slate-500">ออเดอร์ที่พบ Payout:</dt>
              <dd className="text-right font-semibold text-emerald-700">
                {dryRunReport.estimatedMatchedKeyCount.toLocaleString('th-TH')} ออเดอร์
              </dd>
              <dt className="text-slate-500">Order ที่ไม่มี Payout:</dt>
              <dd
                className={`text-right font-semibold ${
                  dryRunReport.estimatedOrdersWithoutPayoutCount > 0
                    ? 'text-amber-700'
                    : 'text-slate-800'
                }`}
              >
                {dryRunReport.estimatedOrdersWithoutPayoutCount.toLocaleString('th-TH')} ออเดอร์
              </dd>
              <dt className="text-slate-500">Payout ไม่มี Order:</dt>
              <dd className="text-right font-medium text-slate-800">
                {dryRunReport.estimatedOrphanPayoutKeyCount.toLocaleString('th-TH')} รายการ
              </dd>
              {dryRunReport.bank && (
                <>
                  <dt className="text-slate-500">Bank อ่านยอดเข้าได้:</dt>
                  <dd className="text-right font-semibold text-slate-900">
                    {Math.round(dryRunReport.bank.amountParseRate * 100)}% (
                    {dryRunReport.bank.totalRows.toLocaleString('th-TH')} แถว)
                  </dd>
                </>
              )}
            </dl>
          </div>
        </div>

        {/* Raw Sample Value Comparison Table */}
        {showSamplePairs && dryRunReport.sampleRowPairs.length > 0 && (
          <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 text-[11px] font-semibold text-slate-700">
                <tr>
                  <th className="px-3 py-2">แถว</th>
                  <th className="px-3 py-2">Order Key ({mapping.orderKeyCol || '-'})</th>
                  <th className="px-3 py-2">Order Amount ({mapping.orderAmountCol || '-'})</th>
                  <th className="px-3 py-2">คู่ใน Payout ({mapping.payoutKeyCol || '-'})</th>
                  <th className="px-3 py-2">Payout Amount ({mapping.payoutAmountCol || '-'})</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono text-[11px] tabular-nums">
                {dryRunReport.sampleRowPairs.map((pair) => (
                  <tr key={pair.rowNumber}>
                    <td className="px-3 py-1.5 text-slate-400">#{pair.rowNumber}</td>
                    <td className="px-3 py-1.5 text-slate-900">{pair.orderKey}</td>
                    <td className="px-3 py-1.5 text-slate-800">{pair.orderAmount}</td>
                    <td className="px-3 py-1.5 text-slate-700">{pair.payoutMatchedKey}</td>
                    <td className="px-3 py-1.5 text-slate-800">{pair.payoutAmount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showOptional && (
        <div className="mt-4 space-y-4 border-t border-slate-100 pt-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label htmlFor="map-payout-stl" className="block text-xs font-medium text-slate-600">
                Payout: คอลัมน์ Settlement ID
              </label>
              <select
                id="map-payout-stl"
                value={mapping.payoutSettlementIdCol}
                onChange={(e) => updateField('payoutSettlementIdCol', e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              >
                <option value="">-- ไม่ระบุ (จัดกลุ่มตามวันที่โอน) --</option>
                {payoutCsv.headers.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </select>
              {mapping.payoutSettlementIdCol &&
                renderFieldAssessment(assessmentByField.get('payoutSettlementIdCol'))}
            </div>

            <div>
              <label htmlFor="map-payout-date" className="block text-xs font-medium text-slate-600">
                Payout: วันที่โอน (Payout Date)
              </label>
              <select
                id="map-payout-date"
                value={mapping.payoutDateCol}
                onChange={(e) => updateField('payoutDateCol', e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              >
                <option value="">-- ไม่ระบุ --</option>
                {payoutCsv.headers.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </select>
              {mapping.payoutDateCol &&
                renderFieldAssessment(assessmentByField.get('payoutDateCol'))}
            </div>

            <div>
              <label htmlFor="map-payout-note" className="block text-xs font-medium text-slate-600">
                Payout: ประเภทรายการ / หมายเหตุ
              </label>
              <select
                id="map-payout-note"
                value={mapping.payoutNoteCol}
                onChange={(e) => updateField('payoutNoteCol', e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              >
                <option value="">-- ไม่ระบุ --</option>
                {payoutCsv.headers.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="map-order-date" className="block text-xs font-medium text-slate-600">
                Order: วันที่สั่งซื้อ (ตรวจ Cross-Period)
              </label>
              <select
                id="map-order-date"
                value={mapping.orderDateCol}
                onChange={(e) => updateField('orderDateCol', e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              >
                <option value="">-- ไม่ระบุ --</option>
                {orderCsv.headers.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </select>
              {mapping.orderDateCol &&
                renderFieldAssessment(assessmentByField.get('orderDateCol'))}
            </div>

            <div>
              <label htmlFor="map-order-status" className="block text-xs font-medium text-slate-600">
                Order: สถานะต้นทาง
              </label>
              <select
                id="map-order-status"
                value={mapping.orderStatusCol}
                onChange={(e) => updateField('orderStatusCol', e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              >
                <option value="">-- ไม่ระบุ --</option>
                {orderCsv.headers.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="multi-sku-mode" className="block text-xs font-medium text-slate-600">
                กรณี Order มีหลายแถว SKU
              </label>
              <select
                id="multi-sku-mode"
                value={mapping.orderMultiRowMode}
                onChange={(e) =>
                  updateField('orderMultiRowMode', e.target.value as OrderMultiRowMode)
                }
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              >
                <option value="auto">อัตโนมัติ (แนะนำ)</option>
                <option value="sum">รวมยอดทุกบรรทัด SKU</option>
                <option value="dedupe_order_total">ใช้ยอดรวมออเดอร์ครั้งเดียว (Shopee Total)</option>
              </select>
            </div>

            <div>
              <label htmlFor="tolerance-select" className="block text-xs font-medium text-slate-600">
                ความคลาดเคลื่อนที่ยอมรับได้
              </label>
              <select
                id="tolerance-select"
                value={toleranceSatang}
                onChange={(e) => onChangeTolerance(Number(e.target.value))}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none"
              >
                <option value={0}>0.00 บาท (ตรงทุกสตางค์)</option>
                <option value={1}>0.01 บาท (กันเศษปัดทศนิยม)</option>
                <option value={100}>1.00 บาท</option>
              </select>
            </div>
          </div>

          {bankCsv && !bankCsv.fatalError && (
            <div className="border-t border-slate-100 pt-4">
              <div className="mb-2 text-xs font-semibold text-slate-800">
                คอลัมน์ Bank Statement (จับคู่ Settlement → Bank Line)
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label htmlFor="map-bank-date" className="block text-xs font-medium text-slate-600">
                    Bank: คอลัมน์วันที่เงินเข้า
                  </label>
                  <select
                    id="map-bank-date"
                    value={mapping.bankDateCol}
                    onChange={(e) => updateField('bankDateCol', e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  >
                    <option value="">-- ไม่ระบุ --</option>
                    {bankCsv.headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                  {mapping.bankDateCol &&
                    renderFieldAssessment(assessmentByField.get('bankDateCol'))}
                </div>

                <div>
                  <label htmlFor="map-bank-amt" className="block text-xs font-medium text-slate-600">
                    Bank: คอลัมน์ยอดเงินเข้า (Credit)
                  </label>
                  <select
                    id="map-bank-amt"
                    value={mapping.bankAmountCol}
                    onChange={(e) => updateField('bankAmountCol', e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  >
                    <option value="">-- เลือกคอลัมน์ --</option>
                    {bankCsv.headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                  {renderFieldAssessment(assessmentByField.get('bankAmountCol'))}
                </div>

                <div>
                  <label htmlFor="map-bank-ref" className="block text-xs font-medium text-slate-600">
                    Bank: คอลัมน์อ้างอิง / รายละเอียด
                  </label>
                  <select
                    id="map-bank-ref"
                    value={mapping.bankRefCol}
                    onChange={(e) => updateField('bankRefCol', e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  >
                    <option value="">-- ไม่ระบุ --</option>
                    {bankCsv.headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                  {mapping.bankRefCol &&
                    renderFieldAssessment(assessmentByField.get('bankRefCol'))}
                </div>
              </div>
            </div>
          )}

          <div className="border-t border-slate-100 pt-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800">
                คอลัมน์แจกแจงส่วนต่าง 13 รายการ (ตรวจพบอัตโนมัติ {mappedBreakdownCount} ฟิลด์)
              </span>
              <button
                type="button"
                onClick={() => setShowBreakdownCols((v) => !v)}
                className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
              >
                {showBreakdownCols ? 'ซ่อนรายการ 13 ฟิลด์' : 'แสดง/ปรับแต่ง 13 ฟิลด์'}
              </button>
            </div>

            {showBreakdownCols && (
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {(Object.keys(BREAKDOWN_LABELS) as BreakdownFieldKey[]).map((field) => (
                  <div key={field}>
                    <label
                      htmlFor={`bd-${field}`}
                      className="block truncate text-xs font-medium text-slate-600"
                      title={BREAKDOWN_LABELS[field]}
                    >
                      {BREAKDOWN_LABELS[field]}
                    </label>
                    <select
                      id={`bd-${field}`}
                      value={mapping.breakdownCols[field]}
                      onChange={(e) => updateBreakdownField(field, e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                    >
                      <option value="">-- ไม่มีในไฟล์ --</option>
                      {combinedHeaders.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {warnings.length > 0 && (
        <div className="mt-4 border-t border-slate-100 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-medium text-amber-800">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
              <span className="tabular-nums">
                คัดออกเป็น Invalid / แจ้งเตือน {warnings.length.toLocaleString('th-TH')} รายการ (สามารถ Export เป็น error-report.csv ได้)
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowWarnings((v) => !v)}
              className="text-xs font-medium text-blue-700 hover:text-blue-800 hover:underline whitespace-nowrap"
            >
              {showWarnings ? 'ซ่อนรายละเอียด' : 'ดูรายการแถวที่คัดออก/ผิดปกติ'}
            </button>
          </div>

          {showWarnings && (
            <div className="mt-3 max-h-48 overflow-y-auto rounded-lg border border-amber-200 bg-amber-50/50 p-3">
              <ul className="space-y-1.5 text-xs text-amber-950">
                {warnings.slice(0, 50).map((w, idx) => (
                  <li key={`${w.side}-${w.rowNumber}-${idx}`} className="flex items-start gap-2">
                    <span className="font-mono-tabular shrink-0 font-semibold text-amber-800">
                      [{w.side === 'order' ? 'Order' : w.side === 'payout' ? 'Payout' : 'Bank'}]
                    </span>
                    <span>{w.message}</span>
                  </li>
                ))}
              </ul>
              {warnings.length > 50 && (
                <p className="mt-2 text-xs text-amber-800">
                  แสดง 50 รายการแรก จากทั้งหมด {warnings.length.toLocaleString('th-TH')} รายการ
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
