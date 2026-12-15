import type {
  BreakdownFieldKey,
  ClaimEvidenceBundle,
  EvidenceItem,
  ReconciledRecord,
  ReconcileResult,
  SettlementGroup,
} from '../types/reconciliation';
import {
  escapeCsvCell,
  formatBaht,
  generateReconciliationCsv,
} from './csvParser';
import { BREAKDOWN_LABELS } from './reconcileEngine';
import { createZipBlob } from './zipBuilder';

/**
 * 1. Cleaned Export (`cleaned_reconciled.csv`):
 * Contains ONLY validated & reconciled rows (`validRecords`), excluding all quarantined invalid rows.
 */
export function generateCleanedExportCsv(result: ReconcileResult): string {
  return generateReconciliationCsv(result.validRecords);
}

/**
 * 2. Error Report (`error-report.csv`):
 * Contains all quarantined invalid rows (`invalidRecords`) plus structural/parse warnings.
 */
export function generateErrorReportCsv(result: ReconcileResult): string {
  const header = [
    'ฝั่งข้อมูล (Side)',
    'ไฟล์ต้นทาง (Source File)',
    'เลขแถว (Row Number)',
    'รหัสอ้างอิง (Reference ID)',
    'ประเภทข้อผิดพลาด (Error Type)',
    'ยอดเงินที่ถูกคัดออก Invalid (บาท)',
    'รายละเอียดข้อผิดพลาด (Message)',
    'คำแนะนำการแก้ไข (Suggested Fix)',
  ];

  const lines: string[] = [header.map(escapeCsvCell).join(',')];

  const coveredKeys = new Set<string>();

  for (const r of result.invalidRecords) {
    const side = r.invalidSide ?? (r.orderRowNumbers.length > 0 ? 'order' : 'payout');
    const rowNum =
      side === 'order' ? r.orderRowNumbers[0] ?? 0 : r.payoutRowNumbers[0] ?? 0;
    const rawRow = side === 'order' ? r.orderRawRows[0] : r.payoutRawRows[0];
    const sourceFile = rawRow?.sourceFile ?? '-';
    coveredKeys.add(`${side}:${rowNum}:${r.invalidReason ?? ''}`);

    const fixMap: Record<string, string> = {
      missing_source_ref: 'เติมรหัสอ้างอิง (Order ID) ที่หายไปในไฟล์ต้นฉบับ',
      scientific_notation: 'แก้คอลัมน์รหัสอ้างอิงใน Excel ให้เป็น Text ก่อนบันทึก CSV เพื่อไม่ให้เป็น E+',
      invalid_amount: 'ตรวจสอบรูปแบบตัวเลขยอดเงินให้ถูกต้อง (ไม่ควรเป็นช่องว่างหรือข้อความ)',
      duplicate_payout: 'ลบแถว Payout ที่ซ้ำซ้อนออก หรือตรวจสอบว่าไม่ใช่การ Export ซ้ำ',
    };

    const row = [
      side,
      sourceFile,
      String(rowNum),
      r.displayKey,
      r.invalidReason ?? 'invalid_row',
      (r.invalidSatang / 100).toFixed(2),
      r.anomalyMessages.join(' | '),
      fixMap[r.invalidReason ?? ''] ?? r.exception.nextFileToOpen,
    ];
    lines.push(row.map((c) => escapeCsvCell(String(c))).join(','));
  }

  for (const w of result.warnings) {
    const k = `${w.side}:${w.rowNumber}:${w.type}`;
    if (coveredKeys.has(k)) continue;
    const row = [
      w.side,
      w.sourceFile ?? '-',
      String(w.rowNumber),
      '-',
      w.type,
      '0.00',
      w.message,
      'ตรวจสอบโครงสร้างหัวตารางหรือจำนวนคอลัมน์ในแถวนี้',
    ];
    lines.push(row.map((c) => escapeCsvCell(String(c))).join(','));
  }

  return '\uFEFF' + lines.join('\r\n');
}

/**
 * 3. Unmatched Report (`unmatched.csv`):
 * Contains all unmatched orders (`missing_payout`), orphan payouts (`missing_order`), and mismatched shortfalls/excesses.
 */
