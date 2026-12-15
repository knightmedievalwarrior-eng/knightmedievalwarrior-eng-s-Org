import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Download,
  FileWarning,
  Filter,
  FolderArchive,
  HelpCircle,
  Landmark,
  Search,
  ShieldAlert,
} from 'lucide-react';
import type {
  BankLineRecord,
  BreakdownFieldKey,
  EvidenceItem,
  EvidenceTier,
  ReconciledRecord,
  ReconcileResult,
  ReconcileStatus,
  SettlementGroup,
  SortField,
  StatusFilter,
} from '../types/reconciliation';
import {
  formatBaht,
  generateReconciliationCsv,
  generateSettlementCsv,
} from '../utils/csvParser';
import {
  createClaimEvidenceZipBlob,
  generateClaimEvidenceBundle,
  generateClaimPacketCsv,
  generateCleanedExportCsv,
  generateErrorReportCsv,
  generateUnmatchedCsv,
} from '../utils/exportGenerators';
import { BREAKDOWN_LABELS } from '../utils/reconcileEngine';

interface ReconciliationTableProps {
  result: ReconcileResult;
  statusFilter: StatusFilter;
  activeView: 'orders' | 'settlements';
  onChangeView: (view: 'orders' | 'settlements') => void;
  onChangeStatusFilter: (next: StatusFilter) => void;
}

const PAGE_SIZE = 50;

const STATUS_META: Record<
  ReconcileStatus,
  {
    label: string;
    textColor: string;
    Icon: React.FC<{ className?: string }>;
  }
> = {
  matched: {
    label: 'ยอดตรงกัน',
    textColor: 'text-emerald-700',
    Icon: CheckCircle2,
  },
  mismatch: {
    label: 'ยอดไม่ตรง/มีส่วนต่าง',
    textColor: 'text-red-700',
    Icon: AlertCircle,
  },
  missing_payout: {
    label: 'มีออเดอร์แต่ยังไม่พบยอดโอน',
    textColor: 'text-amber-700',
    Icon: Clock,
  },
  missing_order: {
    label: 'มียอดโอนแต่ไม่พบในรายการออเดอร์',
    textColor: 'text-indigo-700',
    Icon: HelpCircle,
  },
  invalid_row: {
    label: 'ข้อมูลไม่สมบูรณ์ (Invalid)',
    textColor: 'text-rose-800',
    Icon: ShieldAlert,
  },
};

const TIER_LABEL: Record<EvidenceTier, { label: string; color: string }> = {
  proven: { label: 'Proven', color: 'text-emerald-700' },
  estimated: { label: 'Estimated', color: 'text-amber-700' },
  missing: { label: 'Missing', color: 'text-indigo-700' },
  invalid: { label: 'Invalid', color: 'text-rose-700' },
};

const BANK_STATUS_META: Record<
  SettlementGroup['bankMatchStatus'],
  { label: string; color: string }
> = {
  not_provided: { label: 'ยังไม่อัปโหลด Bank Statement', color: 'text-slate-500' },
  matched_exact_ref: { label: 'ตรงกัน (จับคู่ Settlement ID)', color: 'text-emerald-700' },
  matched_amount_date: { label: 'ตรงกัน (Heuristic ยอด+วันที่ ±3 วัน)', color: 'text-emerald-700' },
  ambiguous_amount_date: {
    label: 'กำกวม (พบยอดตรงกันหลายรายการ — ไม่จับคู่อัตโนมัติ)',
    color: 'text-amber-800',
  },
  partial_credit: {
    label: 'เงินเข้าบัญชีบางส่วน (น้อยกว่ายอด Settlement)',
    color: 'text-red-700',
  },
  bank_mismatch: { label: 'ยอดเข้า Bank ไม่ตรง Settlement', color: 'text-red-700' },
  missing_in_bank: { label: 'ยังไม่พบใน Bank Statement', color: 'text-amber-700' },
};

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function triggerCsvDownload(csvContent: string, filename: string) {
  triggerBlobDownload(new Blob([csvContent], { type: 'text/csv;charset=utf-8;' }), filename);
}

