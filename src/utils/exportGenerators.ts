import type {
  BreakdownFieldKey,
  ReconcileResult,
} from '../types/reconciliation';
import {
  escapeCsvCell,
  formatBaht,
  generateReconciliationCsv,
} from './csvParser';
import { BREAKDOWN_LABELS } from './reconcileEngine';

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