export function generateUnmatchedCsv(result: ReconcileResult): string {
  const header = [
    'รหัสอ้างอิง (Reference ID)',
    'สถานะการกระทบยอด',
    'ระดับความน่าเชื่อถือ (Evidence Tier)',
    'ยอดคาดหวังฝั่งออเดอร์ (บาท)',
    'ยอดโอนจริงฝั่งโอน (บาท)',
    'ผลต่างสุทธิ (บาท)',
    'ยอด Missing Exposure (บาท)',
    'สาเหตุตามหลักฐาน (Exception Code)',
    'หลักฐานที่พบในไฟล์',
    'ไฟล์ที่ต้องเปิดตรวจสอบต่อ',
    'Settlement ID(s)',
    'วันที่ออเดอร์',
    'วันที่โอนเงิน',
  ];

  const lines: string[] = [header.map(escapeCsvCell).join(',')];

  const unmatched = result.validRecords.filter((r) => r.status !== 'matched');

  for (const r of unmatched) {
    const row = [
      r.displayKey,
      r.status,
      r.evidenceTier,
      (r.expectedSatang / 100).toFixed(2),
      (r.actualSatang / 100).toFixed(2),
      (r.diffSatang / 100).toFixed(2),
      (r.missingSatang / 100).toFixed(2),
      r.exception.code,
      r.exception.evidenceSummary,
      r.exception.nextFileToOpen,
      r.settlementIds.join(';') || '-',
      r.orderDate ?? '-',
      r.payoutDates.join(';') || r.payoutDate || '-',
    ];
    lines.push(row.map((c) => escapeCsvCell(String(c))).join(','));
  }

  return '\uFEFF' + lines.join('\r\n');
}

/**
 * 4. Claim Packet (`claim-packet.csv`):
 * Dispute-ready packet containing claimable shortfalls (underpaid mismatches & overdue missing payouts)
 * and bank settlement discrepancies with observed breakdown evidence & required next files.
 */