export const ReconciliationTable: React.FC<ReconciliationTableProps> = ({
  result,
  statusFilter,
  activeView,
  onChangeView,
  onChangeStatusFilter,
}) => {
  const { records, settlements, unmatchedBankLines, summary } = result;
  const [searchQuery, setSearchQuery] = useState('');
  const [sortField, setSortField] = useState<SortField>('diff_abs');
  const [page, setPage] = useState(1);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const filtered = records.filter((r) => {
      if (statusFilter === 'issues') {
        if (r.status === 'matched') return false;
      } else if (statusFilter === 'partial_refund') {
        if (!r.hasPartialRefund) return false;
      } else if (statusFilter === 'cross_period') {
        if (!r.isCrossPeriod) return false;
      } else if (statusFilter === 'shipping_gap') {
        if (
          r.exception.code !== 'shipping_gap' &&
          r.breakdown.shippingChargedSatang === 0 &&
          r.breakdown.shippingSubsidySatang === 0
        ) {
          return false;
        }
      } else if (statusFilter === 'unknown_reason') {
        if (r.exception.code !== 'unknown') return false;
      } else if (
        statusFilter === 'proven' ||
        statusFilter === 'estimated' ||
        statusFilter === 'missing' ||
        statusFilter === 'invalid'
      ) {
        if (r.evidenceTier !== statusFilter) return false;
      } else if (statusFilter !== 'all') {
        if (r.status !== statusFilter) return false;
      }

      if (q) {
        const matchKey = r.displayKey.toLowerCase().includes(q);
        const matchNote = r.payoutNote?.toLowerCase().includes(q) ?? false;
        const matchStatus = r.orderSourceStatus?.toLowerCase().includes(q) ?? false;
        const matchStl = r.settlementIds.some((s) => s.toLowerCase().includes(q));
        const matchReason = r.exception.evidenceSummary.toLowerCase().includes(q);
        if (!matchKey && !matchNote && !matchStatus && !matchStl && !matchReason) {
          return false;
        }
      }

      return true;
    });

    const sorted = [...filtered];
    const priority: Record<ReconcileStatus, number> = {
      mismatch: 0,
      missing_payout: 1,
      missing_order: 2,
      invalid_row: 3,
      matched: 4,
    };

    sorted.sort((a, b) => {
      if (sortField === 'diff_abs') {
        const p = priority[a.status] - priority[b.status];
        if (p !== 0) return p;
        const d = Math.abs(b.diffSatang) - Math.abs(a.diffSatang);
        if (d !== 0) return d;
        return a.displayKey.localeCompare(b.displayKey);
      }
      if (sortField === 'key') {
        return a.displayKey.localeCompare(b.displayKey);
      }
      if (sortField === 'status') {
        return priority[a.status] - priority[b.status];
      }
      if (sortField === 'expected') {
        return b.expectedSatang - a.expectedSatang;
      }
      return b.actualSatang - a.actualSatang;
    });

    return sorted;
  }, [records, statusFilter, searchQuery, sortField]);

  const filteredTotals = useMemo(() => {
    let orderSatang = 0;
    let payoutSatang = 0;
    let diffSatang = 0;
    let invalidSatang = 0;
    for (const r of filteredRecords) {
      orderSatang += r.expectedSatang;
      payoutSatang += r.actualSatang;
      diffSatang += r.diffSatang;
      invalidSatang += r.invalidSatang;
    }
    return { orderSatang, payoutSatang, diffSatang, invalidSatang };
  }, [filteredRecords]);

  const totalPages = Math.max(1, Math.ceil(filteredRecords.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedRecords = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredRecords.slice(start, start + PAGE_SIZE);
  }, [filteredRecords, safePage]);

  const handleFilterChange = (next: StatusFilter) => {
    onChangeStatusFilter(next);
    setPage(1);
    setExpandedKey(null);
  };

  const handleSearchChange = (value: string) => {
    setSearchQuery(value);
    setPage(1);
  };

  const dateStamp = new Date().toISOString().slice(0, 10);

  const handleExportFiltered = () => {
    const suffix =
      statusFilter === 'issues'
        ? 'issues_only'
        : statusFilter === 'all'
          ? 'all_tiers'
          : statusFilter;
    const csv = generateReconciliationCsv(filteredRecords);
    triggerCsvDownload(csv, `pgr_reconciliation_${suffix}_${dateStamp}.csv`);
  };

  const handleExportCleaned = () => {
    triggerCsvDownload(generateCleanedExportCsv(result), `cleaned_export_${dateStamp}.csv`);
  };

  const handleExportErrorReport = () => {
    triggerCsvDownload(generateErrorReportCsv(result), `error-report_${dateStamp}.csv`);
  };

  const handleExportUnmatched = () => {
    triggerCsvDownload(generateUnmatchedCsv(result), `unmatched_${dateStamp}.csv`);
  };

  const handleExportClaimPacket = () => {
    triggerCsvDownload(generateClaimPacketCsv(result), `claim-packet_${dateStamp}.csv`);
  };

  const handleExportClaimBundleZip = () => {
    const bundle = generateClaimEvidenceBundle(result);
    const zipBlob = createClaimEvidenceZipBlob(bundle);
    triggerBlobDownload(zipBlob, `claim-evidence-bundle_${dateStamp}.zip`);
  };

  const handleExportSingleRecordBundleZip = (rec: ReconciledRecord) => {
    const bundle = generateClaimEvidenceBundle(result, {
      filterRecordKeys: [rec.key],
    });
    const zipBlob = createClaimEvidenceZipBlob(bundle);
    const safeKey = rec.displayKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) || 'record';
    triggerBlobDownload(zipBlob, `claim-evidence_${safeKey}_${dateStamp}.zip`);
  };

  const handleExportSettlements = () => {
    triggerCsvDownload(
      generateSettlementCsv(settlements),
      `pgr_settlements_bank_${dateStamp}.csv`
    );
  };

  const shippingGapCount = useMemo(
    () =>
      records.filter(
        (r) =>
          r.exception.code === 'shipping_gap' ||
          r.breakdown.shippingChargedSatang !== 0 ||
          r.breakdown.shippingSubsidySatang !== 0
      ).length,
    [records]
  );

  const claimBundleCount = useMemo(() => {
    const orderClaims = result.validRecords.filter(
      (r) => r.status === 'missing_payout' || (r.status === 'mismatch' && r.diffSatang < 0)
    ).length;
    const bankClaims = result.summary.hasBankStatement
      ? result.settlements.filter(
          (s) =>
            s.bankMatchStatus === 'partial_credit' ||
            s.bankMatchStatus === 'bank_mismatch' ||
            s.bankMatchStatus === 'ambiguous_amount_date' ||
            (s.bankMatchStatus === 'missing_in_bank' && s.netSettlementSatang > 0)
        ).length
      : 0;
    return orderClaims + bankClaims;
  }, [result]);

  const filterButtons: Array<{ id: StatusFilter; label: string; count: number }> = [
    { id: 'all', label: 'ทั้งหมด', count: summary.totalExportRecords },
    { id: 'mismatch', label: 'ยอดไม่ตรง', count: summary.mismatchCount },
    { id: 'missing_payout', label: 'Unpaid (รอโอน)', count: summary.missingPayoutCount },
    { id: 'missing_order', label: 'Missing (ไม่พบออเดอร์)', count: summary.missingOrderCount },
    { id: 'shipping_gap', label: 'ค่าส่ง/Overcharge', count: shippingGapCount },
    { id: 'partial_refund', label: 'Partial Refund', count: summary.partialRefundCount },
    { id: 'cross_period', label: 'Cross-Period', count: summary.crossPeriodCount },
    { id: 'unknown_reason', label: 'Unknown', count: summary.unknownExceptionCount },
    { id: 'invalid_row', label: 'Invalid', count: summary.invalidRowCount },
    { id: 'matched', label: 'Paid (ตรงกัน)', count: summary.matchedCount },
  ];

  const isIssuesActive = statusFilter === 'issues';
  const totalIssuesAndInvalid = summary.issueCount + summary.invalidRowCount;

  return (
    <section
      id="results-section"
      aria-labelledby="results-heading"
      className="rounded-xl border border-slate-200 bg-white"
    >
      {/* View Switcher + P2 Export Suite */}
      <div className="border-b border-slate-200 p-4 sm:p-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-3">
            <h2 id="results-heading" className="text-base font-semibold text-slate-900">
              ผลการกระทบยอดและการส่งออกรายงาน
            </h2>
            <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => onChangeView('orders')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                  activeView === 'orders'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                รายออเดอร์ ({records.length.toLocaleString('th-TH')})
              </button>
              <button
                type="button"
                onClick={() => onChangeView('settlements')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                  activeView === 'settlements'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Landmark className="h-3.5 w-3.5" aria-hidden="true" />
                <span>ชุดโอน / Bank ({settlements.length.toLocaleString('th-TH')})</span>
              </button>
            </div>
          </div>

          {activeView === 'orders' ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleFilterChange(isIssuesActive ? 'all' : 'issues')}
                className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                  isIssuesActive
                    ? 'bg-red-700 text-white hover:bg-red-800'
                    : 'border border-red-200 bg-red-50 text-red-800 hover:bg-red-100'
                }`}
              >
                <Filter className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  เฉพาะรายการที่ยอดไม่ตรง / เงินหาย ({totalIssuesAndInvalid.toLocaleString('th-TH')})
                </span>
              </button>

              <button
                type="button"
                onClick={handleExportFiltered}
                disabled={filteredRecords.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Export CSV ที่แสดง ({filteredRecords.length.toLocaleString('th-TH')})</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleExportSettlements}
              disabled={settlements.length === 0}
              className="inline-flex items-center gap-1.5 self-start rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0 lg:self-auto"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export Settlement &amp; Bank CSV ({settlements.length})</span>
            </button>
          )}
        </div>

        {/* Dedicated P2 Export Packet Bar */}
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
          <span className="text-xs font-medium text-slate-500">ชุดไฟล์ส่งออกประจำเดือน:</span>
          <button
            type="button"
            onClick={handleExportCleaned}
            disabled={result.validRecords.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
            <span>Cleaned Export ({result.validRecords.length.toLocaleString('th-TH')})</span>
          </button>

          <button
            type="button"
            onClick={handleExportErrorReport}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
            <span>error-report.csv ({result.warnings.length.toLocaleString('th-TH')})</span>
          </button>

          <button
            type="button"
            onClick={handleExportUnmatched}
            disabled={summary.issueCount === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5 text-indigo-700" aria-hidden="true" />
            <span>unmatched.csv ({summary.issueCount.toLocaleString('th-TH')})</span>
          </button>

          <button
            type="button"
            onClick={handleExportClaimPacket}
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50/70 px-2.5 py-1.5 text-xs font-medium text-red-800 hover:bg-red-100 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5 text-red-700" aria-hidden="true" />
            <span>claim-packet.csv</span>
          </button>

          <button
            type="button"
            onClick={handleExportClaimBundleZip}
            disabled={claimBundleCount === 0}
            title="ดาวน์โหลดชุดหลักฐาน 6 ไฟล์ (.zip): claim-index, order-evidence, payout-evidence, bank-evidence, calculation และ readme เฉพาะรายการที่ต้องเคลม"
            className="inline-flex items-center gap-1.5 rounded-lg bg-red-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-800 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
          >
            <FolderArchive className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Claim Evidence Bundle ZIP ({claimBundleCount.toLocaleString('th-TH')} เคส)</span>
          </button>
        </div>

        {activeView === 'orders' && (
          <>
            <p className="mt-2.5 text-xs text-slate-500 tabular-nums">
              แสดง {filteredRecords.length.toLocaleString('th-TH')} จาก{' '}
              {records.length.toLocaleString('th-TH')} รายการ · ยอดหน้าจอชุดนี้: Order{' '}
              {formatBaht(filteredTotals.orderSatang)} · Payout{' '}
              {formatBaht(filteredTotals.payoutSatang)} · ส่วนต่าง{' '}
              {formatBaht(filteredTotals.diffSatang, true)}
              {filteredTotals.invalidSatang !== 0
                ? ` · Invalid ${formatBaht(filteredTotals.invalidSatang)}`
                : ''}
            </p>

            {/* Filter tabs + Search + Sort */}
            <div className="mt-3 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div
                role="tablist"
                aria-label="กรองตามสถานะและสาเหตุ"
                className="flex items-center gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1"
              >
                {filterButtons.map((btn) => {
                  const active = statusFilter === btn.id;
                  return (
                    <button
                      key={btn.id}
                      role="tab"
                      aria-selected={active}
                      type="button"
                      onClick={() => handleFilterChange(btn.id)}
                      className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                        active
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {btn.label} ({btn.count.toLocaleString('th-TH')})
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => handleSearchChange(e.target.value)}
                    placeholder="ค้นหารหัส / Settlement / เหตุผล..."
                    aria-label="ค้นหารหัสอ้างอิง Settlement ID หรือเหตุผล"
                    className="w-full rounded-lg border border-slate-300 bg-white py-2 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none sm:w-64"
                  />
                </div>

                <select
                  aria-label="เรียงลำดับผลลัพธ์"
                  value={sortField}
                  onChange={(e) => setSortField(e.target.value as SortField)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 focus:border-blue-600 focus:outline-none"
                >
                  <option value="diff_abs">เรียง: ปัญหา &amp; ส่วนต่างมากสุด</option>
                  <option value="expected">เรียง: ยอดออเดอร์มากไปน้อย</option>
                  <option value="actual">เรียง: ยอดโอนมากไปน้อย</option>
                  <option value="key">เรียง: รหัสอ้างอิง A-Z</option>
                  <option value="status">เรียง: ตามหมวดสถานะ</option>
                </select>
              </div>
            </div>
          </>
        )}
      </div>

      {activeView === 'settlements' ? (
        <SettlementsBankView
          settlements={settlements}
          unmatchedBankLines={unmatchedBankLines}
          hasBankStatement={summary.hasBankStatement}
        />
      ) : pagedRecords.length === 0 ? (
        <div className="px-6 py-12 text-center">
          <p className="text-sm font-medium text-slate-800">
            ไม่พบรายการที่ตรงกับตัวกรองหรือคำค้นหา
          </p>
          <p className="mt-1 text-xs text-slate-500">
            ลองเปลี่ยนตัวกรองสถานะ หรือล้างคำค้นหาเพื่อดูรายการทั้งหมด
          </p>
          {(statusFilter !== 'all' || searchQuery) && (
            <button
              type="button"
              onClick={() => {
                handleFilterChange('all');
                setSearchQuery('');
              }}
              className="mt-4 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              แสดงรายการทั้งหมด
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Desktop Data Grid */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                  <th className="py-3 pr-3 pl-5">รหัสอ้างอิง &amp; Settlement</th>
                  <th className="px-3 py-3">สถานะ / Tier</th>
                  <th className="px-3 py-3 text-right">ยอดฝั่งออเดอร์</th>
                  <th className="px-3 py-3 text-right">ยอดฝั่งโอนจริง</th>
                  <th className="px-3 py-3 text-right">ผลต่าง / คัดออก</th>
                  <th className="py-3 pr-5 pl-3">เหตุผลตามหลักฐาน &amp; ไฟล์ถัดไป</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pagedRecords.map((rec) => {
                  const meta = STATUS_META[rec.status];
                  const tier = TIER_LABEL[rec.evidenceTier];
                  const StatusIcon = meta.Icon;
                  const isExpanded = expandedKey === rec.key;
                  const diffClass =
                    rec.status === 'invalid_row'
                      ? 'text-rose-700 font-semibold'
                      : rec.diffSatang === 0
                        ? 'text-slate-600'
                        : rec.diffSatang < 0
                          ? 'text-red-700 font-semibold'
                          : 'text-amber-700 font-semibold';

                  return (
                    <React.Fragment key={rec.key}>
                      <tr
                        onClick={() => setExpandedKey(isExpanded ? null : rec.key)}
                        className={`cursor-pointer transition-colors hover:bg-slate-50 ${
                          isExpanded ? 'bg-blue-50/40' : ''
                        }`}
                      >
                        <td className="py-3 pr-3 pl-5 align-top">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono-tabular font-semibold text-slate-900">
                              {rec.displayKey}
                            </span>
                            {rec.hasAnomaly && (
                              <AlertTriangle
                                className="h-3.5 w-3.5 shrink-0 text-amber-600"
                                aria-label="แถวนี้มีข้อมูลพิเศษหรือคัดออก"
                              />
                            )}
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500 tabular-nums">
                            {rec.orderRowNumbers.length > 0
                              ? `Order #${rec.orderRowNumbers.join(',')}`
                              : 'Order: -'}
                            <span aria-hidden="true"> · </span>
                            {rec.payoutRowNumbers.length > 0
                              ? `Payout #${rec.payoutRowNumbers.join(',')}`
                              : 'Payout: -'}
                          </div>
                          {rec.settlementIds.length > 0 && (
                            <div className="font-mono-tabular mt-0.5 text-[11px] text-slate-500">
                              STL: {rec.settlementIds.join(', ')}
                            </div>
                          )}
                        </td>

                        <td className="px-3 py-3 align-top">
                          <div
                            className={`inline-flex items-center gap-1.5 text-xs font-semibold ${meta.textColor}`}
                          >
                            <StatusIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>{meta.label}</span>
                          </div>
                          <div className={`mt-0.5 text-[11px] font-medium ${tier.color}`}>
                            Tier: {tier.label}
                            {rec.hasPartialRefund ? ' · Partial Refund' : ''}
                            {rec.isCrossPeriod ? ' · Cross-Period' : ''}
                            {rec.multiSkuDeduped ? ' · Multi-SKU' : ''}
                          </div>
                        </td>

                        <td className="font-mono-tabular px-3 py-3 text-right align-top text-slate-900">
                          {rec.status !== 'invalid_row' && rec.orderRowNumbers.length > 0
                            ? formatBaht(rec.expectedSatang)
                            : '-'}
                        </td>

                        <td className="font-mono-tabular px-3 py-3 text-right align-top text-slate-900">
                          {rec.status !== 'invalid_row' && rec.payoutRowNumbers.length > 0
                            ? formatBaht(rec.actualSatang)
                            : '-'}
                        </td>

                        <td className={`font-mono-tabular px-3 py-3 text-right align-top ${diffClass}`}>
                          {rec.status === 'invalid_row' ? (
                            <div>
                              <div>{formatBaht(rec.invalidSatang)}</div>
                              <div className="text-[11px] font-normal text-rose-600">
                                ยอด Invalid
                              </div>
                            </div>
                          ) : (
                            <div>
                              <div>{formatBaht(rec.diffSatang, true)}</div>
                              {rec.diffSatang !== 0 && (
                                <div className="text-[11px] font-normal text-slate-500">
                                  {rec.diffSatang < 0 ? 'โอนขาด' : 'โอนเกิน'}
                                </div>
                              )}
                            </div>
                          )}
                        </td>

                        <td className="py-3 pr-5 pl-3 align-top">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 text-xs">
                              <div
                                className={`font-medium ${
                                  rec.exception.code === 'unknown'
                                    ? 'text-amber-800'
                                    : rec.status === 'matched'
                                      ? 'text-slate-600'
                                      : 'text-slate-900'
                                }`}
                              >
                                {rec.exception.label}
                              </div>
                              <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-500">
                                {rec.exception.evidenceSummary}
                              </p>
                              {rec.exception.nextFileToOpen !== '-' && (
                                <p className="mt-0.5 line-clamp-1 text-[11px] font-medium text-blue-700">
                                  {rec.exception.nextFileToOpen}
                                </p>
                              )}
                            </div>
                            <span className="shrink-0 text-slate-400">
                              {isExpanded ? (
                                <ChevronUp className="h-4 w-4" aria-hidden="true" />
                              ) : (
                                <ChevronDown className="h-4 w-4" aria-hidden="true" />
                              )}
                            </span>
                          </div>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-slate-50/70">
                          <td colSpan={6} className="px-5 py-4">
                            <TraceDetailPanel
                              record={rec}
                              onExportBundle={() => handleExportSingleRecordBundleZip(rec)}
                            />
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Stacked List */}
          <div className="divide-y divide-slate-200 md:hidden">
            {pagedRecords.map((rec) => {
              const meta = STATUS_META[rec.status];
              const tier = TIER_LABEL[rec.evidenceTier];
              const StatusIcon = meta.Icon;
              const isExpanded = expandedKey === rec.key;

              return (
                <div key={rec.key} className="p-4">
                  <button
                    type="button"
                    onClick={() => setExpandedKey(isExpanded ? null : rec.key)}
                    className="w-full text-left"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono-tabular truncate text-sm font-semibold text-slate-900">
                            {rec.displayKey}
                          </span>
                          {rec.hasAnomaly && (
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                          )}
                        </div>
                        <div
                          className={`mt-1 inline-flex items-center gap-1 text-xs font-semibold ${meta.textColor}`}
                        >
                          <StatusIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>{meta.label}</span>
                        </div>
                        <div className={`mt-0.5 text-[11px] font-medium ${tier.color}`}>
                          Tier: {tier.label}
                          {rec.hasPartialRefund ? ' · Partial Refund' : ''}
                          {rec.isCrossPeriod ? ' · Cross-Period' : ''}
                        </div>
                      </div>

                      <div className="text-right">
                        <div
                          className={`font-mono-tabular text-sm font-bold ${
                            rec.status === 'invalid_row'
                              ? 'text-rose-700'
                              : rec.diffSatang === 0
                                ? 'text-slate-700'
                                : rec.diffSatang < 0
                                  ? 'text-red-700'
                                  : 'text-amber-700'
                          }`}
                        >
                          {rec.status === 'invalid_row'
                            ? formatBaht(rec.invalidSatang)
                            : formatBaht(rec.diffSatang, true)}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {rec.status === 'invalid_row' ? 'ยอด Invalid' : 'ผลต่าง'}
                        </div>
                      </div>
                    </div>

                    <div className="mt-2 rounded-lg bg-slate-50 p-2.5 text-xs">
                      <div className="font-medium text-slate-800">{rec.exception.label}</div>
                      <p className="mt-0.5 text-[11px] text-slate-600">
                        {rec.exception.evidenceSummary}
                      </p>
                      {rec.exception.nextFileToOpen !== '-' && (
                        <p className="mt-1 text-[11px] font-medium text-blue-700">
                          {rec.exception.nextFileToOpen}
                        </p>
                      )}
                    </div>

                    <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <span className="text-slate-500">ฝั่งออเดอร์: </span>
                        <span className="font-mono-tabular font-medium text-slate-900">
                          {rec.status !== 'invalid_row' && rec.orderRowNumbers.length > 0
                            ? formatBaht(rec.expectedSatang)
                            : '-'}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-slate-500">ฝั่งโอน: </span>
                        <span className="font-mono-tabular font-medium text-slate-900">
                          {rec.status !== 'invalid_row' && rec.payoutRowNumbers.length > 0
                            ? formatBaht(rec.actualSatang)
                            : '-'}
                        </span>
                      </div>
                    </div>

                    <div className="mt-2 flex items-center justify-between text-xs text-slate-500">
                      <span className="tabular-nums">
                        {rec.settlementIds.length > 0
                          ? `STL: ${rec.settlementIds.join(', ')}`
                          : `Order #${rec.orderRowNumbers.join(',') || '-'} · Payout #${rec.payoutRowNumbers.join(',') || '-'}`}
                      </span>
                      <span className="text-blue-700">
                        {isExpanded ? 'ซ่อนรายละเอียด' : 'ดูหลักฐาน & ข้อมูลดิบ'}
                      </span>
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="mt-3 border-t border-slate-200 pt-3">
                      <TraceDetailPanel
                        record={rec}
                        onExportBundle={() => handleExportSingleRecordBundleZip(rec)}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex flex-col items-center justify-between gap-3 border-t border-slate-200 px-5 py-3.5 sm:flex-row">
              <p className="text-xs text-slate-500 tabular-nums">
                หน้า {safePage.toLocaleString('th-TH')} จาก {totalPages.toLocaleString('th-TH')} (แสดง{' '}
                {((safePage - 1) * PAGE_SIZE + 1).toLocaleString('th-TH')}–
                {Math.min(safePage * PAGE_SIZE, filteredRecords.length).toLocaleString('th-TH')})
              </p>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={safePage <= 1}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>ก่อนหน้า</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={safePage >= totalPages}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <span>ถัดไป</span>
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
};

const LINEAGE_ROLE_META: Record<
  'expected' | 'deduction' | 'payout' | 'bank',
  { label: string; badgeClass: string }
> = {
  expected: { label: 'Expected (Order)', badgeClass: 'bg-blue-50 text-blue-800 border-blue-200' },
  deduction: { label: 'Deduction / Adj', badgeClass: 'bg-amber-50 text-amber-800 border-amber-200' },
  payout: { label: 'Payout (โอนจริง)', badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  bank: { label: 'Bank Statement', badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-200' },
};

const TraceDetailPanel: React.FC<{
  record: ReconciledRecord;
  onExportBundle: () => void;
}> = ({ record, onExportBundle }) => {
  const observedBreakdownItems = (Object.keys(BREAKDOWN_LABELS) as BreakdownFieldKey[])
    .filter(
      (k) =>
        record.breakdown[k] !== 0 || record.breakdown.observedFields.includes(k)
    )
    .map((k) => ({
      key: k,
      label: BREAKDOWN_LABELS[k],
      satang: record.breakdown[k],
    }));

  const expectedItems = record.evidenceItems.filter(
    (e) => e.side === 'order' && e.field === 'expectedAmount'
  );
  const deductionItems = record.evidenceItems.filter((e) =>
    e.field.startsWith('deduction:')
  );
  const payoutItems = record.evidenceItems.filter(
    (e) => e.side === 'payout' && e.field === 'payoutAmount'
  );
  const bankItems = record.evidenceItems.filter((e) => e.side === 'bank');

  const lineageRows: Array<{
    role: 'expected' | 'deduction' | 'payout' | 'bank';
    item: EvidenceItem;
  }> = [
    ...expectedItems.map((item) => ({ role: 'expected' as const, item })),
    ...deductionItems.map((item) => ({ role: 'deduction' as const, item })),
    ...payoutItems.map((item) => ({ role: 'payout' as const, item })),
    ...bankItems
      .filter((e) => e.field.startsWith('bank') && e.field.endsWith('Amount'))
      .map((item) => ({ role: 'bank' as const, item })),
  ];

  const explainedSatang =
    record.status === 'mismatch'
      ? record.diffSatang - record.exception.unexplainedSatang
      : 0;

  return (
    <div className="space-y-3 text-xs">
      <div className="rounded-lg border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-semibold text-slate-900">
            เหตุผลตามหลักฐาน: {record.exception.label}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono-tabular text-[11px] text-slate-500">
              code: {record.exception.code}
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onExportBundle();
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-800 hover:bg-red-100"
            >
              <FolderArchive className="h-3.5 w-3.5 text-red-700" aria-hidden="true" />
              <span>ส่งออก Evidence Bundle (.zip) เฉพาะรายการนี้</span>
            </button>
          </div>
        </div>
        <p className="mt-1 text-slate-700">{record.exception.evidenceSummary}</p>
        {record.exception.nextFileToOpen !== '-' && (
          <div className="mt-2 flex items-start gap-1.5 text-blue-800">
            <FileWarning className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{record.exception.nextFileToOpen}</span>
          </div>
        )}
      </div>

      {/* Step 8: Cell-Level Evidence Lineage Table (Expected -> Deduction -> Payout -> Residual -> Bank) */}
      <div className="rounded-lg border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="font-semibold text-slate-900">
            สายหลักฐานระดับ Cell (ย้อนกลับได้ถึง ไฟล์ · ชีต · แถวต้นทาง · คอลัมน์)
          </h4>
          {record.status !== 'invalid_row' && (
            <span className="font-mono-tabular text-[11px] text-slate-600">
              Expected {formatBaht(record.expectedSatang)} · Payout{' '}
              {formatBaht(record.actualSatang)} · ส่วนต่าง{' '}
              {formatBaht(record.diffSatang, true)} · อธิบายแล้ว{' '}
              {formatBaht(explainedSatang, true)} · คงเหลือ Residual{' '}
              <strong
                className={
                  record.exception.unexplainedSatang === 0
                    ? 'text-emerald-700'
                    : 'text-red-700'
                }
              >
                {formatBaht(record.exception.unexplainedSatang, true)}
              </strong>
            </span>
          )}
        </div>

        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-1.5 pr-3">บทบาท</th>
                <th className="py-1.5 pr-3">ไฟล์ต้นทาง</th>
                <th className="py-1.5 pr-3">ชีต</th>
                <th className="py-1.5 pr-3">แถว</th>
                <th className="py-1.5 pr-3">คอลัมน์</th>
                <th className="py-1.5 pr-3">ค่าดิบ</th>
                <th className="py-1.5 pr-3 text-right">ค่าหลัง Normalize</th>
                <th className="py-1.5">กฎที่ใช้</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {lineageRows.map(({ role, item }, idx) => {
                const roleMeta = LINEAGE_ROLE_META[role];
                return (
                  <tr key={`${role}-${item.fileName}-${item.originalRowNumber}-${item.columnName}-${idx}`}>
                    <td className="py-1.5 pr-3 whitespace-nowrap">
                      <span
                        className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold ${roleMeta.badgeClass}`}
                      >
                        {roleMeta.label}
                      </span>
                    </td>
                    <td className="font-mono-tabular py-1.5 pr-3 text-slate-800">
                      {item.fileName}
                    </td>
                    <td className="font-mono-tabular py-1.5 pr-3 text-slate-600">
                      {item.sheetName || '-'}
                    </td>
                    <td className="font-mono-tabular py-1.5 pr-3 font-medium text-slate-800">
                      #{item.originalRowNumber}
                    </td>
                    <td className="py-1.5 pr-3 font-medium text-slate-900">
                      {item.columnName}
                    </td>
                    <td className="font-mono-tabular py-1.5 pr-3 text-slate-700">
                      {item.rawValue || '-'}
                    </td>
                    <td className="font-mono-tabular py-1.5 pr-3 text-right font-semibold text-slate-900">
                      {item.normalizedValue || '-'}
                    </td>
                    <td className="font-mono-tabular py-1.5 text-[11px] text-slate-500">
                      {item.rule}
                    </td>
                  </tr>
                );
              })}

              {record.status !== 'invalid_row' && (
                <tr className="bg-slate-50/80">
                  <td className="py-1.5 pr-3 whitespace-nowrap">
                    <span className="inline-block rounded border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-800">
                      Residual (คงเหลือ)
                    </span>
                  </td>
                  <td colSpan={4} className="py-1.5 pr-3 text-slate-600">
                    {record.exception.unexplainedSatang === 0
                      ? 'ส่วนต่างถูกอธิบายครบด้วยหลักฐานจากเซลล์ต้นทางแล้ว'
                      : `ยังไม่พบหลักฐานในคอลัมน์/ไฟล์ปัจจุบัน (${record.exception.nextFileToOpen})`}
                  </td>
                  <td className="font-mono-tabular py-1.5 pr-3 text-slate-500">
                    Diff − Explained
                  </td>
                  <td
                    className={`font-mono-tabular py-1.5 pr-3 text-right font-bold ${
                      record.exception.unexplainedSatang === 0
                        ? 'text-emerald-700'
                        : 'text-red-700'
                    }`}
                  >
                    {formatBaht(record.exception.unexplainedSatang, true)}
                  </td>
                  <td className="font-mono-tabular py-1.5 text-[11px] text-slate-500">
                    {record.exception.code}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {record.payoutLegs.length > 0 && (
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <h4 className="font-semibold text-slate-800">
            รายการโอนย่อยสำหรับออเดอร์นี้ ({record.payoutLegs.length} รายการ)
          </h4>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-slate-500">
                  <th className="py-1 pr-3">ไฟล์ / ชีต / แถวต้นทาง</th>
                  <th className="py-1 pr-3">Settlement ID</th>
                  <th className="py-1 pr-3">วันที่โอน</th>
                  <th className="py-1 pr-3 text-right">จำนวนเงิน</th>
                  <th className="py-1">หมายเหตุ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {record.payoutLegs.map((leg, idx) => (
                  <tr key={`${leg.rowNumber}-${idx}`}>
                    <td className="font-mono-tabular py-1.5 pr-3">
                      {leg.sourceFile || 'Payout'}
                      {leg.sheetName ? ` [${leg.sheetName}]` : ''} #
                      {leg.originalRowNumber ?? leg.rowNumber}
                    </td>
                    <td className="font-mono-tabular py-1.5 pr-3">{leg.settlementId || '-'}</td>
                    <td className="font-mono-tabular py-1.5 pr-3">{leg.payoutDate || '-'}</td>
                    <td
                      className={`font-mono-tabular py-1.5 pr-3 text-right font-medium ${
                        leg.amountSatang < 0 ? 'text-red-700' : 'text-slate-900'
                      }`}
                    >
                      {formatBaht(leg.amountSatang, true)}
                    </td>
                    <td className="py-1.5 text-slate-600">
                      {leg.note || '-'}
                      {leg.isCrossPeriodLeg ? ' (ข้ามงวด)' : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {observedBreakdownItems.length > 0 && (
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <h4 className="font-semibold text-slate-800">
            รายละเอียดค่าใช้จ่ายและส่วนปรับยอดที่พบในไฟล์
          </h4>
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {observedBreakdownItems.map((item) => (
              <div
                key={item.key}
                className="flex items-center justify-between rounded border border-slate-100 bg-slate-50/70 px-2.5 py-1.5"
              >
                <span className="truncate pr-2 text-slate-600">{item.label}</span>
                <span
                  className={`font-mono-tabular shrink-0 font-semibold ${
                    item.satang < 0
                      ? 'text-red-700'
                      : item.satang > 0
                        ? 'text-emerald-700'
                        : 'text-slate-600'
                  }`}
                >
                  {formatBaht(item.satang, true)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <h4 className="font-semibold text-slate-800">
            ข้อมูลต้นฉบับจากไฟล์ Order ({record.orderRawRows.length} แถว)
          </h4>
          {record.orderRawRows.length === 0 ? (
            <p className="mt-2 text-slate-500">ไม่พบรหัสนี้ในไฟล์ Order ที่อัปโหลด</p>
          ) : (
            <div className="mt-2 space-y-2.5">
              {record.orderRawRows.map((row) => (
                <div
                  key={`o-${row.rowNumber}`}
                  className="rounded border border-slate-100 bg-slate-50/70 p-2.5"
                >
                  <div className="font-mono-tabular mb-1.5 font-semibold text-slate-700">
                    {row.sourceFile
                      ? `${row.sourceFile}${row.sheetName ? ` [ชีต ${row.sheetName}]` : ''} · แถวที่ ${row.originalRowNumber ?? row.rowNumber}`
                      : `แถวที่ ${row.rowNumber}`}
                  </div>
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
                    {Object.entries(row.data).map(([col, val]) => (
                      <React.Fragment key={col}>
                        <dt className="truncate text-slate-500" title={col}>
                          {col}
                        </dt>
                        <dd className="truncate font-medium text-slate-900" title={val || '-'}>
                          {val || '-'}
                        </dd>
                      </React.Fragment>
                    ))}
                  </dl>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <h4 className="font-semibold text-slate-800">
            ข้อมูลต้นฉบับจากไฟล์ Payout ({record.payoutRawRows.length} แถว)
          </h4>
          {record.payoutRawRows.length === 0 ? (
            <p className="mt-2 text-slate-500">ไม่พบรหัสนี้ในไฟล์ Payout ที่อัปโหลด</p>
          ) : (
            <div className="mt-2 space-y-2.5">
              {record.payoutRawRows.map((row) => (
                <div
                  key={`p-${row.rowNumber}`}
                  className="rounded border border-slate-100 bg-slate-50/70 p-2.5"
                >
                  <div className="font-mono-tabular mb-1.5 font-semibold text-slate-700">
                    {row.sourceFile
                      ? `${row.sourceFile}${row.sheetName ? ` [ชีต ${row.sheetName}]` : ''} · แถวที่ ${row.originalRowNumber ?? row.rowNumber}`
                      : `แถวที่ ${row.rowNumber}`}
                  </div>
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
                    {Object.entries(row.data).map(([col, val]) => (
                      <React.Fragment key={col}>
                        <dt className="truncate text-slate-500" title={col}>
                          {col}
                        </dt>
                        <dd className="truncate font-medium text-slate-900" title={val || '-'}>
                          {val || '-'}
                        </dd>
                      </React.Fragment>
                    ))}
                  </dl>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

const SettlementsBankView: React.FC<{
  settlements: SettlementGroup[];
  unmatchedBankLines: BankLineRecord[];
  hasBankStatement: boolean;
}> = ({ settlements, unmatchedBankLines, hasBankStatement }) => {
  return (
    <div className="divide-y divide-slate-200">
      {!hasBankStatement && (
        <div className="bg-slate-50/70 px-5 py-3 text-xs text-slate-600">
          ยังไม่ได้อัปโหลด Bank Statement — กำลังแสดงชุดโอน (Settlement Batches) ที่จัดกลุ่มจากไฟล์ Payout ตาม Settlement ID และวันที่โอน หากต้องการจับคู่กับเงินเข้าบัญชีธนาคารจริง สามารถอัปโหลดไฟล์ Bank Statement (.csv/.xlsx) เพิ่มด้านบนได้
        </div>
      )}

      {settlements.length === 0 ? (
        <div className="px-6 py-10 text-center text-sm text-slate-500">
          ไม่พบชุดโอน (Settlement) ในไฟล์ Payout
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                <th className="py-3 pr-3 pl-5">Settlement ID &amp; วันที่โอน / เข้าบัญชี</th>
                <th className="px-3 py-3">ออเดอร์ในชุดโอน</th>
                <th className="px-3 py-3 text-right">ยอด Payout CSV</th>
                <th className="px-3 py-3 text-right">ยอดเข้า Bank จริง</th>
                <th className="px-3 py-3 text-right">ส่วนต่าง Bank</th>
                <th className="py-3 pr-5 pl-3">สถานะการจับคู่บัญชี</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {settlements.map((s) => {
                const bankMeta = BANK_STATUS_META[s.bankMatchStatus];
                return (
                  <tr key={s.settlementKey} className="hover:bg-slate-50">
                    <td className="py-3 pr-3 pl-5 align-top">
                      <div className="font-mono-tabular font-semibold text-slate-900">
                        {s.settlementId}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500 tabular-nums">
                        วันโอน (Payout): {s.payoutDate || '-'}
                      </div>
                      {hasBankStatement && (
                        <div className="mt-0.5 text-xs text-slate-600 tabular-nums">
                          วันเงินเข้า (Bank Posting): {s.bankPostingDate || '-'}
                        </div>
                      )}
                    </td>

                    <td className="px-3 py-3 align-top">
                      <div className="text-xs font-medium text-slate-800 tabular-nums">
                        {s.orderCount} ออเดอร์ ({s.payoutRowCount} แถว)
                      </div>
                      <div className="font-mono-tabular mt-0.5 line-clamp-2 max-w-xs text-[11px] text-slate-500">
                        {s.orderKeys.join(', ')}
                      </div>
                    </td>

                    <td className="font-mono-tabular px-3 py-3 text-right align-top font-medium text-slate-900">
                      {formatBaht(s.netSettlementSatang)}
                    </td>

                    <td className="font-mono-tabular px-3 py-3 text-right align-top text-slate-900">
                      {hasBankStatement ? formatBaht(s.bankMatchedSatang) : '-'}
                    </td>

                    <td
                      className={`font-mono-tabular px-3 py-3 text-right align-top font-semibold ${
                        !hasBankStatement
                          ? 'text-slate-400'
                          : s.bankDiffSatang === 0
                            ? 'text-emerald-700'
                            : s.bankMatchStatus === 'ambiguous_amount_date'
                              ? 'text-amber-700'
                              : 'text-red-700'
                      }`}
                    >
                      {hasBankStatement ? formatBaht(s.bankDiffSatang, true) : '-'}
                    </td>

                    <td className="py-3 pr-5 pl-3 align-top">
                      <div className={`text-xs font-semibold ${bankMeta.color}`}>
                        {bankMeta.label}
                      </div>
                      {s.matchedBankLines.length > 0 && (
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          {s.matchedBankLines
                            .map(
                              (b) =>
                                `${b.sourceFile || 'Bank'}${b.sheetName ? ` [${b.sheetName}]` : ''} #${b.originalRowNumber ?? b.rowNumber} (โพสต์ ${b.date || '-'}): ${b.reference}`
                            )
                            .join(' · ')}
                        </div>
                      )}
                      {s.bankMatchStatus === 'ambiguous_amount_date' &&
                        s.candidateBankLines &&
                        s.candidateBankLines.length > 0 && (
                          <div className="mt-0.5 text-[11px] text-amber-800">
                            พบผู้สมัครที่ยอดตรงกัน {s.candidateBankLines.length} รายการ:{' '}
                            {s.candidateBankLines
                              .map(
                                (b) =>
                                  `${b.sourceFile || 'Bank'}${b.sheetName ? ` [${b.sheetName}]` : ''} #${b.originalRowNumber ?? b.rowNumber} (${b.date || '-'}): ${b.reference}`
                              )
                              .join(' · ')}
                          </div>
                        )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {hasBankStatement && unmatchedBankLines.length > 0 && (
        <div className="bg-amber-50/40 p-5">
          <h3 className="text-xs font-semibold text-amber-900">
            รายการเงินเข้าใน Bank Statement ที่ยังจับคู่ Settlement ไม่ได้ ({unmatchedBankLines.length} รายการ)
          </h3>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-amber-200 text-amber-800">
                  <th className="py-1.5 pr-3">ไฟล์ / ชีต / แถว</th>
                  <th className="py-1.5 pr-3">วันที่</th>
                  <th className="py-1.5 pr-3">รายละเอียด / อ้างอิง</th>
                  <th className="py-1.5 text-right">ยอดเงินเข้า</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-amber-100">
                {unmatchedBankLines.map((b) => (
                  <tr key={b.rowNumber}>
                    <td className="font-mono-tabular py-1.5 pr-3">
                      {b.sourceFile || 'Bank'}
                      {b.sheetName ? ` [${b.sheetName}]` : ''} #
                      {b.originalRowNumber ?? b.rowNumber}
                    </td>
                    <td className="font-mono-tabular py-1.5 pr-3">{b.date || '-'}</td>
                    <td className="py-1.5 pr-3 text-slate-800">{b.reference || '-'}</td>
                    <td className="font-mono-tabular py-1.5 text-right font-semibold text-slate-900">
                      {formatBaht(b.amountSatang)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
