import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { ParsedCsv } from '../types/reconciliation';

interface FileDropZoneProps {
  side: 'order' | 'payout' | 'bank';
  title: string;
  subtitle: string;
  files: ParsedCsv[];
  mergedCsv: ParsedCsv | null;
  isLoading: boolean;
  disabled?: boolean;
  onFilesAdded: (files: File[]) => void;
  onRemoveFile: (index: number) => void;
  onClearAll: () => void;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const FileDropZone: React.FC<FileDropZoneProps> = ({
  side,
  title,
  subtitle,
  files,
  mergedCsv,
  isLoading,
  disabled = false,
  onFilesAdded,
  onRemoveFile,
  onClearAll,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [showMergeDetails, setShowMergeDetails] = useState(false);

  const inputId = `csv-xlsx-upload-${side}`;
  const interactionDisabled = isLoading || disabled;

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (interactionDisabled) return;
    const dropped = Array.from(e.dataTransfer.files ?? []);
    if (dropped.length > 0) {
      onFilesAdded(dropped);
    }
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (interactionDisabled) return;
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (interactionDisabled) {
      e.target.value = '';
      return;
    }
    const selected = Array.from(e.target.files ?? []);
    if (selected.length > 0) {
      onFilesAdded(selected);
    }
    e.target.value = '';
  };

  const hasFatalError = Boolean(mergedCsv?.fatalError);
  const isLoadedClean = Boolean(mergedCsv && !mergedCsv.fatalError);
  const mergeReport = mergedCsv?.mergeReport;

  return (
    <div
      onDrop={handleDrop}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      className={`rounded-xl border bg-white p-5 transition-colors duration-150 ${
        isDragging
          ? 'border-blue-600 bg-blue-50/40'
          : hasFatalError
            ? 'border-red-300 bg-red-50/30'
            : isLoadedClean
              ? 'border-slate-300'
              : 'border-slate-200 hover:border-slate-300'
      }`}
    >
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        multiple
        disabled={interactionDisabled}
        accept=".csv,.xlsx,.xls,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
        onChange={handleFileChange}
        className="sr-only"
      />

      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>
        </div>

        {files.length > 0 && (
          <button
            type="button"
            disabled={interactionDisabled}
            onClick={onClearAll}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 whitespace-nowrap"
            aria-label={`ล้างไฟล์${title}`}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            <span>ล้างทั้งหมด</span>
          </button>
        )}
      </div>

      {files.length === 0 ? (
        <div className="mt-4">
          <label
            htmlFor={inputId}
            className={`flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50/60 px-4 py-6 text-center transition-colors ${
              interactionDisabled
                ? 'cursor-not-allowed opacity-60'
                : 'cursor-pointer hover:border-blue-500 hover:bg-blue-50/30'
            }`}
          >
            <Upload className="h-5 w-5 text-slate-500" aria-hidden="true" />
            <span className="mt-2 text-sm font-medium text-slate-800">
              {isLoading
                ? 'กำลังประมวลผลไฟล์ใน Web Worker...'
                : disabled
                  ? 'รอให้คำสั่งปัจจุบันเสร็จสิ้นก่อน...'
                  : 'คลิกเพื่อเลือกหลายไฟล์ (.csv / .xlsx) หรือลากมาวาง'}
            </span>
            <span className="mt-1 text-xs text-slate-500">
              {side === 'bank'
                ? 'รองรับไฟล์ Statement ธนาคาร (.csv ≤ 20 MB, .xlsx ≤ 10 MB)'
                : 'รองรับ Shopee, TikTok Shop, Lazada (.csv ≤ 20 MB, .xlsx ≤ 10 MB ต่อไฟล์)'}
            </span>
          </label>
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          {hasFatalError && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
                <span>{mergedCsv?.fatalError}</span>
              </div>
            </div>
          )}

          {/* Individual Uploaded Files List */}
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-slate-50/50">
            {files.map((f, idx) => (
              <li
                key={`${f.fileName}-${idx}`}
                className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
              >
                <div className="flex min-w-0 items-center gap-2">
                  {f.fatalError ? (
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 text-red-600" aria-hidden="true" />
                  ) : (
                    <FileSpreadsheet
                      className="h-3.5 w-3.5 shrink-0 text-emerald-700"
                      aria-hidden="true"
                    />
                  )}
                  <div className="min-w-0">
                    <div className="truncate font-medium text-slate-900" title={f.fileName}>
                      {f.fileName}
                    </div>
                    <div className="text-[11px] text-slate-500 tabular-nums">
                      {f.fatalError ? (
                        <span className="text-red-700">{f.fatalError}</span>
                      ) : (
                        <>
                          {f.rows.length.toLocaleString('th-TH')} แถว · {f.headers.length} คอลัมน์ ·{' '}
                          {formatFileSize(f.fileSize)}
                          {f.sheetName ? ` · ชีต "${f.sheetName}"` : ''}
                          {f.encoding && f.format === 'csv' ? ` · ${f.encoding.toUpperCase()}` : ''}
                          {typeof f.headerRowIndex === 'number' && f.headerRowIndex > 0
                            ? ` · หัวตารางแถว ${f.headerRowIndex + 1}`
                            : ''}
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={interactionDisabled}
                  onClick={() => onRemoveFile(idx)}
                  className="shrink-0 rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-red-700 disabled:opacity-40"
                  aria-label={`ลบไฟล์ ${f.fileName}`}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>

          {/* Summary + Add More Files */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {isLoadedClean && mergedCsv && (
              <div className="flex items-center gap-1.5 text-xs text-slate-600 tabular-nums">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
                <span>
                  รวม {mergedCsv.rows.length.toLocaleString('th-TH')} แถว ·{' '}
                  {mergedCsv.headers.length} คอลัมน์
                </span>
              </div>
            )}

            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={interactionDisabled}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isLoading ? 'กำลังอ่าน...' : 'เพิ่มไฟล์อีก (.csv/.xlsx)'}</span>
            </button>
          </div>

          {/* Explainable Schema Merge Details */}
          {mergeReport && mergeReport.rules.length > 0 && (
            <div className="border-t border-slate-100 pt-2.5">
              <button
                type="button"
                onClick={() => setShowMergeDetails((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"
              >
                <span>
                  {showMergeDetails
                    ? 'ซ่อนคำอธิบายการรวม Schema'
                    : `อธิบายการรวม Schema ต่างไฟล์ (${mergeReport.rules.length} กฎ)`}
                </span>
                {showMergeDetails ? (
                  <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>

              {showMergeDetails && (
                <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-[11px] text-slate-700">
                  {mergeReport.rules.map((rule, rIdx) => (
                    <li key={`${rule.sourceFile}-${rule.sourceHeader}-${rIdx}`}>
                      <span className="font-semibold text-slate-900">
                        [{rule.ruleType}]
                      </span>{' '}
                      {rule.explanation}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