export function generateClaimPacketCsv(result: ReconcileResult): string {
  const header = [
    'ลำดับเคลม (Claim #)',
    'ประเภทเคสเคลม (Claim Type)',
    'รหัสอ้างอิง (Order / Settlement ID)',
    'ระดับความน่าเชื่อถือ (Evidence Tier)',
    'วันที่ออเดอร์',
    'วันที่โอนเงิน / Settlement',
    'ยอดคาดหวัง (บาท)',
    'ยอดโอนจริงที่ได้รับ (บาท)',
    'ยอดเรียกร้องส่วนต่าง / เงินขาด (บาท)',
    'สาเหตุตามหลักฐาน (Exception Code)',
    'รายละเอียดส่วนหักที่พบในไฟล์',
    'หลักฐานสรุปเพื่อแนบคำร้อง',
    'เอกสาร/ไฟล์ที่ต้องแนบเพิ่ม',
    'ไฟล์ต้นทาง (Order / Payout)',
  ];

  const lines: string[] = [header.map(escapeCsvCell).join(',')];

  let claimIndex = 1;
  const settlementById = new Map(
    result.settlements.map((s) => [s.settlementId.toUpperCase(), s])
  );

  // Order-level claimable records: missing_payout OR mismatch where actual < expected
  const claimableOrders = result.validRecords.filter(
    (r) => r.status === 'missing_payout' || (r.status === 'mismatch' && r.diffSatang < 0)
  );

  for (const r of claimableOrders) {
    const shortfallSatang =
      r.status === 'missing_payout'
        ? r.expectedSatang
        : Math.max(0, r.expectedSatang - r.actualSatang);

    const observedDeductions = (Object.keys(BREAKDOWN_LABELS) as BreakdownFieldKey[])
      .filter((k) => k !== 'bankPayoutSatang' && r.breakdown[k] !== 0)
      .map((k) => `${BREAKDOWN_LABELS[k].split(' (')[0]}: ${formatBaht(r.breakdown[k], true)}`)
      .join('; ');

    const orderSources = Array.from(
      new Set(r.orderRawRows.map((row) => row.sourceFile).filter(Boolean))
    ).join(', ');
    const payoutSources = Array.from(
      new Set(r.payoutRawRows.map((row) => row.sourceFile).filter(Boolean))
    ).join(', ');

    const stlBankStatus = r.settlementIds
      .map((id) => {
        const s = settlementById.get(id.toUpperCase());
        return s ? `${id} (${s.bankMatchStatus})` : id;
      })
      .join('; ');

    const claimType =
      r.status === 'missing_payout'
        ? 'MISSING_PAYOUT_CLAIM'
        : r.hasPartialRefund
          ? 'PARTIAL_REFUND_SHORTFALL'
          : r.isCrossPeriod
            ? 'CROSS_PERIOD_SHORTFALL'
            : 'PAYOUT_SHORTFALL_CLAIM';

    const row = [
      `CLM-${String(claimIndex).padStart(4, '0')}`,
      claimType,
      r.displayKey,
      r.evidenceTier,
      r.orderDate ?? '-',
      stlBankStatus || r.payoutDates.join(';') || '-',
      (r.expectedSatang / 100).toFixed(2),
      (r.actualSatang / 100).toFixed(2),
      (shortfallSatang / 100).toFixed(2),
      r.exception.code,
      observedDeductions || 'ไม่พบคอลัมน์ส่วนหักในไฟล์',
      r.exception.evidenceSummary,
      r.exception.nextFileToOpen,
      `Order: ${orderSources || '-'} | Payout: ${payoutSources || '-'}`,
    ];

    lines.push(row.map((c) => escapeCsvCell(String(c))).join(','));
    claimIndex += 1;
  }

  // Settlement-to-Bank claimable/actionable discrepancies (when Bank Statement uploaded)
  if (result.summary.hasBankStatement) {
    const bankDiscrepancies = result.settlements.filter(
      (s) =>
        s.bankMatchStatus === 'partial_credit' ||
        s.bankMatchStatus === 'bank_mismatch' ||
        s.bankMatchStatus === 'ambiguous_amount_date' ||
        (s.bankMatchStatus === 'missing_in_bank' && s.netSettlementSatang > 0)
    );

    for (const s of bankDiscrepancies) {
      const shortfallSatang =
        s.bankMatchStatus === 'missing_in_bank' ||
        s.bankMatchStatus === 'ambiguous_amount_date'
          ? s.netSettlementSatang
          : Math.max(0, s.netSettlementSatang - s.bankMatchedSatang);

      const claimType =
        s.bankMatchStatus === 'partial_credit'
          ? 'BANK_PARTIAL_CREDIT'
          : s.bankMatchStatus === 'ambiguous_amount_date'
            ? 'BANK_AMBIGUOUS_MATCH'
            : s.bankMatchStatus === 'bank_mismatch'
              ? 'BANK_SETTLEMENT_MISMATCH'
              : 'MISSING_BANK_DEPOSIT';

      const dateDisplay = s.bankPostingDate
        ? `Payout: ${s.payoutDate || '-'} | Bank: ${s.bankPostingDate}`
        : s.payoutDate || '-';

      const row = [
        `CLM-${String(claimIndex).padStart(4, '0')}`,
        claimType,
        s.settlementId,
        'missing',
        '-',
        dateDisplay,
        (s.netSettlementSatang / 100).toFixed(2),
        (s.bankMatchedSatang / 100).toFixed(2),
        (shortfallSatang / 100).toFixed(2),
        s.bankMatchStatus,
        `รวม ${s.orderCount} ออเดอร์ (${s.orderKeys.slice(0, 5).join(', ')}${s.orderCount > 5 ? '...' : ''})`,
        s.bankMatchStatus === 'ambiguous_amount_date'
          ? `ชุดโอน ${s.settlementId} พบรายการ Bank เข้าข่าย ${s.candidateBankLines?.length ?? 0} รายการ (ห้ามจับคู่อัตโนมัติ) ต้องระบุ Settlement ID ยืนยัน`
          : `ชุดโอน ${s.settlementId} ยอดตาม Payout ${formatBaht(s.netSettlementSatang)} แต่เข้า Bank ${formatBaht(s.bankMatchedSatang)}`,
        `แนบ Bank Statement วันที่ ${s.payoutDate || '-'} (±3 วัน) และใบสรุป Settlement ${s.settlementId}`,
        'Payout CSV vs Bank Statement CSV',
      ];
      lines.push(row.map((c) => escapeCsvCell(String(c))).join(','));
      claimIndex += 1;
    }
  }

  return '\uFEFF' + lines.join('\r\n');
}

