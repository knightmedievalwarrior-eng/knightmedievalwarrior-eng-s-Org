import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Loader2,
  Minus,
  Plus,
  Table2,
  X,
} from 'lucide-react';
import type {
  CsvEncodingLabel,
  PendingFileImport,
  SheetCandidate,
} from '../types/reconciliation';

interface FileScanPreviewModalProps {
  pendingQueue: PendingFileImport[];
  isWorking: boolean;
  onSelectSheet: (importId: string, sheetName: string) => void;
  onChangeHeaderRow: (
    importId: string,
    sheetName: string,
    nextHeaderRowIndex: number
  ) => void;
  onConfirm: (
    importId: string,
    sheetName: string,
    headerRowIndex: number
  ) => void;
  onCancel: (importId: string) => void;
  onCancelAll: () => void;
}

const SIDE_LABEL: Record<PendingFileImport['side'], string> = {
  order: 'ฝั่งคำสั่งซื้อ (Order)',
  payout: 'ฝั่งยอดโอน/รายได้ (Payout)',
  bank: 'Statement ธนาคาร (Bank)',
};

const DELIMITER_LABEL: Record<string, string> = {
  ',': 'Comma (,)',
  ';': 'Semicolon (;)',
  '\t': 'Tab (\\t)',
};

const ENCODING_LABEL: Record<CsvEncodingLabel, string> = {
  'utf-8': 'UTF-8',
  'utf-8-bom': 'UTF-8 (BOM)',
  'windows-874': 'Windows-874 (TIS-620 ภาษาไทย)',
};

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const FileScanPreviewModal: React.FC<FileScanPreviewModalProps> = ({
  pendingQueue,
  isWorking,
  onSelectSheet,
  onChangeHeaderRow,
  onConfirm,
  onCancel,
  onCancelAll,
}) => {
  if (pendingQueue.length === 0) return null;

  const current = pendingQueue[0];
  const { scanResult, selectedSheetName, headerRowIndex } = current;
  const activeCandidate: SheetCandidate | undefined =
    scanResult.candidates.find((c) => c.sheetName === selectedSheetName) ??
    scanResult.candidates[0];

  const dataRowCount = activeCandidate
    ? Math.max(0, activeCandidate.nonEmptyRows - activeCandidate.headerRowIndex - 1)
    : 0;
  const isCandidateUsable = Boolean(
    !scanResult.fatalError &&
      activeCandidate &&
      activeCandidate.columnCount >= 2 &&
      dataRowCount >= 1
  );
  const parseRatePct =
    activeCandidate?.amountParseRate !== undefined
      ? Math.round(activeCandidate.amountParseRate * 100)
      : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="file-scan-preview-title"
    >
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 bg-slate-50 px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-blue-700">
              <span>{SIDE_LABEL[current.side]}</span>
              {pendingQueue.length > 1 && (
                <span className="rounded bg-blue-100 px-2 py-0.5 text-[11px] font-semibold text-blue-800">
                  รอตรวจสอบ {pendingQueue.length} ไฟล์
                </span>
              )}
            </div>
            <h2
              id="file-scan-preview-title"
              className="mt-1 flex items-center gap-2 truncate text-base font-bold text-slate-900 sm:text-lg"
              title={scanResult.fileName}
            >
              <FileSpreadsheet className="h-5 w-5 shrink-0 text-blue-700" aria-hidden="true" />
              <span className="truncate">{scanResult.fileName}</span>
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              ขนาดไฟล์ {formatFileSize(scanResult.fileSize)} · รูปแบบ{' '}
              {scanResult.format === 'xlsx' ? 'Excel (.xlsx/.xls)' : 'CSV'} · กรุณาตรวจสอบชีต หัวตาราง และตัวอย่างข้อมูลก่อนนำเข้าคำนวณ
            </p>
          </div>

          <button
            type="button"
            onClick={() => onCancel(current.id)}
            disabled={isWorking}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200 hover:text-slate-800 disabled:opacity-50"
            aria-label="ยกเลิกไฟล์นี้"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {scanResult.fatalError && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
                <div>
                  <div className="font-semibold">ไม่สามารถใช้งานไฟล์นี้ได้</div>
                  <p className="mt-1 text-xs text-red-800">{scanResult.fatalError}</p>
                </div>
              </div>
            </div>
          )}

          {/* Sheet selector for Excel workbooks */}
          {scanResult.format === 'xlsx' && scanResult.candidates.length > 0 && (
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700">
                  เลือกชีตที่ต้องการนำเข้า ({scanResult.candidates.length} ชีตในไฟล์)
                </span>
                {scanResult.recommendedSheetName && (
                  <span className="text-[11px] text-slate-500">
                    ระบบแนะนำเบื้องต้น: ชีต &ldquo;{scanResult.recommendedSheetName}&rdquo; (โปรดยืนยันก่อนใช้)
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {scanResult.candidates.map((cand) => {
                  const isSelected = cand.sheetName === activeCandidate?.sheetName;
                  const isRecommended = cand.sheetName === scanResult.recommendedSheetName;
                  const usable = cand.columnCount >= 2 && cand.nonEmptyRows >= 2;
                  return (
                    <button
                      key={cand.sheetName}
                      type="button"
                      disabled={isWorking}
                      onClick={() => onSelectSheet(current.id, cand.sheetName)}
                      className={`flex flex-col items-start rounded-lg border px-3 py-2.5 text-left transition-colors ${
                        isSelected
                          ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-600'
                          : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <span className="truncate text-xs font-semibold text-slate-900">
                          {cand.sheetName}
                        </span>
                        {isRecommended && (
                          <span className="shrink-0 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800">
                            แนะนำ
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-[11px] text-slate-600 tabular-nums">
                        {cand.nonEmptyRows.toLocaleString('th-TH')} แถว · {cand.columnCount} คอลัมน์
                        {cand.amountParseRate !== undefined && cand.nonEmptyRows >= 2 && (
                          <span> · ยอดเงิน {Math.round(cand.amountParseRate * 100)}%</span>
                        )}
                      </div>
                      {!usable && (
                        <div className="mt-0.5 text-[11px] text-amber-700">
                          ไม่พบตารางข้อมูลหลัก
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Scan metadata & quality indicators */}
          {activeCandidate && (
            <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 sm:grid-cols-4">
              {scanResult.format === 'csv' ? (
                <>
                  <div>
                    <div className="text-[11px] text-slate-500">รหัสอักขระ (Encoding)</div>
                    <div className="mt-0.5 text-xs font-semibold text-slate-900">
                      {scanResult.encoding ? ENCODING_LABEL[scanResult.encoding] : 'UTF-8'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">ตัวคั่นคอลัมน์ (Delimiter)</div>
                    <div className="mt-0.5 text-xs font-semibold text-slate-900">
                      {DELIMITER_LABEL[scanResult.delimiter] ?? `"${scanResult.delimiter}"`}
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <div className="text-[11px] text-slate-500">ชีตที่กำลังเลือก</div>
                    <div className="mt-0.5 truncate text-xs font-semibold text-slate-900">
                      {activeCandidate.sheetName}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">จำนวนแถวข้อมูล (ไม่รวมหัว)</div>
                    <div className="mt-0.5 text-xs font-semibold text-slate-900 tabular-nums">
                      {dataRowCount.toLocaleString('th-TH')} แถว ({activeCandidate.columnCount} คอลัมน์)
                    </div>
                  </div>
                </>
              )}

              <div>
                <div className="text-[11px] text-slate-500">คอลัมน์อ้างอิง / ยอดเงิน</div>
                <div className="mt-0.5 truncate text-xs font-medium text-slate-900">
                  {activeCandidate.keyCandidate ?? 'ไม่พบชัดเจน'} /{' '}
                  {activeCandidate.amountCandidate ?? 'ไม่พบชัดเจน'}
                </div>
              </div>

              <div>
                <div className="text-[11px] text-slate-500">อัตราแปลงยอดเงินสำเร็จ</div>
                <div
                  className={`mt-0.5 text-xs font-semibold tabular-nums ${
                    parseRatePct === null
                      ? 'text-slate-700'
                      : parseRatePct >= 85
                        ? 'text-emerald-700'
                        : 'text-amber-700'
                  }`}
                >
                  {parseRatePct !== null ? `${parseRatePct}%` : '-'}
                </div>
              </div>
            </div>
          )}

          {/* Header row index adjustment (useful for exports with banner rows above headers) */}
          {activeCandidate && activeCandidate.nonEmptyRows >= 2 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs">
              <div className="text-slate-700">
                <span className="font-semibold">แถวหัวตาราง (Header Row):</span>{' '}
                แถวที่ <span className="font-semibold tabular-nums">{headerRowIndex + 1}</span>{' '}
                <span className="text-slate-500">
                  (ปรับได้หากไฟล์มีแถวชื่อรายงานอยู่ด้านบน)
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={isWorking || headerRowIndex <= 0}
                  onClick={() =>
                    onChangeHeaderRow(
                      current.id,
                      activeCandidate.sheetName,
                      headerRowIndex - 1
                    )
                  }
                  className="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                  aria-label="เลื่อนแถวหัวตารางขึ้น"
                >
                  <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <span className="min-w-[3.5rem] text-center font-medium text-slate-900 tabular-nums">
                  แถว {headerRowIndex + 1}
                </span>
                <button
                  type="button"
                  disabled={isWorking || headerRowIndex >= activeCandidate.nonEmptyRows - 2}
                  onClick={() =>
                    onChangeHeaderRow(
                      current.id,
                      activeCandidate.sheetName,
                      headerRowIndex + 1
                    )
                  }
                  className="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                  aria-label="เลื่อนแถวหัวตารางลง"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {/* Candidate Warnings (Duplicate Headers, Low Amount Parse Rate, Summary Hint) */}
          {activeCandidate && activeCandidate.warnings.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
                <div className="space-y-1">
                  <div className="font-semibold">ข้อสังเกตจากการสแกนไฟล์</div>
                  <ul className="list-disc space-y-0.5 pl-4 text-amber-800">
                    {activeCandidate.warnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )}

          {/* Sample Rows Table Preview */}
          {activeCandidate && activeCandidate.headers.length > 0 && (
            <div>
              <div className="mb-2 flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                  <Table2 className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                  <span>
                    ตัวอย่างข้อมูล ({activeCandidate.sampleRows.length} แถวแรก จาก{' '}
                    {dataRowCount.toLocaleString('th-TH')} แถว)
                  </span>
                </span>
                <span className="text-[11px] text-slate-500">
                  แสดงครบทั้ง {activeCandidate.headers.length} คอลัมน์
                </span>
              </div>

              <div className="max-h-72 overflow-auto rounded-lg border border-slate-200">
                <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                  <thead className="sticky top-0 bg-slate-100 text-[11px] font-semibold text-slate-700">
                    <tr>
                      <th className="whitespace-nowrap border-r border-slate-200 px-2.5 py-2 text-slate-500">
                        #
                      </th>
                      {activeCandidate.headers.map((header, hIdx) => {
                        const isKey = header === activeCandidate.keyCandidate;
                        const isAmount = header === activeCandidate.amountCandidate;
                        return (
                          <th
                            key={`${header}-${hIdx}`}
                            className={`whitespace-nowrap px-3 py-2 ${
                              isKey
                                ? 'bg-blue-50 text-blue-900'
                                : isAmount
                                  ? 'bg-emerald-50 text-emerald-900'
                                  : ''
                            }`}
                          >
                            <div className="flex items-center gap-1.5">
                              <span>{header}</span>
                              {isKey && (
                                <span className="rounded bg-blue-100 px-1 py-0.5 text-[10px] font-medium text-blue-800">
                                  Key
                                </span>
                              )}
                              {isAmount && (
                                <span className="rounded bg-emerald-100 px-1 py-0.5 text-[10px] font-medium text-emerald-800">
                                  Amount
                                </span>
                              )}
                            </div>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {activeCandidate.sampleRows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={activeCandidate.headers.length + 1}
                          className="px-4 py-6 text-center text-xs text-slate-500"
                        >
                          ไม่พบแถวข้อมูลตัวอย่างใต้แถวหัวตารางที่เลือก
                        </td>
                      </tr>
                    ) : (
                      activeCandidate.sampleRows.map((row, rIdx) => (
                        <tr key={rIdx} className="hover:bg-slate-50/80">
                          <td className="whitespace-nowrap border-r border-slate-100 px-2.5 py-1.5 text-[11px] text-slate-400 tabular-nums">
                            {headerRowIndex + rIdx + 2}
                          </td>
                          {activeCandidate.headers.map((_, cIdx) => (
                            <td
                              key={cIdx}
                              className="max-w-[220px] truncate whitespace-nowrap px-3 py-1.5 text-slate-700 tabular-nums"
                              title={row[cIdx] ?? ''}
                            >
                              {row[cIdx] || <span className="text-slate-300">-</span>}
                            </td>
                          ))}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isWorking}
              onClick={() => onCancel(current.id)}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
            >
              ยกเลิกไฟล์นี้
            </button>
            {pendingQueue.length > 1 && (
              <button
                type="button"
                disabled={isWorking}
                onClick={onCancelAll}
                className="rounded-lg px-2.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-200 hover:text-slate-900 disabled:opacity-50"
              >
                ยกเลิกทั้งหมด ({pendingQueue.length})
              </button>
            )}
          </div>

          <div className="flex items-center gap-3">
            {!scanResult.fatalError && !isCandidateUsable && (
              <span className="text-xs text-red-700">
                ชีตนี้ยังไม่มีตารางข้อมูลที่อ่านได้ กรุณาเลือกชีตอื่นหรือปรับแถวหัวตาราง
              </span>
            )}
            <button
              type="button"
              disabled={isWorking || !isCandidateUsable || !activeCandidate}
              onClick={() => {
                if (!activeCandidate) return;
                onConfirm(
                  current.id,
                  activeCandidate.sheetName,
                  headerRowIndex
                );
              }}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-300"
            >
              {isWorking ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>กำลังนำเข้าข้อมูล...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {scanResult.format === 'xlsx' && activeCandidate
                      ? `ยืนยันใช้ชีต "${activeCandidate.sheetName}" เพื่อกระทบยอด`
                      : 'ยืนยันนำเข้าไฟล์นี้เพื่อกระทบยอด'}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
