import React, { useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  ChevronDown,
  ChevronUp,
  Save,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import type {
  BreakdownFieldKey,
  ColumnMapping,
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
  onChangeMapping: (next: ColumnMapping) => void;
  onChangeTolerance: (satang: number) => void;
  onSaveRecipe: (name: string) => void;
  onUpdateActiveRecipe: () => void;
  onSelectRecipe: (recipeId: string) => void;
  onDeleteRecipe: (recipeId: string) => void;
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
  const [recipeNameInput, setRecipeNameInput] = useState('');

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

  return (
    <section
      id="mapping-section"
      aria-labelledby="mapping-heading"
      className="rounded-xl border border-slate-200 bg-white p-5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 id="mapping-heading" className="text-base font-semibold text-slate-900">
            จับคู่คอลัมน์และสูตรการตั้งค่า (Mapping Recipe)
          </h2>
          <p className="mt-0.5 text-sm text-slate-500">
            บันทึกสูตรคอลัมน์ไว้ใช้ซ้ำทุกเดือน และเตือนทันทีหากหัวตารางไฟล์เดือนใหม่เปลี่ยนไป (พบ {mappedBreakdownCount}/13 ฟิลด์)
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
              !mapping.orderKeyCol ? 'border-amber-400' : 'border-slate-300'
            }`}
          >
            <option value="">-- เลือกคอลัมน์ --</option>
            {orderCsv.headers.map((h) => (
              <option key={h} value={h}>
                {h}
              </option>
            ))}
          </select>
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
              !mapping.orderAmountCol ? 'border-amber-400' : 'border-slate-300'
            }`}
          >
            <option value="">-- เลือกคอลัมน์ --</option>
            {orderCsv.headers.map((h) => (
              <option key={h} value={h}>
                {h}
              </option>
            ))}
          </select>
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
              !mapping.payoutKeyCol ? 'border-amber-400' : 'border-slate-300'
            }`}
          >
            <option value="">-- เลือกคอลัมน์ --</option>
            {payoutCsv.headers.map((h) => (
              <option key={h} value={h}>
                {h}
              </option>
            ))}
          </select>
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
              !mapping.payoutAmountCol ? 'border-amber-400' : 'border-slate-300'
            }`}
          >
            <option value="">-- เลือกคอลัมน์ --</option>
            {payoutCsv.headers.map((h) => (
              <option key={h} value={h}>
                {h}
              </option>
            ))}
          </select>
        </div>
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