export function formatEvidenceLocator(item: EvidenceItem): string {
  const sheetPart = item.sheetName ? ` [${item.sheetName}]` : '';
  return `${item.fileName}${sheetPart} แถว ${item.originalRowNumber} คอลัมน์ "${item.columnName}" = "${item.rawValue}"${
    item.normalizedValue ? ` (${item.normalizedValue})` : ''
  }`;
}

function summarizeSourceLocations(
  items: EvidenceItem[],
  side: 'order' | 'payout' | 'bank'
): string {
  const filtered = items.filter((e) => e.side === side);
  if (filtered.length === 0) return '-';
  const uniqueRows = Array.from(
    new Set(
      filtered.map(
        (e) =>
          `${e.fileName}${e.sheetName ? ` [${e.sheetName}]` : ''}#${e.originalRowNumber}`
      )
    )
  );
  return uniqueRows.join('; ');
}

function toCsvDocument(header: string[], rows: string[][]): string {
  const lines = [header.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map((cell) => escapeCsvCell(String(cell ?? ''))).join(','));
  }
  return '\uFEFF' + lines.join('\r\n');
}

function isBankDiscrepancySettlement(s: SettlementGroup): boolean {
  return (
    s.bankMatchStatus === 'partial_credit' ||
    s.bankMatchStatus === 'bank_mismatch' ||
    s.bankMatchStatus === 'ambiguous_amount_date' ||
    (s.bankMatchStatus === 'missing_in_bank' && s.netSettlementSatang > 0)
  );
}

export interface ClaimEvidenceBundleOptions {
  /** If provided, export only these specific ReconciledRecord keys (plus any linked settlement bank discrepancies). */
  filterRecordKeys?: string[];
  /** Include overpaid mismatches (`diffSatang > 0`) in addition to shortfalls/missing payouts. */
  includeOverpaidMismatches?: boolean;
}

/**
 * 5. Step 8 Claim Evidence Bundle:
 * Generates a self-contained 6-file evidence packet (`claim-index.csv`, `order-evidence.csv`,
 * `payout-evidence.csv`, `bank-evidence.csv`, `calculation.csv`, `readme.txt`) containing ONLY
 * the source rows and cell-level provenance relevant to the claimed discrepancies.
 */
