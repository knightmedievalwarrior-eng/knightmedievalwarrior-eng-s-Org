import React from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { BreakdownFieldKey, ReconcileSummary } from '../types/reconciliation';
import { formatBaht } from '../utils/csvParser';
import { BREAKDOWN_LABELS } from '../utils/reconcileEngine';

interface SummaryMetricsProps {
  summary: ReconcileSummary;
  onSelectIssuesFilter: () => void;
  onOpenSettlementView: () => void;
}

export const SummaryMetrics: React.FC<SummaryMetricsProps> = ({
  summary,
  onSelectIssuesFilter,
  onOpenSettlementView,
}) => {
  const diffColor =
    summary.totalDiffSatang === 0
      ? 'text-emerald-700'
      : summary.totalDiffSatang < 0
        ? 'text-red-700'
        : 'text-amber-700';

  const realizedDiffSatang = summary.provenPayoutSatang - summary.provenOrderSatang;

  const nonZeroBreakdown = (Object.keys(BREAKDOWN_LABELS) as BreakdownFieldKey[])
    .filter((k) => k !== 'bankPayoutSatang' && summary.breakdownTotals[k] !== 0)
    .map((k) => ({
      key: k,
      label: BREAKDOWN_LABELS[k].split(' (')[0],
      satang: summary.breakdownTotals[k],
    }));

  return (
    <section id="summary-section" aria-labelledby="summary-heading" className="space-y-3">
      <h2 id="summary-heading" className="sr-only">
        สรุปภาพรวมการกระทบยอด แยก Proven, Estimated, Missing และ Invalid
      </h2>

      <div className="grid grid-cols-1 divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white sm:grid-cols-2 lg:grid-cols-5 lg:divide-x lg:divide-y-0">
        {/* 1. Total Records + 4-Tier Counts */}
        <div className="p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">จำนวนรายการทั้งหมด</div>
          <div className="mt-1.5 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
            {summary.totalRecords.toLocaleString('th-TH')}
          </div>
          <div className="mt-1.5 space-y-0.5 text-[11px] text-slate-500 tabular-nums">
            <div>
              Proven: {summary.provenCount.toLocaleString('th-TH')} · Estimated:{' '}
              {summary.estimatedCount.toLocaleString('th-TH')}
            </div>
            <div>
              Missing: {summary.missingCount.toLocaleString('th-TH')} · Invalid:{' '}
              {summary.invalidRowCount.toLocaleString('th-TH')}
            </div>
          </div>
        </div>

        {/* 2. Order Side: Proven vs Estimated */}
        <div className="p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">ยอดรวมฝั่งออเดอร์</div>
          <div className="mt-1.5 text-xl font-bold tracking-tight text-slate-900 tabular-nums sm:text-2xl">
            {formatBaht(summary.totalOrderSatang)}
          </div>
          <div className="mt-1.5 space-y-0.5 text-[11px] text-slate-500 tabular-nums">
            <div>Proven (เทียบโอนแล้ว): {formatBaht(summary.provenOrderSatang)}</div>
            <div>Estimated (รอโอน): {formatBaht(summary.estimatedOrderSatang)}</div>
          </div>
        </div>

        {/* 3. Payout Side: Proven (Realized) vs Missing Order */}
        <div className="p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">ยอดรวมฝั่งโอนจริง</div>
          <div className="mt-1.5 text-xl font-bold tracking-tight text-slate-900 tabular-nums sm:text-2xl">
            {formatBaht(summary.totalPayoutSatang)}
          </div>
          <div className="mt-1.5 space-y-0.5 text-[11px] text-slate-500 tabular-nums">
            <div className="font-medium text-emerald-700">
              Proven (Realized): {formatBaht(summary.provenPayoutSatang)}
            </div>
            <div>
              Missing (ไม่พบออเดอร์): {formatBaht(summary.missingOrderPayoutSatang)}
            </div>
          </div>
        </div>

        {/* 4. Net Diff & Missing Exposure */}
        <div className="p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">ยอดส่วนต่างรวม</div>
          <div
            className={`mt-1.5 text-xl font-bold tracking-tight tabular-nums sm:text-2xl ${diffColor}`}
          >
            {formatBaht(summary.totalDiffSatang, true)}
          </div>
          <div className="mt-1.5 space-y-0.5 text-[11px] text-slate-500 tabular-nums">
            <div>
              ส่วนต่างโอนแล้ว (Proven): {formatBaht(realizedDiffSatang, true)}
            </div>
            <div>
              Missing Exposure: {formatBaht(summary.missingExposureSatang)}
            </div>
          </div>
        </div>

        {/* 5. Issues & Quarantined Invalid */}
        <button
          type="button"
          onClick={onSelectIssuesFilter}
          className="flex flex-col justify-between p-4 text-left transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-600 sm:col-span-2 lg:col-span-1 sm:p-5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">
              รายการมีปัญหา &amp; Invalid
            </span>
            {summary.issueCount > 0 || summary.invalidRowCount > 0 ? (
              <AlertTriangle className="h-4 w-4 text-red-600" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            )}
          </div>
          <div
            className={`mt-1.5 text-2xl font-bold tracking-tight tabular-nums ${
              summary.issueCount > 0 || summary.invalidRowCount > 0
                ? 'text-red-700'
                : 'text-emerald-700'
            }`}
          >
            {(summary.issueCount + summary.invalidRowCount).toLocaleString('th-TH')}
          </div>
          <div className="mt-1.5 space-y-0.5 text-[11px] tabular-nums">
            <div className="text-slate-500">
              ปัญหา: {summary.issueCount.toLocaleString('th-TH')} · Invalid:{' '}
              {summary.invalidRowCount.toLocaleString('th-TH')} ({formatBaht(summary.invalidTotalSatang)})
            </div>
            <div className="font-medium text-blue-700">
              คลิกเพื่อกรองเฉพาะรายการที่ต้องตรวจ
            </div>
          </div>
        </button>
      </div>

      {/* P1 Diagnostic & Settlement-to-Bank Strip */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-600 tabular-nums">
          <span className="font-semibold text-slate-900">
            สรุปสาเหตุที่พบจริง:
          </span>
          <span>Partial Refund: {summary.partialRefundCount}</span>
          <span aria-hidden="true">·</span>
          <span>Cross-Period: {summary.crossPeriodCount}</span>
          <span aria-hidden="true">·</span>
          <span className={summary.unknownExceptionCount > 0 ? 'font-semibold text-amber-800' : ''}>
            Unknown (ไม่มีหลักฐานในไฟล์): {summary.unknownExceptionCount}
          </span>
          {nonZeroBreakdown.map((item) => (
            <React.Fragment key={item.key}>
              <span aria-hidden="true">·</span>
              <span>
                {item.label}:{' '}
                <strong className="font-mono-tabular font-semibold text-slate-900">
                  {formatBaht(item.satang, true)}
                </strong>
              </span>
            </React.Fragment>
          ))}
        </div>

        <button
          type="button"
          onClick={onOpenSettlementView}
          className="inline-flex shrink-0 items-center gap-1.5 self-start text-xs font-semibold text-blue-700 hover:underline whitespace-nowrap sm:self-auto tabular-nums"
        >
          <span>
            ชุดโอน {summary.totalSettlements} Settlement
            {summary.hasBankStatement
              ? ` · จับคู่ Bank ตรง ${summary.bankMatchedCount}/${summary.totalSettlements}${
                  summary.bankPartialCreditCount > 0
                    ? ` · เข้าบางส่วน ${summary.bankPartialCreditCount}`
                    : ''
                }${
                  summary.bankAmbiguousCount > 0
                    ? ` · กำกวม ${summary.bankAmbiguousCount}`
                    : ''
                }`
              : ' (ดูตาราง Settlement & Bank)'}
          </span>
        </button>
      </div>
    </section>
  );
};