export function generateClaimEvidenceBundle(
  result: ReconcileResult,
  options?: ClaimEvidenceBundleOptions
): ClaimEvidenceBundle {
  const keyFilterSet =
    options?.filterRecordKeys && options.filterRecordKeys.length > 0
      ? new Set(options.filterRecordKeys)
      : null;

  const settlementById = new Map(
    result.settlements.map((s) => [s.settlementId.toUpperCase(), s])
  );

  const selectedOrders: ReconciledRecord[] = keyFilterSet
    ? result.records.filter((r) => keyFilterSet.has(r.key))
    : result.validRecords.filter(
        (r) =>
          r.status === 'missing_payout' ||
          (r.status === 'mismatch' &&
            (options?.includeOverpaidMismatches ? r.diffSatang !== 0 : r.diffSatang < 0))
      );

  const selectedSettlements: SettlementGroup[] = result.summary.hasBankStatement
    ? keyFilterSet
      ? (() => {
          const linkedIds = new Set(
            selectedOrders.flatMap((r) => r.settlementIds.map((id) => id.toUpperCase()))
          );
          return result.settlements.filter(
            (s) =>
              linkedIds.has(s.settlementId.toUpperCase()) &&
              isBankDiscrepancySettlement(s)
          );
        })()
      : result.settlements.filter(isBankDiscrepancySettlement)
    : [];

  const claimIndexRows: string[][] = [];
  const orderEvidenceRows: string[][] = [];
  const payoutEvidenceRows: string[][] = [];
  const bankEvidenceRows: string[][] = [];
  const calculationRows: string[][] = [];

  let claimSeq = 1;
  let totalShortfallSatang = 0;
  let totalResidualSatang = 0;

  for (const r of selectedOrders) {
    const claimId = `CLM-${String(claimSeq).padStart(4, '0')}`;
    claimSeq += 1;

    const claimType =
      r.status === 'missing_payout'
        ? 'MISSING_PAYOUT_CLAIM'
        : r.status === 'missing_order'
          ? 'ORPHAN_PAYOUT_REVIEW'
          : r.status === 'invalid_row'
            ? 'QUARANTINED_ROW_FIX'
            : r.hasPartialRefund
              ? 'PARTIAL_REFUND_SHORTFALL'
              : r.isCrossPeriod
                ? 'CROSS_PERIOD_SHORTFALL'
                : r.diffSatang > 0
                  ? 'OVERPAID_PAYOUT_DIFF'
                  : 'PAYOUT_SHORTFALL_CLAIM';

    const shortfallSatang =
      r.status === 'missing_payout'
        ? r.expectedSatang
        : r.status === 'mismatch' && r.diffSatang < 0
          ? r.expectedSatang - r.actualSatang
          : r.status === 'mismatch'
            ? Math.abs(r.diffSatang)
            : r.missingSatang;
    totalShortfallSatang += shortfallSatang;
    totalResidualSatang += Math.abs(r.exception.unexplainedSatang);

    const deductionFields = (Object.keys(BREAKDOWN_LABELS) as BreakdownFieldKey[]).filter(
      (k) => k !== 'bankPayoutSatang' && r.breakdown[k] !== 0
    );
    const deductionsNetSatang = deductionFields.reduce(
      (sum, k) => sum + r.breakdown[k],
      0
    );
    const deductionsSummary =
      deductionFields
        .map(
          (k) =>
            `${BREAKDOWN_LABELS[k].split(' (')[0]}: ${formatBaht(r.breakdown[k], true)}`
        )
        .join('; ') || '-';

    const explainedSatang =
      r.status === 'mismatch' ? r.diffSatang - r.exception.unexplainedSatang : 0;

    const bankItemsForRecord = r.evidenceItems.filter((e) => e.side === 'bank');
    const orderSrc = summarizeSourceLocations(r.evidenceItems, 'order');
    const payoutSrc = summarizeSourceLocations(r.evidenceItems, 'payout');
    const bankSrc = summarizeSourceLocations(r.evidenceItems, 'bank');

    claimIndexRows.push([
      claimId,
      claimType,
      r.displayKey,
      r.evidenceTier,
      (r.expectedSatang / 100).toFixed(2),
      (deductionsNetSatang / 100).toFixed(2),
      (r.actualSatang / 100).toFixed(2),
      (shortfallSatang / 100).toFixed(2),
      (r.exception.unexplainedSatang / 100).toFixed(2),
      r.exception.code,
      orderSrc,
      payoutSrc,
      bankSrc,
      r.exception.nextFileToOpen,
    ]);

    for (const item of r.evidenceItems) {
      if (item.side === 'order') {
        orderEvidenceRows.push([
          claimId,
          r.displayKey,
          item.fileName,
          item.sheetName ?? '-',
          String(item.originalRowNumber),
          item.columnName,
          item.field,
          item.rawValue,
          item.normalizedValue ?? '-',
          item.rule,
          r.orderDate ?? '-',
          r.orderSourceStatus ?? '-',
        ]);
      } else if (item.side === 'payout') {
        payoutEvidenceRows.push([
          claimId,
          r.displayKey,
          r.settlementIds.join(';') || '-',
          item.fileName,
          item.sheetName ?? '-',
          String(item.originalRowNumber),
          item.columnName,
          item.field,
          item.rawValue,
          item.normalizedValue ?? '-',
          item.rule,
          r.payoutDates.join(';') || r.payoutDate || '-',
          r.payoutNote ?? '-',
        ]);
      }
    }

    // Bank cell evidence linked via settlementIds
    if (bankItemsForRecord.length > 0) {
      const primaryStl = r.settlementIds
        .map((id) => settlementById.get(id.toUpperCase()))
        .find(Boolean);
      for (const item of bankItemsForRecord) {
        bankEvidenceRows.push([
          claimId,
          r.settlementIds.join(';') || '-',
          primaryStl?.bankMatchStatus ?? item.rule,
          item.fileName,
          item.sheetName ?? '-',
          String(item.originalRowNumber),
          item.columnName,
          item.field,
          item.rawValue,
          item.normalizedValue ?? '-',
          item.rule,
          primaryStl ? (primaryStl.netSettlementSatang / 100).toFixed(2) : '-',
          primaryStl ? (primaryStl.bankMatchedSatang / 100).toFixed(2) : '-',
          primaryStl ? (primaryStl.bankDiffSatang / 100).toFixed(2) : '-',
        ]);
      }
    } else if (result.summary.hasBankStatement && r.settlementIds.length > 0) {
      const primaryStl = r.settlementIds
        .map((id) => settlementById.get(id.toUpperCase()))
        .find(Boolean);
      if (primaryStl) {
        bankEvidenceRows.push([
          claimId,
          primaryStl.settlementId,
          primaryStl.bankMatchStatus,
          '-',
          '-',
          '0',
          '-',
          'bankMatchStatus',
          primaryStl.bankMatchStatus,
          '-',
          primaryStl.bankMatchStatus,
          (primaryStl.netSettlementSatang / 100).toFixed(2),
          (primaryStl.bankMatchedSatang / 100).toFixed(2),
          (primaryStl.bankDiffSatang / 100).toFixed(2),
        ]);
      }
    }

    const orderLineage =
      r.evidenceItems
        .filter((e) => e.side === 'order' && e.field === 'expectedAmount')
        .map(formatEvidenceLocator)
        .join(' | ') || '-';
    const deductionLineage =
      r.evidenceItems
        .filter((e) => e.field.startsWith('deduction:'))
        .map(formatEvidenceLocator)
        .join(' | ') || '-';
    const payoutLineage =
      r.evidenceItems
        .filter((e) => e.side === 'payout' && e.field === 'payoutAmount')
        .map(formatEvidenceLocator)
        .join(' | ') || '-';
    const bankLineage =
      bankItemsForRecord
        .filter((e) => e.field.startsWith('bank') && e.field.endsWith('Amount'))
        .map(formatEvidenceLocator)
        .join(' | ') || '-';

    calculationRows.push([
      claimId,
      r.displayKey,
      r.status,
      (r.expectedSatang / 100).toFixed(2),
      (deductionsNetSatang / 100).toFixed(2),
      deductionsSummary,
      (r.actualSatang / 100).toFixed(2),
      (r.diffSatang / 100).toFixed(2),
      (explainedSatang / 100).toFixed(2),
      (r.exception.unexplainedSatang / 100).toFixed(2),
      (shortfallSatang / 100).toFixed(2),
      orderLineage,
      deductionLineage,
      payoutLineage,
      bankLineage,
    ]);
  }

  for (const s of selectedSettlements) {
    const claimId = `CLM-${String(claimSeq).padStart(4, '0')}`;
    claimSeq += 1;

    const expectedBank =
      s.reportedBankPayoutSatang !== 0
        ? s.reportedBankPayoutSatang
        : s.netSettlementSatang;
    const shortfallSatang =
      s.bankMatchStatus === 'missing_in_bank' ||
      s.bankMatchStatus === 'ambiguous_amount_date'
        ? expectedBank
        : Math.max(0, expectedBank - s.bankMatchedSatang);
    totalShortfallSatang += shortfallSatang;
    totalResidualSatang += Math.abs(s.bankDiffSatang);

    const claimType =
      s.bankMatchStatus === 'partial_credit'
        ? 'BANK_PARTIAL_CREDIT'
        : s.bankMatchStatus === 'ambiguous_amount_date'
          ? 'BANK_AMBIGUOUS_MATCH'
          : s.bankMatchStatus === 'bank_mismatch'
            ? 'BANK_SETTLEMENT_MISMATCH'
            : 'MISSING_BANK_DEPOSIT';

    const bankSrc = summarizeSourceLocations(s.evidenceItems, 'bank');
    const nextAction = `แนบ Bank Statement วันที่ ${s.payoutDate || '-'} (±3 วัน) และใบสรุป Settlement ${s.settlementId}`;

    claimIndexRows.push([
      claimId,
      claimType,
      s.settlementId,
      'missing',
      (expectedBank / 100).toFixed(2),
      '0.00',
      (s.bankMatchedSatang / 100).toFixed(2),
      (shortfallSatang / 100).toFixed(2),
      (s.bankDiffSatang / 100).toFixed(2),
      s.bankMatchStatus,
      '-',
      `Settlement ${s.settlementId} (${s.payoutRowCount} payout rows)`,
      bankSrc,
      nextAction,
    ]);

    if (s.evidenceItems.length > 0) {
      for (const item of s.evidenceItems) {
        bankEvidenceRows.push([
          claimId,
          s.settlementId,
          s.bankMatchStatus,
          item.fileName,
          item.sheetName ?? '-',
          String(item.originalRowNumber),
          item.columnName,
          item.field,
          item.rawValue,
          item.normalizedValue ?? '-',
          item.rule,
          (expectedBank / 100).toFixed(2),
          (s.bankMatchedSatang / 100).toFixed(2),
          (s.bankDiffSatang / 100).toFixed(2),
        ]);
      }
    } else {
      bankEvidenceRows.push([
        claimId,
        s.settlementId,
        s.bankMatchStatus,
        '-',
        '-',
        '0',
        '-',
        'bankMatchStatus',
        s.bankMatchStatus,
        '-',
        s.bankMatchStatus,
        (expectedBank / 100).toFixed(2),
        (s.bankMatchedSatang / 100).toFixed(2),
        (s.bankDiffSatang / 100).toFixed(2),
      ]);
    }

    const bankLineage =
      s.evidenceItems.map(formatEvidenceLocator).join(' | ') ||
      `ไม่พบแถวใน Bank Statement (${s.bankMatchStatus})`;

    calculationRows.push([
      claimId,
      s.settlementId,
      s.bankMatchStatus,
      (expectedBank / 100).toFixed(2),
      '0.00',
      `Settlement batch: ${s.orderCount} orders (${s.payoutRowCount} payout rows)`,
      (s.bankMatchedSatang / 100).toFixed(2),
      (s.bankDiffSatang / 100).toFixed(2),
      '0.00',
      (s.bankDiffSatang / 100).toFixed(2),
      (shortfallSatang / 100).toFixed(2),
      '-',
      '-',
      `Settlement ${s.settlementId} (${s.payoutDate || '-'})`,
      bankLineage,
    ]);
  }

  const claimIndexCsv = toCsvDocument(
    [
      'Claim #',
      'Claim Type',
      'Reference ID (Order / Settlement)',
      'Evidence Tier',
      'Expected Amount (THB)',
      'Observed Deductions Net (THB)',
      'Actual / Bank Matched (THB)',
      'Claimable Shortfall / Diff (THB)',
      'Residual Unexplained (THB)',
      'Exception Code',
      'Order Sources (File [Sheet]#Row)',
      'Payout Sources (File [Sheet]#Row)',
      'Bank Sources (File [Sheet]#Row)',
      'Next Required Action / Document',
    ],
    claimIndexRows
  );

  const orderEvidenceCsv = toCsvDocument(
    [
      'Claim #',
      'Order Reference ID',
      'File Name',
      'Sheet Name',
      'Original Row',
      'Column Name',
      'Field',
      'Raw Value',
      'Normalized Value',
      'Rule',
      'Order Date',
      'Order Status',
    ],
    orderEvidenceRows
  );

  const payoutEvidenceCsv = toCsvDocument(
    [
      'Claim #',
      'Order Reference ID',
      'Settlement ID',
      'File Name',
      'Sheet Name',
      'Original Row',
      'Column Name',
      'Field',
      'Raw Value',
      'Normalized Value',
      'Rule',
      'Payout Date',
      'Payout Note',
    ],
    payoutEvidenceRows
  );

  const bankEvidenceCsv = toCsvDocument(
    [
      'Claim #',
      'Settlement ID',
      'Bank Match Status',
      'File Name',
      'Sheet Name',
      'Original Row',
      'Column Name',
      'Field',
      'Raw Value',
      'Normalized Value',
      'Rule',
      'Settlement Expected Bank (THB)',
      'Bank Matched Total (THB)',
      'Bank Diff (THB)',
    ],
    bankEvidenceRows
  );

  const calculationCsv = toCsvDocument(
    [
      'Claim #',
      'Reference ID',
      'Status',
      'Expected Amount (THB)',
      'Observed Deductions Net (THB)',
      'Observed Deductions Breakdown',
      'Actual Payout / Bank Matched (THB)',
      'Expected vs Payout Diff (THB)',
      'Explained by Deductions (THB)',
      'Residual Unexplained (THB)',
      'Claimable Shortfall (THB)',
      'Order Lineage (File/Sheet/Row/Col)',
      'Deduction Lineage (File/Sheet/Row/Col)',
      'Payout Lineage (File/Sheet/Row/Col)',
      'Bank Lineage (File/Sheet/Row/Col)',
    ],
    calculationRows
  );

  const scopeNote = keyFilterSet
    ? `Scoped Single/Selected Claim Bundle (${selectedOrders.length} order record(s), ${selectedSettlements.length} bank discrepancy settlement(s))`
    : `Full Claim Evidence Bundle (${selectedOrders.length} order claim(s), ${selectedSettlements.length} bank discrepancy settlement(s))`;

  const readmeTxt = [
    'PGR Order-to-Payout Reconciliation — Claim Evidence Bundle',
    '============================================================',
    `Generated At (UTC): ${new Date().toISOString()}`,
    `Scope: ${scopeNote}`,
    `Total Claim Cases: ${claimIndexRows.length}`,
    `Total Claimable Shortfall / Diff: ${formatBaht(totalShortfallSatang)}`,
    `Total Residual Unexplained (abs): ${formatBaht(totalResidualSatang)}`,
    '',
    'Files Included in This Bundle (Cell-Level Traceability):',
    '1. claim-index.csv    — Master index of every claim (CLM-XXXX), shortfall, residual, and source File/Sheet/Row references.',
    '2. order-evidence.csv — Exact Order source cells (File Name, Sheet Name, Original Row, Column Name, Raw & Normalized Value, Rule).',
    '3. payout-evidence.csv— Exact Payout & Deduction source cells (every payout leg and every fee/discount/shipping/refund/tax cell).',
    '4. bank-evidence.csv  — Exact Bank Statement source cells matched (or flagged ambiguous) to linked Settlement IDs.',
    '5. calculation.csv    — Step-by-step arithmetic proof: Expected + Deductions vs Actual Payout = Residual, with cell lineage.',
    '6. readme.txt         — This manifest.',
    '',
    'Privacy & Data Minimization Guarantee:',
    '- Generated 100% locally in your browser. No files or sales figures were uploaded to any server.',
    '- Contains ONLY rows and cells directly referenced by the claimed discrepancies (clean matched sales rows are excluded).',
    '',
  ].join('\r\n');

  return {
    files: {
      'claim-index.csv': claimIndexCsv,
      'order-evidence.csv': orderEvidenceCsv,
      'payout-evidence.csv': payoutEvidenceCsv,
      'bank-evidence.csv': bankEvidenceCsv,
      'calculation.csv': calculationCsv,
      'readme.txt': readmeTxt,
    },
    claimCount: claimIndexRows.length,
    orderEvidenceRowCount: orderEvidenceRows.length,
    payoutEvidenceRowCount: payoutEvidenceRows.length,
    bankEvidenceRowCount: bankEvidenceRows.length,
    calculationRowCount: calculationRows.length,
  };
}

export function createClaimEvidenceZipBlob(bundle: ClaimEvidenceBundle): Blob {
  const now = new Date();
  return createZipBlob([
    { name: 'claim-index.csv', content: bundle.files['claim-index.csv'], modifiedAt: now },
    { name: 'order-evidence.csv', content: bundle.files['order-evidence.csv'], modifiedAt: now },
    { name: 'payout-evidence.csv', content: bundle.files['payout-evidence.csv'], modifiedAt: now },
    { name: 'bank-evidence.csv', content: bundle.files['bank-evidence.csv'], modifiedAt: now },
    { name: 'calculation.csv', content: bundle.files['calculation.csv'], modifiedAt: now },
    { name: 'readme.txt', content: bundle.files['readme.txt'], modifiedAt: now },
  ]);
}

