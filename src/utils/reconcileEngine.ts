import type {
  BankLineRecord,
  BankMatchStatus,
  BreakdownColumnMap,
  BreakdownFieldKey,
  ColumnMapping,
  CsvRow,
  DeductionType,
  DryRunSamplePair,
  DryRunSideMetrics,
  DryRunValidationReport,
  EvidenceItem,
  EvidenceTier,
  ExceptionInfo,
  FinancialBreakdown,
  MappingAssessment,
  MappingConfidence,
  NormalizedRow,
  ObservedDeduction,
  OrderMultiRowMode,
  ParsedCsv,
  PayoutLeg,
  ReconciledRecord,
  ReconcileResult,
  ReconcileStatus,
  RowWarning,
  SettlementGroup,
  SignRule,
} from '../types/reconciliation';
import { formatBaht, parseMoneyToSatang } from './csvParser';

// Priority keyword lists for Shopee, TikTok Shop, and Lazada (EN + TH)
const KEY_PATTERNS = [
  'order id',
  'order_id',
  'order sn',
  'ordersn',
  'order_sn',
  'order number',
  'order no',
  'order no.',
  'order item id',
  'reference id',
  'ref id',
  'หมายเลขคำสั่งซื้อ',
  'รหัสคำสั่งซื้อ',
  'เลขออเดอร์',
  'รหัสอ้างอิง',
  'เลขที่คำสั่งซื้อ',
];

const ORDER_AMOUNT_PATTERNS = [
  'total amount',
  'order total amount',
  'order amount',
  'grand total',
  'net sales',
  'buyer paid',
  'paid price',
  'expected payout',
  'subtotal after seller discounts',
  'order subtotal',
  'settlement amount',
  'ยอดรวมคำสั่งซื้อ',
  'จำนวนเงินทั้งหมด',
  'ยอดชำระ',
  'ราคาสุทธิ',
  'ยอดขายรวม',
  'ยอดออเดอร์',
];

const ORDER_LEVEL_TOTAL_HEADERS = [
  'total amount',
  'order total amount',
  'order total',
  'order amount',
  'grand total',
  'buyer paid',
  'ยอดรวมคำสั่งซื้อ',
  'จำนวนเงินทั้งหมด',
  'ยอดชำระทั้งหมด',
];

const PAYOUT_AMOUNT_PATTERNS = [
  'total released amount',
  'released amount',
  'net payout',
  'payout amount',
  'total settlement amount',
  'settlement amount',
  'net amount',
  'income amount',
  'amount',
  'ยอดเงินที่โอน',
  'ยอดโอนสุทธิ',
  'จำนวนเงินที่ได้รับ',
  'ยอดโอนจริง',
  'เงินโอนเข้าบัญชี',
  'รายได้สุทธิ',
  'ยอดเงินโอน',
  'จำนวนเงิน',
];

const SETTLEMENT_ID_PATTERNS = [
  'settlement id',
  'settlement_id',
  'payout id',
  'payout_id',
  'statement id',
  'statement number',
  'batch id',
  'payout reference',
  'รหัสชุดโอน',
  'รหัสโอนเงิน',
  'เลขที่สรุปยอด',
  'รหัส settlement',
];

const DATE_PATTERNS = [
  'payout date',
  'payout completed date',
  'payout completed',
  'release date',
  'settlement time',
  'settlement date',
  'order creation date',
  'created time',
  'order date',
  'paid time',
  'transaction date',
  'date',
  'วันที่สร้างคำสั่งซื้อ',
  'วันที่สั่งซื้อ',
  'วันที่โอน',
  'วันที่ทำรายการ',
  'วันที่',
];

const STATUS_PATTERNS = [
  'order status',
  'status',
  'สถานะคำสั่งซื้อ',
  'สถานะการสั่งซื้อ',
  'สถานะ',
];

const NOTE_PATTERNS = [
  'note',
  'remark',
  'description',
  'transaction type',
  'fee name',
  'type',
  'channel',
  'platform',
  'หมายเหตุ',
  'รายละเอียด',
  'ประเภทรายการ',
  'ช่องทาง',
];

const BREAKDOWN_PATTERNS: Record<BreakdownFieldKey, string[]> = {
  sellerDiscountSatang: [
    'seller discount',
    'seller voucher',
    'shop discount',
    'ส่วนลดร้านค้า',
    'โค้ดส่วนลดร้านค้า',
  ],
  platformDiscountSatang: [
    'platform discount',
    'shopee discount',
    'tiktok discount',
    'lazada discount',
    'ส่วนลดแพลตฟอร์ม',
  ],
  voucherSubsidySatang: [
    'voucher subsidy',
    'platform voucher',
    'voucher rebate',
    'คูปองสนับสนุน',
    'ส่วนลดคูปองแพลตฟอร์ม',
  ],
  shippingChargedSatang: [
    'shipping charged',
    'shipping fee charged',
    'shipping fee paid by buyer',
    'actual shipping fee',
    'seller shipping fee',
    'ค่าขนส่งที่เรียกเก็บ',
    'ค่าส่งที่หัก',
  ],
  shippingSubsidySatang: [
    'shipping subsidy',
    'shipping rebate',
    'shipping fee rebate',
    'ค่าขนส่งชดเชย',
    'ส่วนลดค่าจัดส่ง',
  ],
  campaignFeeSatang: [
    'campaign fee',
    'growth fee',
    'program fee',
    'flash sale fee',
    'service fee',
    'ค่าธรรมเนียมแคมเปญ',
    'ค่าบริการโปรแกรม',
  ],
  platformFeeSatang: [
    'platform fee',
    'commission fee',
    'transaction fee',
    'payment fee',
    'commission',
    'ค่าธรรมเนียมแพลตฟอร์ม',
    'ค่าคอมมิชชั่น',
    'ค่าธรรมเนียมการขาย',
  ],
  adsSatang: [
    'ads fee',
    'ads spend',
    'ads deduction',
    'ads',
    'sponsored',
    'ค่าโฆษณา',
  ],
  refundSatang: [
    'refund amount',
    'refund',
    'buyer refund',
    'คืนเงิน',
    'ยอดคืนเงิน',
  ],
  returnSatang: [
    'return amount',
    'return',
    'return deduction',
    'คืนสินค้า',
    'หักคืนสินค้า',
  ],
  adjustmentSatang: [
    'adjustment',
    'compensation',
    'clawback',
    'reversal',
    'ปรับยอด',
    'เงินชดเชย',
  ],
  taxSatang: [
    'withholding tax',
    'wht',
    'vat',
    'tax',
    'ภาษีหัก ณ ที่จ่าย',
    'ภาษี',
  ],
  bankPayoutSatang: [
    'bank payout',
    'bank transfer',
    'bank amount',
    'transferred to bank',
    'ยอดโอนเข้าบัญชีธนาคาร',
    'โอนเข้าบัญชี',
  ],
};

export const BREAKDOWN_LABELS: Record<BreakdownFieldKey, string> = {
  sellerDiscountSatang: 'ส่วนลดร้านค้า (Seller Discount)',
  platformDiscountSatang: 'ส่วนลดแพลตฟอร์ม (Platform Discount)',
  voucherSubsidySatang: 'คูปองสนับสนุน (Voucher Subsidy)',
  shippingChargedSatang: 'ค่าขนส่งที่หัก (Shipping Charged)',
  shippingSubsidySatang: 'ค่าขนส่งชดเชย (Shipping Subsidy)',
  campaignFeeSatang: 'ค่าแคมเปญ/โปรแกรม (Campaign/Growth Fee)',
  platformFeeSatang: 'ค่าธรรมเนียมแพลตฟอร์ม (Platform Fee)',
  adsSatang: 'ค่าโฆษณา (Ads)',
  refundSatang: 'คืนเงิน (Refund)',
  returnSatang: 'คืนสินค้า (Return)',
  adjustmentSatang: 'ปรับยอด/ชดเชย (Adjustment)',
  taxSatang: 'ภาษี/หัก ณ ที่จ่าย (Tax)',
  bankPayoutSatang: 'ยอดโอนเข้าธนาคาร (Bank Payout)',
};

const BANK_DATE_PATTERNS = ['date', 'transaction date', 'posting date', 'วันที่ทำรายการ', 'วันที่'];
const BANK_AMOUNT_PATTERNS = [
  'credit',
  'deposit',
  'amount',
  'bank payout',
  'ยอดเงินเข้า',
  'เงินฝาก',
  'จำนวนเงิน',
];
const BANK_REF_PATTERNS = [
  'reference',
  'ref',
  'description',
  'particulars',
  'details',
  'settlement id',
  'รายการ',
  'รายละเอียด',
  'อ้างอิง',
];

function findBestHeader(headers: string[], patterns: string[]): string {
  const lowerHeaders = headers.map((h) => h.toLowerCase().trim());

  for (const pattern of patterns) {
    const idx = lowerHeaders.indexOf(pattern);
    if (idx !== -1) return headers[idx];
  }

  for (const pattern of patterns) {
    const idx = lowerHeaders.findIndex((h) => h.includes(pattern));
    if (idx !== -1) return headers[idx];
  }

  return '';
}

export function createEmptyBreakdownCols(): BreakdownColumnMap {
  return {
    sellerDiscountSatang: '',
    platformDiscountSatang: '',
    voucherSubsidySatang: '',
    shippingChargedSatang: '',
    shippingSubsidySatang: '',
    campaignFeeSatang: '',
    platformFeeSatang: '',
    adsSatang: '',
    refundSatang: '',
    returnSatang: '',
    adjustmentSatang: '',
    taxSatang: '',
    bankPayoutSatang: '',
  };
}

export function createEmptyBreakdown(): FinancialBreakdown {
  return {
    sellerDiscountSatang: 0,
    platformDiscountSatang: 0,
    voucherSubsidySatang: 0,
    shippingChargedSatang: 0,
    shippingSubsidySatang: 0,
    campaignFeeSatang: 0,
    platformFeeSatang: 0,
    adsSatang: 0,
    refundSatang: 0,
    returnSatang: 0,
    adjustmentSatang: 0,
    taxSatang: 0,
    bankPayoutSatang: 0,
    observedFields: [],
  };
}

const PURE_DEDUCTION_FIELDS = new Set<BreakdownFieldKey>([
  'sellerDiscountSatang',
  'platformDiscountSatang',
  'shippingChargedSatang',
  'campaignFeeSatang',
  'platformFeeSatang',
  'adsSatang',
  'refundSatang',
  'returnSatang',
  'taxSatang',
]);

export const DEDUCTION_TYPE_LABELS: Record<DeductionType, string> = {
  seller_discount: 'Seller Discount',
  platform_discount: 'Platform Discount',
  voucher_subsidy: 'Voucher Subsidy',
  shipping_charged: 'Shipping Charged',
  shipping_subsidy: 'Shipping Subsidy',
  campaign_fee: 'Campaign/Growth Fee',
  commission_fee: 'Commission Fee',
  payment_fee: 'Payment Fee',
  transaction_fee: 'Transaction Fee',
  platform_fee: 'Platform Fee',
  ads: 'Ads',
  refund: 'Refund',
  return: 'Return',
  adjustment: 'Adjustment',
  tax: 'Tax',
  bank_payout: 'Bank Payout',
};

export function normalizeDeductionSign(
  field: BreakdownFieldKey,
  rawSatang: number,
  sourceMode: 'wide_column' | 'long_row'
): { normalizedSatang: number; signRule: SignRule } {
  if (
    sourceMode === 'wide_column' &&
    PURE_DEDUCTION_FIELDS.has(field) &&
    rawSatang > 0
  ) {
    return { normalizedSatang: -rawSatang, signRule: 'normalized' };
  }
  return { normalizedSatang: rawSatang, signRule: 'raw' };
}

export function resolveGranularDeductionType(
  field: BreakdownFieldKey,
  labelOrHeader: string
): DeductionType {
  if (field === 'platformFeeSatang') {
    const lower = labelOrHeader.toLowerCase();
    if (/commission|คอมมิชชั่น/i.test(lower)) return 'commission_fee';
    if (/payment|ชำระเงิน/i.test(lower)) return 'payment_fee';
    if (/transaction|ทำรายการ/i.test(lower)) return 'transaction_fee';
    return 'platform_fee';
  }
  const map: Record<Exclude<BreakdownFieldKey, 'platformFeeSatang'>, DeductionType> = {
    sellerDiscountSatang: 'seller_discount',
    platformDiscountSatang: 'platform_discount',
    voucherSubsidySatang: 'voucher_subsidy',
    shippingChargedSatang: 'shipping_charged',
    shippingSubsidySatang: 'shipping_subsidy',
    campaignFeeSatang: 'campaign_fee',
    adsSatang: 'ads',
    refundSatang: 'refund',
    returnSatang: 'return',
    adjustmentSatang: 'adjustment',
    taxSatang: 'tax',
    bankPayoutSatang: 'bank_payout',
  };
  return map[field];
}

export function summarizeObservedDeductions(
  deductions: ObservedDeduction[]
): FinancialBreakdown {
  const breakdown = createEmptyBreakdown();
  for (const item of deductions) {
    const field = item.breakdownField;
    breakdown[field] += item.normalizedSatang;
    if (!breakdown.observedFields.includes(field)) {
      breakdown.observedFields.push(field);
    }
  }
  return breakdown;
}

export function mergeBreakdowns(
  a: FinancialBreakdown,
  b: FinancialBreakdown
): FinancialBreakdown {
  const observed = new Set<BreakdownFieldKey>([
    ...a.observedFields,
    ...b.observedFields,
  ]);
  return {
    sellerDiscountSatang: a.sellerDiscountSatang + b.sellerDiscountSatang,
    platformDiscountSatang: a.platformDiscountSatang + b.platformDiscountSatang,
    voucherSubsidySatang: a.voucherSubsidySatang + b.voucherSubsidySatang,
    shippingChargedSatang: a.shippingChargedSatang + b.shippingChargedSatang,
    shippingSubsidySatang: a.shippingSubsidySatang + b.shippingSubsidySatang,
    campaignFeeSatang: a.campaignFeeSatang + b.campaignFeeSatang,
    platformFeeSatang: a.platformFeeSatang + b.platformFeeSatang,
    adsSatang: a.adsSatang + b.adsSatang,
    refundSatang: a.refundSatang + b.refundSatang,
    returnSatang: a.returnSatang + b.returnSatang,
    adjustmentSatang: a.adjustmentSatang + b.adjustmentSatang,
    taxSatang: a.taxSatang + b.taxSatang,
    bankPayoutSatang: a.bankPayoutSatang + b.bankPayoutSatang,
    observedFields: Array.from(observed),
  };
}

export function autoDetectMapping(
  orderCsv: ParsedCsv | null,
  payoutCsv: ParsedCsv | null,
  bankCsv: ParsedCsv | null = null
): ColumnMapping {
  const orderHeaders = orderCsv?.headers ?? [];
  const payoutHeaders = payoutCsv?.headers ?? [];
  const bankHeaders = bankCsv?.headers ?? [];

  let orderKeyCol = findBestHeader(orderHeaders, KEY_PATTERNS);
  let orderAmountCol = findBestHeader(orderHeaders, ORDER_AMOUNT_PATTERNS);
  const orderDateCol = findBestHeader(orderHeaders, DATE_PATTERNS);
  const orderStatusCol = findBestHeader(orderHeaders, STATUS_PATTERNS);

  let payoutKeyCol = findBestHeader(payoutHeaders, KEY_PATTERNS);
  let payoutAmountCol = findBestHeader(payoutHeaders, PAYOUT_AMOUNT_PATTERNS);
  const payoutDateCol = findBestHeader(payoutHeaders, DATE_PATTERNS);
  const payoutNoteCol = findBestHeader(payoutHeaders, NOTE_PATTERNS);
  const payoutSettlementIdCol = findBestHeader(payoutHeaders, SETTLEMENT_ID_PATTERNS);

  if (!orderKeyCol && orderHeaders.length > 0) {
    orderKeyCol = orderHeaders[0];
  }
  if (!orderAmountCol && orderHeaders.length > 1) {
    const numericCandidate = orderHeaders.find(
      (h) =>
        h !== orderKeyCol &&
        orderCsv?.rows.some((r) => parseMoneyToSatang(r.data[h] ?? '').satang !== null)
    );
    orderAmountCol = numericCandidate ?? '';
  }

  if (!payoutKeyCol && payoutHeaders.length > 0) {
    payoutKeyCol = payoutHeaders[0];
  }
  if (!payoutAmountCol && payoutHeaders.length > 1) {
    const numericCandidate = payoutHeaders.find(
      (h) =>
        h !== payoutKeyCol &&
        h !== payoutSettlementIdCol &&
        payoutCsv?.rows.some((r) => parseMoneyToSatang(r.data[h] ?? '').satang !== null)
    );
    payoutAmountCol = numericCandidate ?? '';
  }

  const breakdownCols = createEmptyBreakdownCols();
  const combinedSearchOrder = (field: BreakdownFieldKey) => {
    const patterns = BREAKDOWN_PATTERNS[field];
    // Discounts often live in either Payout or Order; fees/refunds/tax/bank live primarily in Payout
    const payoutMatch = findBestHeader(payoutHeaders, patterns);
    if (payoutMatch && payoutMatch !== payoutAmountCol && payoutMatch !== payoutKeyCol) {
      return payoutMatch;
    }
    const orderMatch = findBestHeader(orderHeaders, patterns);
    if (orderMatch && orderMatch !== orderAmountCol && orderMatch !== orderKeyCol) {
      return orderMatch;
    }
    return '';
  };

  (Object.keys(breakdownCols) as BreakdownFieldKey[]).forEach((field) => {
    breakdownCols[field] = combinedSearchOrder(field);
  });

  // Bank statement auto-detection
  const bankDateCol = findBestHeader(bankHeaders, BANK_DATE_PATTERNS);
  let bankAmountCol = findBestHeader(bankHeaders, BANK_AMOUNT_PATTERNS);
  const bankRefCol = findBestHeader(bankHeaders, BANK_REF_PATTERNS);
  if (!bankAmountCol && bankHeaders.length > 1) {
    bankAmountCol =
      bankHeaders.find(
        (h) =>
          h !== bankDateCol &&
          h !== bankRefCol &&
          bankCsv?.rows.some((r) => parseMoneyToSatang(r.data[h] ?? '').satang !== null)
      ) ?? '';
  }

  return {
    orderKeyCol,
    orderAmountCol,
    orderDateCol,
    orderStatusCol,
    payoutKeyCol,
    payoutAmountCol,
    payoutDateCol,
    payoutNoteCol,
    payoutSettlementIdCol,
    orderMultiRowMode: 'auto',
    breakdownCols,
    bankDateCol,
    bankAmountCol,
    bankRefCol,
  };
}

export function normalizeReferenceKey(raw: string): string {
  return raw.trim().replace(/^['#]+/, '').toUpperCase();
}

export function isScientificNotationRef(raw: string): boolean {
  return /^\d+(\.\d+)?[eE]\+\d+$/.test(raw.trim());
}

function classifyLongRowTransaction(
  note: string,
  amountSatang: number,
  rawAmount: string,
  amountCol: string,
  row: CsvRow,
  fallbackFileName: string,
  fallbackSheetName: string | undefined,
  breakdownCols: BreakdownColumnMap,
  deductions: ObservedDeduction[]
): void {
  if (!note) return;
  const lower = note.toLowerCase();

  const addIfUnmapped = (field: BreakdownFieldKey, value: number) => {
    if (!breakdownCols[field]) {
      const { normalizedSatang, signRule } = normalizeDeductionSign(
        field,
        value,
        'long_row'
      );
      deductions.push({
        type: resolveGranularDeductionType(field, note),
        breakdownField: field,
        rawLabel: note,
        sourceFile: row.sourceFile ?? fallbackFileName,
        sheetName: row.sheetName ?? fallbackSheetName,
        rowNumber: row.originalRowNumber ?? row.rowNumber,
        columnName: amountCol,
        rawValue: rawAmount,
        rawSatang: value,
        normalizedSatang,
        signRule,
        evidenceTier: 'proven',
      });
    }
  };

  if (/partial\s*refund|refund|คืนเงิน/i.test(lower)) {
    addIfUnmapped('refundSatang', amountSatang);
  } else if (/return|คืนสินค้า/i.test(lower)) {
    addIfUnmapped('returnSatang', amountSatang);
  } else if (/campaign|growth|flash\s*sale|program|แคมเปญ/i.test(lower)) {
    addIfUnmapped('campaignFeeSatang', amountSatang);
  } else if (/commission|platform\s*fee|transaction\s*fee|payment\s*fee|ค่าธรรมเนียม|ค่าคอมมิชชั่น/i.test(lower)) {
    addIfUnmapped('platformFeeSatang', amountSatang);
  } else if (/ads|sponsored|โฆษณา/i.test(lower)) {
    addIfUnmapped('adsSatang', amountSatang);
  } else if (/wht|vat|tax|ภาษี/i.test(lower)) {
    addIfUnmapped('taxSatang', amountSatang);
  } else if (/voucher|คูปอง/i.test(lower)) {
    addIfUnmapped('voucherSubsidySatang', amountSatang);
  } else if (/shipping|ขนส่ง|ค่าส่ง/i.test(lower)) {
    if (amountSatang < 0) {
      addIfUnmapped('shippingChargedSatang', amountSatang);
    } else {
      addIfUnmapped('shippingSubsidySatang', amountSatang);
    }
  } else if (/adjustment|compensation|clawback|reversal|ปรับยอด|ชดเชย/i.test(lower)) {
    addIfUnmapped('adjustmentSatang', amountSatang);
  }
}

function extractRowBreakdown(
  row: CsvRow,
  csv: ParsedCsv,
  side: 'order' | 'payout',
  amountSatang: number,
  rawAmount: string,
  amountCol: string,
  statusOrNote: string,
  breakdownCols: BreakdownColumnMap,
  otherSideHeaders: string[]
): { breakdown: FinancialBreakdown; observedDeductions: ObservedDeduction[] } {
  const observedDeductions: ObservedDeduction[] = [];
  const headerSet = new Set(csv.headers);
  const otherSet = new Set(otherSideHeaders);

  (Object.keys(breakdownCols) as BreakdownFieldKey[]).forEach((field) => {
    const col = breakdownCols[field];
    if (!col || !headerSet.has(col)) return;
    // If both CSVs happen to share the exact same breakdown column name, read from Payout side only to prevent double counting
    if (side === 'order' && otherSet.has(col)) return;

    const rawVal = (row.data[col] ?? '').trim();
    if (!rawVal) return;
    const parsed = parseMoneyToSatang(rawVal);
    if (parsed.satang !== null) {
      const { normalizedSatang, signRule } = normalizeDeductionSign(
        field,
        parsed.satang,
        'wide_column'
      );
      observedDeductions.push({
        type: resolveGranularDeductionType(field, col),
        breakdownField: field,
        rawLabel: col,
        sourceFile: row.sourceFile ?? csv.fileName,
        sheetName: row.sheetName ?? csv.sheetName,
        rowNumber: row.originalRowNumber ?? row.rowNumber,
        columnName: col,
        rawValue: rawVal,
        rawSatang: parsed.satang,
        normalizedSatang,
        signRule,
        evidenceTier: side === 'order' ? 'estimated' : 'proven',
      });
    }
  });

  if (side === 'payout' && statusOrNote) {
    classifyLongRowTransaction(
      statusOrNote,
      amountSatang,
      rawAmount,
      amountCol,
      row,
      csv.fileName,
      csv.sheetName,
      breakdownCols,
      observedDeductions
    );
  }

  return {
    breakdown: summarizeObservedDeductions(observedDeductions),
    observedDeductions,
  };
}

export function validateAndNormalizeRows(
  csv: ParsedCsv,
  side: 'order' | 'payout',
  keyCol: string,
  amountCol: string,
  dateCol: string,
  extraCol: string,
  settlementIdCol = '',
  breakdownCols: BreakdownColumnMap = createEmptyBreakdownCols(),
  otherSideHeaders: string[] = []
): {
  validRows: NormalizedRow[];
  invalidRows: NormalizedRow[];
  warnings: RowWarning[];
  duplicatePayoutCount: number;
} {
  const validRows: NormalizedRow[] = [];
  const invalidRows: NormalizedRow[] = [];
  const warnings: RowWarning[] = [...csv.parseWarnings];
  let duplicatePayoutCount = 0;

  if (!keyCol || !amountCol) {
    warnings.push({
      side,
      rowNumber: 1,
      type: 'header_mismatch',
      message:
        side === 'order'
          ? 'ยังไม่ได้เลือกคอลัมน์รหัสอ้างอิงหรือยอดเงินของไฟล์ Order'
          : 'ยังไม่ได้เลือกคอลัมน์รหัสอ้างอิงหรือยอดเงินของไฟล์ Payout',
    });
    return { validRows, invalidRows, warnings, duplicatePayoutCount };
  }

  const seenPayoutFingerprints = new Set<string>();

  for (const row of csv.rows) {
    const rawSourceRef = (row.data[keyCol] ?? '').trim();
    const rawAmount = (row.data[amountCol] ?? '').trim();
    const dateVal = dateCol ? (row.data[dateCol] ?? '').trim() : '';
    const extraVal = extraCol ? (row.data[extraCol] ?? '').trim() : '';
    const settlementId = settlementIdCol ? (row.data[settlementIdCol] ?? '').trim() : '';

    if (!rawSourceRef) {
      const msg = `แถวที่ ${row.rowNumber}: ขาดรหัสอ้างอิง (sourceRef) ในคอลัมน์ "${keyCol}"`;
      warnings.push({
        side,
        rowNumber: row.rowNumber,
        type: 'missing_source_ref',
        message: msg,
      });
      const parsedOptionalAmt = parseMoneyToSatang(rawAmount);
      invalidRows.push({
        side,
        rowNumber: row.rowNumber,
        sourceRef: '',
        rawSourceRef: '',
        amountSatang: parsedOptionalAmt.satang,
        rawAmount,
        date: dateVal || undefined,
        statusOrNote: extraVal || undefined,
        settlementId: settlementId || undefined,
        breakdown: createEmptyBreakdown(),
        observedDeductions: [],
        isValid: false,
        invalidReason: 'missing_source_ref',
        validationMessage: msg,
        rawRow: row,
      });
      continue;
    }

    if (isScientificNotationRef(rawSourceRef)) {
      const msg = `แถวที่ ${row.rowNumber}: รหัส "${rawSourceRef}" ถูก Excel แปลงเป็นเลขยกกำลัง (E+) ทำให้จับคู่ไม่ปลอดภัย`;
      warnings.push({
        side,
        rowNumber: row.rowNumber,
        type: 'scientific_notation',
        message: msg,
      });
      const parsedOptionalAmt = parseMoneyToSatang(rawAmount);
      invalidRows.push({
        side,
        rowNumber: row.rowNumber,
        sourceRef: normalizeReferenceKey(rawSourceRef),
        rawSourceRef,
        amountSatang: parsedOptionalAmt.satang,
        rawAmount,
        date: dateVal || undefined,
        statusOrNote: extraVal || undefined,
        settlementId: settlementId || undefined,
        breakdown: createEmptyBreakdown(),
        observedDeductions: [],
        isValid: false,
        invalidReason: 'scientific_notation',
        validationMessage: msg,
        rawRow: row,
      });
      continue;
    }

    const sourceRef = normalizeReferenceKey(rawSourceRef);
    const parsedAmt = parseMoneyToSatang(rawAmount);

    if (parsedAmt.satang === null) {
      const msg = `แถวที่ ${row.rowNumber} (${rawSourceRef}): ${parsedAmt.error ?? 'ค่าเงินไม่ถูกต้อง'}`;
      warnings.push({
        side,
        rowNumber: row.rowNumber,
        type: 'invalid_amount',
        message: msg,
      });
      invalidRows.push({
        side,
        rowNumber: row.rowNumber,
        sourceRef,
        rawSourceRef,
        amountSatang: null,
        rawAmount,
        date: dateVal || undefined,
        statusOrNote: extraVal || undefined,
        settlementId: settlementId || undefined,
        breakdown: createEmptyBreakdown(),
        observedDeductions: [],
        isValid: false,
        invalidReason: 'invalid_amount',
        validationMessage: msg,
        rawRow: row,
      });
      continue;
    }

    if (side === 'payout') {
      const canonicalRowSignature = csv.headers
        .map((h) => `${h}=${(row.data[h] ?? '').trim()}`)
        .join('|');
      const fingerprint = `${sourceRef}::${parsedAmt.satang}::${canonicalRowSignature}`;
      if (seenPayoutFingerprints.has(fingerprint)) {
        duplicatePayoutCount += 1;
        const msg = `แถวที่ ${row.rowNumber} (${rawSourceRef}): พบรายการโอนซ้ำซ้อนทุกคอลัมน์ (Duplicate Payout) จึงคัดออกเพื่อไม่ให้นับยอดซ้ำ`;
        warnings.push({
          side,
          rowNumber: row.rowNumber,
          type: 'duplicate_payout',
          message: msg,
        });
        invalidRows.push({
          side,
          rowNumber: row.rowNumber,
          sourceRef,
          rawSourceRef,
          amountSatang: parsedAmt.satang,
          rawAmount,
          date: dateVal || undefined,
          statusOrNote: extraVal || undefined,
          settlementId: settlementId || undefined,
          breakdown: createEmptyBreakdown(),
          observedDeductions: [],
          isValid: false,
          invalidReason: 'duplicate_payout',
          validationMessage: msg,
          rawRow: row,
        });
        continue;
      }
      seenPayoutFingerprints.add(fingerprint);
    }

    const { breakdown, observedDeductions } = extractRowBreakdown(
      row,
      csv,
      side,
      parsedAmt.satang,
      rawAmount,
      amountCol,
      extraVal,
      breakdownCols,
      otherSideHeaders
    );

    validRows.push({
      side,
      rowNumber: row.rowNumber,
      sourceRef,
      rawSourceRef: rawSourceRef.replace(/^[']+/, ''),
      amountSatang: parsedAmt.satang,
      rawAmount,
      date: dateVal || undefined,
      statusOrNote: extraVal || undefined,
      settlementId: settlementId || undefined,
      breakdown,
      observedDeductions,
      isValid: true,
      rawRow: row,
    });
  }

  return { validRows, invalidRows, warnings, duplicatePayoutCount };
}

interface ParsedDateInfo {
  year: number;
  month: number;
  day: number;
  ym: string;
  epochDay: number;
}

export function parseDateString(raw?: string): ParsedDateInfo | null {
  if (!raw) return null;
  const cleaned = raw.trim().split(/[\sT]+/)[0];
  if (!cleaned) return null;

  // YYYY-MM-DD or YYYY/MM/DD
  let m = cleaned.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  let year: number;
  let month: number;
  let day: number;

  if (m) {
    year = Number(m[1]);
    month = Number(m[2]);
    day = Number(m[3]);
  } else {
    // DD/MM/YYYY or DD-MM-YYYY
    m = cleaned.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
    if (!m) return null;
    day = Number(m[1]);
    month = Number(m[2]);
    year = Number(m[3]);
  }

  // Handle Buddhist Era years if > 2400
  if (year > 2400) year -= 543;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const utcMs = Date.UTC(year, month - 1, day);
  return {
    year,
    month,
    day,
    ym: `${year}-${String(month).padStart(2, '0')}`,
    epochDay: Math.floor(utcMs / 86_400_000),
  };
}

interface AggregatedOrder {
  displayKey: string;
  satang: number;
  rowNumbers: number[];
  rawRows: CsvRow[];
  normalizedRows: NormalizedRow[];
  dates: string[];
  statuses: string[];
  multiSkuDeduped: boolean;
  breakdown: FinancialBreakdown;
  observedDeductions: ObservedDeduction[];
}

interface AggregatedPayout {
  displayKey: string;
  satang: number;
  rowNumbers: number[];
  rawRows: CsvRow[];
  normalizedRows: NormalizedRow[];
  dates: string[];
  notes: string[];
  settlementIds: string[];
  legs: PayoutLeg[];
  hasPartialRefund: boolean;
  breakdown: FinancialBreakdown;
  observedDeductions: ObservedDeduction[];
}

function isOrderLevelTotalColumn(colName: string): boolean {
  const lower = colName.toLowerCase().trim();
  return ORDER_LEVEL_TOTAL_HEADERS.some((p) => lower === p || lower.includes(p));
}

function aggregateValidOrders(
  validOrderRows: NormalizedRow[],
  orderAmountCol: string,
  mode: OrderMultiRowMode
): Map<string, AggregatedOrder> {
  const grouped = new Map<string, NormalizedRow[]>();
  for (const row of validOrderRows) {
    const list = grouped.get(row.sourceRef);
    if (list) list.push(row);
    else grouped.set(row.sourceRef, [row]);
  }

  const result = new Map<string, AggregatedOrder>();
  const headerLooksOrderLevel = isOrderLevelTotalColumn(orderAmountCol);

  for (const [key, rows] of grouped.entries()) {
    const first = rows[0];
    const rowNumbers = rows.map((r) => r.rowNumber);
    const rawRows = rows.map((r) => r.rawRow);
    const dates = Array.from(new Set(rows.map((r) => r.date).filter(Boolean) as string[]));
    const statuses = Array.from(
      new Set(rows.map((r) => r.statusOrNote).filter(Boolean) as string[])
    );

    let satang = 0;
    let multiSkuDeduped = false;
    let observedDeductions: ObservedDeduction[] = [];

    if (rows.length === 1) {
      satang = first.amountSatang ?? 0;
      observedDeductions = [...first.observedDeductions];
    } else {
      const allSameAmount = rows.every((r) => r.amountSatang === first.amountSatang);
      const shouldDedupe =
        mode === 'dedupe_order_total' ||
        (mode === 'auto' && headerLooksOrderLevel && allSameAmount);

      if (shouldDedupe && allSameAmount) {
        satang = first.amountSatang ?? 0;
        multiSkuDeduped = true;
        observedDeductions = [...first.observedDeductions];
      } else {
        satang = rows.reduce((acc, r) => acc + (r.amountSatang ?? 0), 0);
        observedDeductions = rows.flatMap((r) => r.observedDeductions);
      }
    }

    result.set(key, {
      displayKey: first.rawSourceRef,
      satang,
      rowNumbers,
      rawRows,
      normalizedRows: rows,
      dates,
      statuses,
      multiSkuDeduped,
      breakdown: summarizeObservedDeductions(observedDeductions),
      observedDeductions,
    });
  }

  return result;
}

function aggregateValidPayouts(
  validPayoutRows: NormalizedRow[]
): Map<string, AggregatedPayout> {
  const grouped = new Map<string, NormalizedRow[]>();
  for (const row of validPayoutRows) {
    const list = grouped.get(row.sourceRef);
    if (list) list.push(row);
    else grouped.set(row.sourceRef, [row]);
  }

  const result = new Map<string, AggregatedPayout>();

  for (const [key, rows] of grouped.entries()) {
    const first = rows[0];
    let satang = 0;
    let hasPositive = false;
    let hasNegativeOrRefundKeyword = false;
    const observedDeductions: ObservedDeduction[] = [];
    const legs: PayoutLeg[] = [];

    const parsedDates = rows
      .map((r) => parseDateString(r.date))
      .filter(Boolean) as ParsedDateInfo[];
    const distinctMonths = new Set(parsedDates.map((d) => d.ym));
    const minEpoch = parsedDates.length > 0 ? Math.min(...parsedDates.map((d) => d.epochDay)) : 0;

    for (const r of rows) {
      const amt = r.amountSatang ?? 0;
      satang += amt;
      observedDeductions.push(...r.observedDeductions);

      if (amt > 0) hasPositive = true;
      const isClassifiedNonRefundDeduction =
        amt < 0 &&
        r.observedDeductions.length > 0 &&
        r.breakdown.refundSatang === 0 &&
        r.breakdown.returnSatang === 0;
      if (
        r.breakdown.refundSatang !== 0 ||
        r.breakdown.returnSatang !== 0 ||
        (r.statusOrNote &&
          /refund|clawback|return|คืนเงิน|คืนสินค้า|หักคืน/i.test(r.statusOrNote)) ||
        (amt < 0 && !isClassifiedNonRefundDeduction)
      ) {
        hasNegativeOrRefundKeyword = true;
      }

      const dInfo = parseDateString(r.date);
      const isCrossLeg = Boolean(
        dInfo &&
          ((distinctMonths.size > 1 && dInfo.epochDay > minEpoch) ||
            dInfo.epochDay - minEpoch > 14)
      );

      legs.push({
        rowNumber: r.rowNumber,
        originalRowNumber: r.rawRow.originalRowNumber ?? r.rowNumber,
        sourceFile: r.rawRow.sourceFile,
        sheetName: r.rawRow.sheetName,
        settlementId: r.settlementId,
        payoutDate: r.date,
        amountSatang: amt,
        note: r.statusOrNote,
        isCrossPeriodLeg: isCrossLeg,
      });
    }

    const hasExplicitRefundOrReturn =
      hasNegativeOrRefundKeyword && (hasPositive || rows.length > 1 || satang >= 0);

    result.set(key, {
      displayKey: first.rawSourceRef,
      satang,
      rowNumbers: rows.map((r) => r.rowNumber),
      rawRows: rows.map((r) => r.rawRow),
      normalizedRows: rows,
      dates: Array.from(new Set(rows.map((r) => r.date).filter(Boolean) as string[])),
      notes: Array.from(
        new Set(rows.map((r) => r.statusOrNote).filter(Boolean) as string[])
      ),
      settlementIds: Array.from(
        new Set(rows.map((r) => r.settlementId).filter(Boolean) as string[])
      ),
      legs,
      hasPartialRefund: hasExplicitRefundOrReturn,
      breakdown: summarizeObservedDeductions(observedDeductions),
      observedDeductions,
    });
  }

  return result;
}

function detectCrossPeriod(
  orderDates: string[],
  payoutDates: string[],
  payoutLegs: PayoutLeg[],
  payoutNotes: string[],
  status: ReconcileStatus
): { isCrossPeriod: boolean; reason?: string } {
  const parsedOrderDates = orderDates
    .map((d) => parseDateString(d))
    .filter(Boolean) as ParsedDateInfo[];
  const parsedPayoutDates = payoutDates
    .map((d) => parseDateString(d))
    .filter(Boolean) as ParsedDateInfo[];

  // 1. Multiple payout legs spanning different calendar months or > 14 days
  if (parsedPayoutDates.length >= 2) {
    const months = Array.from(new Set(parsedPayoutDates.map((d) => d.ym)));
    const epochs = parsedPayoutDates.map((d) => d.epochDay);
    const span = Math.max(...epochs) - Math.min(...epochs);
    if (months.length > 1 || span > 14 || payoutLegs.some((l) => l.isCrossPeriodLeg)) {
      return {
        isCrossPeriod: true,
        reason: `รายการโอน/ปรับยอดข้ามงวด (${payoutDates[0]} → ${payoutDates[payoutDates.length - 1]})`,
      };
    }
  }

  // 2. Order date month differs from Payout date month with > 7 days gap
  if (parsedOrderDates.length > 0 && parsedPayoutDates.length > 0) {
    const oDate = parsedOrderDates[0];
    const pDate = parsedPayoutDates[parsedPayoutDates.length - 1];
    if (oDate.ym !== pDate.ym && Math.abs(pDate.epochDay - oDate.epochDay) > 7) {
      return {
        isCrossPeriod: true,
        reason: `ออเดอร์งวด ${oDate.ym} โอน/ปรับยอดในงวด ${pDate.ym}`,
      };
    }
  }

  // 3. Explicit cross-period keyword in payout note (e.g. orphan payout from previous month)
  const noteText = payoutNotes.join(' ');
  if (
    status === 'missing_order' &&
    /cross[- ]?period|prior|previous|งวดก่อน|เดือนก่อน|รอบก่อน|ข้ามงวด/i.test(noteText)
  ) {
    return {
      isCrossPeriod: true,
      reason: `ยอดโอนข้ามงวดตามหมายเหตุต้นทาง: "${noteText}"`,
    };
  }

  return { isCrossPeriod: false };
}

function buildEvidenceBasedException(params: {
  status: ReconcileStatus;
  expectedSatang: number;
  actualSatang: number;
  diffSatang: number;
  breakdown: FinancialBreakdown;
  observedDeductions?: ObservedDeduction[];
  hasPartialRefund: boolean;
  isCrossPeriod: boolean;
  crossPeriodReason?: string;
  orderDate?: string;
  payoutDates: string[];
  payoutLegs: PayoutLeg[];
  payoutNote?: string;
  invalidSide?: 'order' | 'payout';
  invalidMessage?: string;
}): ExceptionInfo {
  const {
    status,
    expectedSatang,
    actualSatang,
    diffSatang,
    breakdown,
    observedDeductions = [],
    hasPartialRefund,
    isCrossPeriod,
    crossPeriodReason,
    orderDate,
    payoutDates,
    payoutLegs,
    payoutNote,
    invalidSide,
    invalidMessage,
  } = params;

  if (status === 'invalid_row') {
    return {
      code: 'duplicate_or_corrupt_row',
      label: 'ข้อมูลไม่สมบูรณ์ / รายการซ้ำซ้อน (Invalid)',
      evidenceSummary: invalidMessage ?? 'แถวไม่ผ่านการตรวจสอบ Contract',
      nextFileToOpen:
        invalidSide === 'order'
          ? 'เปิดไฟล์ Order CSV ต้นฉบับเพื่อแก้ไขรหัสอ้างอิงหรือค่าเงินให้ถูกต้อง'
          : 'เปิดไฟล์ Payout CSV ต้นฉบับเพื่อตรวจสอบแถวซ้ำซ้อนหรือข้อมูลที่เสียหาย',
      unexplainedSatang: 0,
    };
  }

  if (status === 'matched') {
    return {
      code: 'matched_ok',
      label: 'ยอดตรงกัน',
      evidenceSummary: `ยอดฝั่งออเดอร์ ${formatBaht(expectedSatang)} ตรงกับยอดโอนจริง ${formatBaht(actualSatang)}`,
      nextFileToOpen: '-',
      unexplainedSatang: 0,
    };
  }

  if (status === 'missing_payout') {
    return {
      code: 'pending_settlement_cycle',
      label: 'ยังไม่มีรายการโอน (Estimated / Pending)',
      evidenceSummary: `พบออเดอร์${orderDate ? ` วันที่ ${orderDate}` : ''} ยอดคาดหวัง ${formatBaht(expectedSatang)} แต่ยังไม่มีรายการโอนในไฟล์ Payout`,
      nextFileToOpen:
        'เปิดไฟล์: รายงานการโอนเงินรอบถัดไป (Next Settlement CSV) และรายงานสถานะการจัดส่งใน Seller Center',
      unexplainedSatang: expectedSatang,
    };
  }

  if (status === 'missing_order') {
    if (isCrossPeriod) {
      return {
        code: 'cross_period_adjustment',
        label: 'ยอดโอน/ปรับยอดข้ามงวด (ไม่มีในไฟล์ออเดอร์รอบนี้)',
        evidenceSummary: `${crossPeriodReason ?? 'มียอดโอนเข้า'} ยอดสุทธิ ${formatBaht(actualSatang, true)}`,
        nextFileToOpen:
          'เปิดไฟล์: รายงานคำสั่งซื้อย้อนหลัง (Prior-Period Order CSV) ช่วงงวดก่อนหน้าเพื่อจับคู่',
        unexplainedSatang: actualSatang,
      };
    }

    return {
      code: 'orphan_payout_no_order',
      label: 'มียอดโอนแต่ไม่พบในไฟล์ออเดอร์ (Orphan Income)',
      evidenceSummary: `พบยอดโอน ${formatBaht(actualSatang, true)}${payoutDates.length ? ` วันที่ ${payoutDates.join(', ')}` : ''}${payoutNote ? ` (${payoutNote})` : ''} แต่ไม่พบรหัสนี้ในไฟล์ Order`,
      nextFileToOpen:
        'เปิดไฟล์: รายงานคำสั่งซื้อย้อนหลัง (Prior-Period Order CSV) หรือรายงานเงินชดเชย/ปรับยอดของแพลตฟอร์ม',
      unexplainedSatang: actualSatang,
    };
  }

  // status === 'mismatch': strictly cite observed evidence; never guess!
  const evidenceParts: string[] = [];
  let explainedSatang = 0;

  // Check observed breakdown amounts (using granular DeductionType labels for platform fees when available)
  if (breakdown.platformFeeSatang !== 0) {
    const granularPlatformFees = new Map<DeductionType, number>();
    for (const d of observedDeductions) {
      if (d.breakdownField === 'platformFeeSatang' && d.normalizedSatang !== 0) {
        granularPlatformFees.set(
          d.type,
          (granularPlatformFees.get(d.type) ?? 0) + d.normalizedSatang
        );
      }
    }
    if (granularPlatformFees.size > 0) {
      for (const [dType, sumSatang] of granularPlatformFees.entries()) {
        if (sumSatang !== 0) {
          evidenceParts.push(
            `${DEDUCTION_TYPE_LABELS[dType]} ${formatBaht(sumSatang, true)}`
          );
        }
      }
    } else {
      evidenceParts.push(`Platform Fee ${formatBaht(breakdown.platformFeeSatang, true)}`);
    }
    explainedSatang += breakdown.platformFeeSatang;
  }
  if (breakdown.campaignFeeSatang !== 0) {
    evidenceParts.push(`Campaign/Growth Fee ${formatBaht(breakdown.campaignFeeSatang, true)}`);
    explainedSatang += breakdown.campaignFeeSatang;
  }
  if (breakdown.adsSatang !== 0) {
    evidenceParts.push(`Ads ${formatBaht(breakdown.adsSatang, true)}`);
    explainedSatang += breakdown.adsSatang;
  }
  if (breakdown.taxSatang !== 0) {
    evidenceParts.push(`Tax ${formatBaht(breakdown.taxSatang, true)}`);
    explainedSatang += breakdown.taxSatang;
  }
  if (breakdown.sellerDiscountSatang !== 0) {
    evidenceParts.push(`Seller Discount ${formatBaht(breakdown.sellerDiscountSatang, true)}`);
    explainedSatang += breakdown.sellerDiscountSatang;
  }
  if (breakdown.platformDiscountSatang !== 0) {
    evidenceParts.push(`Platform Discount ${formatBaht(breakdown.platformDiscountSatang, true)}`);
    explainedSatang += breakdown.platformDiscountSatang;
  }
  if (breakdown.voucherSubsidySatang !== 0) {
    evidenceParts.push(`Voucher Subsidy ${formatBaht(breakdown.voucherSubsidySatang, true)}`);
    explainedSatang += breakdown.voucherSubsidySatang;
  }
  if (breakdown.shippingChargedSatang !== 0) {
    evidenceParts.push(`Shipping Charged ${formatBaht(breakdown.shippingChargedSatang, true)}`);
    explainedSatang += breakdown.shippingChargedSatang;
  }
  if (breakdown.shippingSubsidySatang !== 0) {
    evidenceParts.push(`Shipping Subsidy ${formatBaht(breakdown.shippingSubsidySatang, true)}`);
    explainedSatang += breakdown.shippingSubsidySatang;
  }
  if (breakdown.refundSatang !== 0) {
    evidenceParts.push(`Refund ${formatBaht(breakdown.refundSatang, true)}`);
    explainedSatang += breakdown.refundSatang;
  }
  if (breakdown.returnSatang !== 0) {
    evidenceParts.push(`Return ${formatBaht(breakdown.returnSatang, true)}`);
    explainedSatang += breakdown.returnSatang;
  }
  if (breakdown.adjustmentSatang !== 0) {
    evidenceParts.push(`Adjustment ${formatBaht(breakdown.adjustmentSatang, true)}`);
    explainedSatang += breakdown.adjustmentSatang;
  }

  // Also include multi-leg partial refund evidence even if only signed leg amounts were given
  const negativeLegs = payoutLegs.filter((l) => l.amountSatang < 0);
  const legRefundSatang = negativeLegs.reduce((s, l) => s + l.amountSatang, 0);

  if (hasPartialRefund || breakdown.refundSatang !== 0 || breakdown.returnSatang !== 0) {
    const legSummary =
      negativeLegs.length > 0
        ? `รายการหักคืนเงิน ${negativeLegs.map((l) => `${formatBaht(l.amountSatang, true)} (${l.payoutDate ?? 'ไม่ระบุวันที่'})`).join(', ')}`
        : evidenceParts.join(', ');

    const effectiveExplained =
      evidenceParts.length > 0 ? explainedSatang : legRefundSatang;
    const unexplained = diffSatang - effectiveExplained;

    return {
      code: 'partial_refund',
      label: 'คืนเงิน/คืนสินค้าบางส่วน (Partial Refund)',
      evidenceSummary: `ส่วนต่าง ${formatBaht(diffSatang, true)} จากหลักฐาน: ${legSummary || evidenceParts.join(', ')}`,
      nextFileToOpen:
        'เปิดไฟล์: Return / Refund Statement เพื่อตรวจสอบหมายเลขคำร้องคืนเงินของลูกค้า',
      unexplainedSatang: Math.abs(unexplained) <= 1 ? 0 : unexplained,
    };
  }

  if (isCrossPeriod) {
    return {
      code: 'cross_period_adjustment',
      label: 'ปรับยอดข้ามงวด (Cross-Period Adjustment)',
      evidenceSummary: `${crossPeriodReason ?? 'โอน/ปรับยอดคนละรอบบัญชี'} (ส่วนต่างสุทธิ ${formatBaht(diffSatang, true)}${evidenceParts.length ? `; พบ ${evidenceParts.join(', ')}` : ''})`,
      nextFileToOpen:
        'เปิดไฟล์: Settlement Statement งวดก่อนหน้าและงวดถัดไปเพื่อตรวจยอดโอนที่เหลือของออเดอร์นี้',
      unexplainedSatang: evidenceParts.length > 0 ? diffSatang - explainedSatang : diffSatang,
    };
  }

  if (
    breakdown.platformFeeSatang !== 0 ||
    breakdown.campaignFeeSatang !== 0 ||
    breakdown.adsSatang !== 0 ||
    breakdown.taxSatang !== 0
  ) {
    const unexplained = diffSatang - explainedSatang;
    return {
      code: 'fee_and_commission_deduction',
      label: 'หักค่าธรรมเนียม / แคมเปญ / โฆษณา / ภาษี',
      evidenceSummary: `พบรายการหักในไฟล์: ${evidenceParts.join(', ')}`,
      nextFileToOpen:
        Math.abs(unexplained) > 1
          ? `เปิดไฟล์: Income / Fee Statement ฉบับเต็ม (ยังมีส่วนต่างอีก ${formatBaht(unexplained, true)} ที่คอลัมน์ปัจจุบันไม่ได้แจกแจง)`
          : 'เปิดไฟล์: Fee Invoice / หนังสือรับรองหัก ณ ที่จ่าย (หากต้องการตรวจอัตรา %)',
      unexplainedSatang: Math.abs(unexplained) <= 1 ? 0 : unexplained,
    };
  }

  if (
    breakdown.sellerDiscountSatang !== 0 ||
    breakdown.platformDiscountSatang !== 0 ||
    breakdown.voucherSubsidySatang !== 0
  ) {
    const unexplained = diffSatang - explainedSatang;
    return {
      code: 'discount_or_subsidy_gap',
      label: 'ส่วนต่างส่วนลด / คูปองสนับสนุน',
      evidenceSummary: `พบรายการในไฟล์: ${evidenceParts.join(', ')}`,
      nextFileToOpen:
        'เปิดไฟล์: Promotion / Voucher Detail Report เพื่อเทียบยอดส่วนลดร้านค้ากับโค้ดแพลตฟอร์ม',
      unexplainedSatang: Math.abs(unexplained) <= 1 ? 0 : unexplained,
    };
  }

  if (breakdown.shippingChargedSatang !== 0 || breakdown.shippingSubsidySatang !== 0) {
    const unexplained = diffSatang - explainedSatang;
    return {
      code: 'shipping_gap',
      label: 'ส่วนต่างค่าจัดส่ง / ชดเชยค่าส่ง',
      evidenceSummary: `พบรายการในไฟล์: ${evidenceParts.join(', ')}`,
      nextFileToOpen:
        'เปิดไฟล์: Logistics / Shipping Fee Statement เพื่อตรวจน้ำหนักพัสดุและค่าส่งที่ถูกหักจริง',
      unexplainedSatang: Math.abs(unexplained) <= 1 ? 0 : unexplained,
    };
  }

  if (breakdown.adjustmentSatang !== 0) {
    const unexplained = diffSatang - explainedSatang;
    return {
      code: 'adjustment_entry',
      label: 'รายการปรับยอด / ชดเชย (Adjustment)',
      evidenceSummary: `พบรายการปรับยอดในไฟล์: ${evidenceParts.join(', ')}`,
      nextFileToOpen:
        'เปิดไฟล์: Adjustment / Compensation Log ใน Seller Center เพื่อดูรายละเอียดเคสปรับยอด',
      unexplainedSatang: Math.abs(unexplained) <= 1 ? 0 : unexplained,
    };
  }

  // Strictly NO evidence in uploaded CSV -> MUST return 'unknown'
  return {
    code: 'unknown',
    label: 'unknown (ไม่พบหลักฐานแจกแจงในไฟล์)',
    evidenceSummary: `พบส่วนต่าง ${formatBaht(diffSatang, true)} แต่ไม่มีคอลัมน์หรือแถวหลักฐาน (Fee/Discount/Shipping/Refund/Tax/Adjustment) ในไฟล์ที่อัปโหลด`,
    nextFileToOpen:
      'เปิดไฟล์: Income / Settlement Statement ฉบับเต็ม (ที่มีคอลัมน์แจกแจงค่าธรรมเนียม) และ Order Detail CSV',
    unexplainedSatang: diffSatang,
  };
}

function buildNormalizedRowEvidenceItems(
  rows: NormalizedRow[],
  fallbackFileName: string,
  fallbackSheetName: string | undefined,
  mapping: ColumnMapping,
  options?: { multiSkuDeduped?: boolean; isQuarantined?: boolean; invalidReason?: string }
): EvidenceItem[] {
  const items: EvidenceItem[] = [];
  const isOrder = rows[0]?.side === 'order';
  const keyCol = isOrder ? mapping.orderKeyCol : mapping.payoutKeyCol;
  const amountCol = isOrder ? mapping.orderAmountCol : mapping.payoutAmountCol;
  const dateCol = isOrder ? mapping.orderDateCol : mapping.payoutDateCol;
  const extraCol = isOrder ? mapping.orderStatusCol : mapping.payoutNoteCol;
  const settlementCol = isOrder ? '' : mapping.payoutSettlementIdCol;

  rows.forEach((row, idx) => {
    const fileName = row.rawRow.sourceFile ?? fallbackFileName;
    const sheetName = row.rawRow.sheetName ?? fallbackSheetName;
    const originalRowNumber = row.rawRow.originalRowNumber ?? row.rowNumber;
    const quarantinePrefix = options?.isQuarantined
      ? `quarantined:${options.invalidReason ?? 'invalid_row'}:`
      : '';

    if (keyCol) {
      items.push({
        side: row.side,
        fileName,
        sheetName,
        originalRowNumber,
        columnName: keyCol,
        rawValue: row.rawSourceRef,
        normalizedValue: row.sourceRef || undefined,
        field: isOrder ? 'orderKey' : 'payoutKey',
        rule: `${quarantinePrefix}${isOrder ? 'order_key_normalized' : 'payout_key_normalized'}`,
      });
    }

    if (amountCol) {
      const amountRule = options?.isQuarantined
        ? `${quarantinePrefix}amount_parse`
        : isOrder
          ? options?.multiSkuDeduped
            ? idx === 0
              ? 'multi_sku_deduped_order_total'
              : 'multi_sku_duplicate_ignored'
            : rows.length > 1
              ? 'multi_row_sum'
              : 'single_row_order_total'
          : rows.length > 1
            ? 'multi_leg_payout_sum'
            : 'single_leg_payout';

      items.push({
        side: row.side,
        fileName,
        sheetName,
        originalRowNumber,
        columnName: amountCol,
        rawValue: row.rawAmount,
        normalizedValue:
          row.amountSatang !== null
            ? formatBaht(row.amountSatang, !isOrder)
            : 'INVALID',
        field: isOrder ? 'expectedAmount' : 'payoutAmount',
        rule: amountRule,
      });
    }

    if (settlementCol && row.settlementId) {
      items.push({
        side: row.side,
        fileName,
        sheetName,
        originalRowNumber,
        columnName: settlementCol,
        rawValue: row.settlementId,
        normalizedValue: row.settlementId.toUpperCase(),
        field: 'payoutSettlementId',
        rule: `${quarantinePrefix}settlement_group_key`,
      });
    }

    if (dateCol && row.date) {
      items.push({
        side: row.side,
        fileName,
        sheetName,
        originalRowNumber,
        columnName: dateCol,
        rawValue: row.date,
        normalizedValue: parseDateString(row.date)?.ym ?? row.date,
        field: isOrder ? 'orderDate' : 'payoutDate',
        rule: `${quarantinePrefix}date_extracted`,
      });
    }

    if (extraCol && row.statusOrNote) {
      items.push({
        side: row.side,
        fileName,
        sheetName,
        originalRowNumber,
        columnName: extraCol,
        rawValue: row.statusOrNote,
        field: isOrder ? 'orderStatus' : 'payoutNote',
        rule: `${quarantinePrefix}${isOrder ? 'order_status_raw' : 'payout_note_or_tx_type'}`,
      });
    }

    for (const d of row.observedDeductions) {
      items.push({
        side: row.side,
        fileName: d.sourceFile ?? fileName,
        sheetName: d.sheetName ?? sheetName,
        originalRowNumber: d.rowNumber,
        columnName: d.columnName,
        rawValue: d.rawValue,
        normalizedValue: formatBaht(d.normalizedSatang, true),
        field: `deduction:${d.type}`,
        rule: `${d.breakdownField}|${d.signRule}|${d.rawLabel}`,
      });
    }
  });

  return items;
}

function buildBankLineEvidenceItems(
  lines: BankLineRecord[],
  fallbackFileName: string,
  fallbackSheetName: string | undefined,
  mapping: ColumnMapping,
  matchStatus: BankMatchStatus
): EvidenceItem[] {
  const items: EvidenceItem[] = [];
  for (const bl of lines) {
    const fileName = bl.sourceFile ?? fallbackFileName;
    const sheetName = bl.sheetName ?? fallbackSheetName;
    const originalRowNumber = bl.originalRowNumber ?? bl.rowNumber;
    const rawAmt = mapping.bankAmountCol
      ? (bl.rawRow.data[mapping.bankAmountCol] ?? '').trim()
      : '';

    if (mapping.bankAmountCol) {
      items.push({
        side: 'bank',
        fileName,
        sheetName,
        originalRowNumber,
        columnName: mapping.bankAmountCol,
        rawValue: rawAmt || (bl.amountSatang / 100).toFixed(2),
        normalizedValue: formatBaht(bl.amountSatang, true),
        field:
          matchStatus === 'ambiguous_amount_date'
            ? 'bankCandidateAmount'
            : 'bankMatchedAmount',
        rule: matchStatus,
      });
    }
    if (mapping.bankRefCol && bl.reference) {
      items.push({
        side: 'bank',
        fileName,
        sheetName,
        originalRowNumber,
        columnName: mapping.bankRefCol,
        rawValue: bl.reference,
        field: 'bankReference',
        rule: matchStatus,
      });
    }
    if (mapping.bankDateCol && bl.date) {
      items.push({
        side: 'bank',
        fileName,
        sheetName,
        originalRowNumber,
        columnName: mapping.bankDateCol,
        rawValue: bl.date,
        normalizedValue: parseDateString(bl.date)?.ym ?? bl.date,
        field: 'bankDate',
        rule: matchStatus,
      });
    }
  }
  return items;
}

function buildInvalidRecord(
  row: NormalizedRow,
  index: number,
  sourceCsv: ParsedCsv,
  mapping: ColumnMapping
): ReconciledRecord {
  const amt = row.amountSatang ?? 0;
  const reasonLabel = row.validationMessage ?? 'แถวข้อมูลไม่สมบูรณ์';
  const exception = buildEvidenceBasedException({
    status: 'invalid_row',
    expectedSatang: 0,
    actualSatang: 0,
    diffSatang: 0,
    breakdown: createEmptyBreakdown(),
    hasPartialRefund: false,
    isCrossPeriod: false,
    payoutDates: [],
    payoutLegs: [],
    invalidSide: row.side,
    invalidMessage: reasonLabel,
  });

  const evidenceItems = buildNormalizedRowEvidenceItems(
    [row],
    sourceCsv.fileName,
    sourceCsv.sheetName,
    mapping,
    { isQuarantined: true, invalidReason: row.invalidReason }
  );

  return {
    key: `INVALID_${row.side.toUpperCase()}_${row.rowNumber}_${index}`,
    displayKey:
      row.rawSourceRef || `(ไม่มีรหัส - ${row.side.toUpperCase()} แถว ${row.rowNumber})`,
    status: 'invalid_row',
    evidenceTier: 'invalid',
    expectedSatang: 0,
    actualSatang: 0,
    diffSatang: 0,
    provenSatang: 0,
    estimatedSatang: 0,
    missingSatang: 0,
    invalidSatang: amt,
    orderRowNumbers: row.side === 'order' ? [row.rowNumber] : [],
    payoutRowNumbers: row.side === 'payout' ? [row.rowNumber] : [],
    orderRawRows: row.side === 'order' ? [row.rawRow] : [],
    payoutRawRows: row.side === 'payout' ? [row.rawRow] : [],
    orderDate: row.side === 'order' ? row.date : undefined,
    orderSourceStatus: row.side === 'order' ? row.statusOrNote : undefined,
    payoutDate: row.side === 'payout' ? row.date : undefined,
    payoutNote: row.side === 'payout' ? row.statusOrNote : undefined,
    settlementIds: row.settlementId ? [row.settlementId] : [],
    payoutDates: row.side === 'payout' && row.date ? [row.date] : [],
    payoutLegs: [],
    breakdown: createEmptyBreakdown(),
    observedDeductions: [],
    evidenceItems,
    exception,
    hasAnomaly: true,
    anomalyMessages: [reasonLabel],
    invalidSide: row.side,
    invalidReason: row.invalidReason,
  };
}

function parseBankStatementRows(
  bankCsv: ParsedCsv | null,
  mapping: ColumnMapping
): {
  bankLines: BankLineRecord[];
  warnings: RowWarning[];
} {
  if (!bankCsv || bankCsv.fatalError || !mapping.bankAmountCol) {
    return { bankLines: [], warnings: bankCsv?.parseWarnings ?? [] };
  }

  const warnings: RowWarning[] = [...bankCsv.parseWarnings];
  const bankLines: BankLineRecord[] = [];

  for (const row of bankCsv.rows) {
    const rawAmt = (row.data[mapping.bankAmountCol] ?? '').trim();
    const parsed = parseMoneyToSatang(rawAmt);
    if (parsed.satang === null) {
      warnings.push({
        side: 'bank',
        rowNumber: row.rowNumber,
        sourceFile: row.sourceFile ?? bankCsv.fileName,
        type: 'invalid_amount',
        message: `Bank แถวที่ ${row.rowNumber}: ${parsed.error ?? 'ค่าเงินไม่ถูกต้อง'}`,
      });
      continue;
    }

    bankLines.push({
      rowNumber: row.rowNumber,
      originalRowNumber: row.originalRowNumber ?? row.rowNumber,
      sourceFile: row.sourceFile ?? bankCsv.fileName,
      sheetName: row.sheetName ?? bankCsv.sheetName,
      date: mapping.bankDateCol ? (row.data[mapping.bankDateCol] ?? '').trim() : '',
      reference: mapping.bankRefCol ? (row.data[mapping.bankRefCol] ?? '').trim() : '',
      amountSatang: parsed.satang,
      rawRow: row,
    });
  }

  return { bankLines, warnings };
}

function referenceContainsSettlementId(
  reference: string,
  settlementId: string
): boolean {
  const refLower = reference.toLowerCase();
  const idLower = settlementId.toLowerCase().trim();
  if (!idLower) return false;
  const escaped = idLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const boundaryRegex = new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i');
  return boundaryRegex.test(refLower);
}

function getExpectedBankSatang(stl: SettlementGroup): number {
  return stl.reportedBankPayoutSatang !== 0
    ? stl.reportedBankPayoutSatang
    : stl.netSettlementSatang;
}

function isBankLineAmountDateCandidate(
  stl: SettlementGroup,
  bankLine: BankLineRecord,
  toleranceSatang: number
): boolean {
  const expectedBank = getExpectedBankSatang(stl);
  if (Math.abs(bankLine.amountSatang - expectedBank) > toleranceSatang) {
    return false;
  }
  const stlDates = stl.payoutDate
    .split(',')
    .map((d) => parseDateString(d.trim()))
    .filter(Boolean) as ParsedDateInfo[];
  if (stlDates.length === 0) return true;
  const bDate = parseDateString(bankLine.date);
  if (!bDate) return true;
  return stlDates.some((d) => Math.abs(bDate.epochDay - d.epochDay) <= 3);
}

function buildSettlementsAndMatchBank(
  validPayoutRows: NormalizedRow[],
  recordByKey: Map<string, ReconciledRecord>,
  bankCsv: ParsedCsv | null,
  mapping: ColumnMapping,
  toleranceSatang: number
): {
  settlements: SettlementGroup[];
  unmatchedBankLines: BankLineRecord[];
  hasBankStatement: boolean;
} {
  const hasBankStatement = Boolean(
    bankCsv && !bankCsv.fatalError && mapping.bankAmountCol
  );
  const { bankLines } = parseBankStatementRows(bankCsv, mapping);

  const grouped = new Map<
    string,
    {
      settlementId: string;
      dates: Set<string>;
      orderKeys: Set<string>;
      payoutRowCount: number;
      netSettlementSatang: number;
      reportedBankPayoutSatang: number;
      observedDeductions: ObservedDeduction[];
    }
  >();

  for (const row of validPayoutRows) {
    const stlId = row.settlementId?.trim() || '';
    const pDate = row.date?.trim() || '';
    const groupKey = stlId
      ? `STL::${stlId.toUpperCase()}`
      : pDate
        ? `DATE::${pDate}`
        : 'UNGROUPED';
    const displayStlId = stlId || (pDate ? `BATCH-${pDate}` : 'UNSPECIFIED');

    let entry = grouped.get(groupKey);
    if (!entry) {
      entry = {
        settlementId: displayStlId,
        dates: new Set<string>(),
        orderKeys: new Set<string>(),
        payoutRowCount: 0,
        netSettlementSatang: 0,
        reportedBankPayoutSatang: 0,
        observedDeductions: [],
      };
      grouped.set(groupKey, entry);
    }

    if (pDate) entry.dates.add(pDate);
    entry.orderKeys.add(row.rawSourceRef);
    entry.payoutRowCount += 1;
    entry.netSettlementSatang += row.amountSatang ?? 0;
    entry.reportedBankPayoutSatang += row.breakdown.bankPayoutSatang;
    const recTier =
      recordByKey.get(normalizeReferenceKey(row.rawSourceRef))?.evidenceTier ??
      'proven';
    for (const d of row.observedDeductions) {
      entry.observedDeductions.push({ ...d, evidenceTier: recTier });
    }
  }

  const settlements: SettlementGroup[] = [];
  for (const [settlementKey, entry] of grouped.entries()) {
    const orderKeys = Array.from(entry.orderKeys);
    const hasCrossPeriodOrders = orderKeys.some((k) => {
      const rec = recordByKey.get(normalizeReferenceKey(k));
      return Boolean(rec?.isCrossPeriod);
    });
    const hasPartialRefunds = orderKeys.some((k) => {
      const rec = recordByKey.get(normalizeReferenceKey(k));
      return Boolean(rec?.hasPartialRefund);
    });

    const payoutDate = Array.from(entry.dates).sort().join(', ');

    settlements.push({
      settlementKey,
      settlementId: entry.settlementId,
      payoutDate,
      bankPostingDates: [],
      orderKeys,
      orderCount: orderKeys.length,
      payoutRowCount: entry.payoutRowCount,
      netSettlementSatang: entry.netSettlementSatang,
      reportedBankPayoutSatang: entry.reportedBankPayoutSatang,
      bankMatchedSatang: 0,
      bankDiffSatang: hasBankStatement ? -entry.netSettlementSatang : 0,
      bankMatchStatus: hasBankStatement ? 'missing_in_bank' : 'not_provided',
      matchedBankLines: [],
      hasCrossPeriodOrders,
      hasPartialRefunds,
      breakdown: summarizeObservedDeductions(entry.observedDeductions),
      observedDeductions: entry.observedDeductions,
      evidenceItems: [],
    });
  }

  settlements.sort((a, b) => a.settlementId.localeCompare(b.settlementId));

  if (hasBankStatement && bankLines.length > 0) {
    const usedBankRows = new Set<number>();

    // Rule 1 & Rule 5 & Rule 7 & Rule 8: Exact settlement/reference match first
    for (const stl of settlements) {
      if (stl.settlementId.startsWith('BATCH-') || stl.settlementId === 'UNSPECIFIED') {
        continue;
      }
      const matchingLines = bankLines.filter(
        (b) =>
          !usedBankRows.has(b.rowNumber) &&
          referenceContainsSettlementId(b.reference, stl.settlementId)
      );
      if (matchingLines.length > 0) {
        let sumBank = 0;
        const postingDateSet = new Set<string>();
        for (const bl of matchingLines) {
          usedBankRows.add(bl.rowNumber);
          bl.matchedSettlementKey = stl.settlementKey;
          sumBank += bl.amountSatang;
          if (bl.date?.trim()) postingDateSet.add(bl.date.trim());
        }
        const postingDates = Array.from(postingDateSet).sort();
        stl.matchedBankLines = matchingLines;
        stl.bankPostingDates = postingDates;
        stl.bankPostingDate = postingDates.join(', ') || undefined;
        stl.bankMatchedSatang = sumBank;
        const expectedBank = getExpectedBankSatang(stl);
        stl.bankDiffSatang = sumBank - expectedBank;
        if (Math.abs(stl.bankDiffSatang) <= toleranceSatang) {
          stl.bankMatchStatus = 'matched_exact_ref';
        } else if (expectedBank > 0 && stl.bankDiffSatang < -toleranceSatang) {
          stl.bankMatchStatus = 'partial_credit';
        } else {
          stl.bankMatchStatus = 'bank_mismatch';
        }
      }
    }

    // Rule 2, 3, 4, 6, 7, 8: Amount + ±3 days window WITHOUT guessing on ambiguity
    const remainingSettlements = settlements.filter(
      (s) => s.bankMatchStatus === 'missing_in_bank'
    );
    const remainingBankLines = bankLines.filter((b) => !usedBankRows.has(b.rowNumber));

    const stlCandidates = new Map<string, BankLineRecord[]>();
    const bankContenders = new Map<number, SettlementGroup[]>();

    for (const stl of remainingSettlements) {
      const candidates = remainingBankLines.filter((b) =>
        isBankLineAmountDateCandidate(stl, b, toleranceSatang)
      );
      stlCandidates.set(stl.settlementKey, candidates);
      for (const b of candidates) {
        const list = bankContenders.get(b.rowNumber);
        if (list) list.push(stl);
        else bankContenders.set(b.rowNumber, [stl]);
      }
    }

    for (const stl of remainingSettlements) {
      const candidates = stlCandidates.get(stl.settlementKey) ?? [];
      if (candidates.length === 0) {
        // Rule 6: remains missing_in_bank
        continue;
      }

      if (candidates.length === 1) {
        const candidate = candidates[0];
        const contenders = bankContenders.get(candidate.rowNumber) ?? [];
        // Rule 3: Match heuristically ONLY when 1-to-1 unique and unused
        if (contenders.length === 1 && !usedBankRows.has(candidate.rowNumber)) {
          usedBankRows.add(candidate.rowNumber);
          candidate.matchedSettlementKey = stl.settlementKey;
          const postingDates = candidate.date?.trim() ? [candidate.date.trim()] : [];
          stl.matchedBankLines = [candidate];
          stl.bankPostingDates = postingDates;
          stl.bankPostingDate = postingDates.join(', ') || undefined;
          stl.bankMatchedSatang = candidate.amountSatang;
          stl.bankDiffSatang = candidate.amountSatang - getExpectedBankSatang(stl);
          stl.bankMatchStatus = 'matched_amount_date';
          continue;
        }
      }

      // Rule 4: Multiple bank candidates OR multiple competing settlements -> ambiguous (never pick first row!)
      stl.bankMatchStatus = 'ambiguous_amount_date';
      stl.candidateBankLines = candidates;
      stl.matchedBankLines = [];
      stl.bankPostingDates = [];
      stl.bankPostingDate = undefined;
      stl.bankMatchedSatang = 0;
      stl.bankDiffSatang = -getExpectedBankSatang(stl);
    }

    if (bankCsv) {
      for (const stl of settlements) {
        const linesToCite =
          stl.matchedBankLines.length > 0
            ? stl.matchedBankLines
            : stl.candidateBankLines ?? [];
        stl.evidenceItems = buildBankLineEvidenceItems(
          linesToCite,
          bankCsv.fileName,
          bankCsv.sheetName,
          mapping,
          stl.bankMatchStatus
        );
      }
    }

    const unmatchedBankLines = bankLines.filter((b) => !usedBankRows.has(b.rowNumber));
    return { settlements, unmatchedBankLines, hasBankStatement };
  }

  return {
    settlements,
    unmatchedBankLines: bankLines,
    hasBankStatement,
  };
}

export function reconcileData(
  orderCsv: ParsedCsv,
  payoutCsv: ParsedCsv,
  mapping: ColumnMapping,
  toleranceSatang = 1,
  bankCsv: ParsedCsv | null = null
): ReconcileResult {
  const orderValidation = validateAndNormalizeRows(
    orderCsv,
    'order',
    mapping.orderKeyCol,
    mapping.orderAmountCol,
    mapping.orderDateCol,
    mapping.orderStatusCol,
    '',
    mapping.breakdownCols,
    payoutCsv.headers
  );

  const payoutValidation = validateAndNormalizeRows(
    payoutCsv,
    'payout',
    mapping.payoutKeyCol,
    mapping.payoutAmountCol,
    mapping.payoutDateCol,
    mapping.payoutNoteCol,
    mapping.payoutSettlementIdCol,
    mapping.breakdownCols,
    orderCsv.headers
  );

  const orderMap = aggregateValidOrders(
    orderValidation.validRows,
    mapping.orderAmountCol,
    mapping.orderMultiRowMode ?? 'auto'
  );
  const payoutMap = aggregateValidPayouts(payoutValidation.validRows);

  const allKeys = new Set<string>([...orderMap.keys(), ...payoutMap.keys()]);

  const validRecords: ReconciledRecord[] = [];
  const recordByKey = new Map<string, ReconciledRecord>();

  let totalOrderSatang = 0;
  let totalPayoutSatang = 0;
  let provenPayoutSatang = 0;
  let provenOrderSatang = 0;
  let estimatedOrderSatang = 0;
  let missingOrderPayoutSatang = 0;
  let mismatchShortfallSatang = 0;
  let missingExposureSatang = 0;

  let matchedCount = 0;
  let mismatchCount = 0;
  let missingPayoutCount = 0;
  let missingOrderCount = 0;
  let provenCount = 0;
  let estimatedCount = 0;
  let missingCount = 0;
  let partialRefundCount = 0;
  let crossPeriodCount = 0;
  let unknownExceptionCount = 0;
  let breakdownTotals = createEmptyBreakdown();

  for (const key of allKeys) {
    const orderSide = orderMap.get(key);
    const payoutSide = payoutMap.get(key);

    const expectedSatang = orderSide ? orderSide.satang : 0;
    const actualSatang = payoutSide ? payoutSide.satang : 0;
    const diffSatang = actualSatang - expectedSatang;

    let status: ReconcileStatus;
    let evidenceTier: EvidenceTier;
    let provenSatang = 0;
    let estimatedSatang = 0;
    let missingSatang = 0;

    if (orderSide && payoutSide) {
      if (Math.abs(diffSatang) <= toleranceSatang) {
        status = 'matched';
        evidenceTier = 'proven';
        provenSatang = actualSatang;
        matchedCount += 1;
        provenCount += 1;
      } else {
        status = 'mismatch';
        evidenceTier = 'proven';
        provenSatang = actualSatang;
        if (diffSatang < 0) {
          missingSatang = expectedSatang - actualSatang;
          mismatchShortfallSatang += missingSatang;
        }
        mismatchCount += 1;
        provenCount += 1;
      }
      provenPayoutSatang += actualSatang;
      provenOrderSatang += expectedSatang;
    } else if (orderSide && !payoutSide) {
      status = 'missing_payout';
      evidenceTier = 'estimated';
      estimatedSatang = expectedSatang;
      missingSatang = expectedSatang;
      estimatedOrderSatang += expectedSatang;
      missingPayoutCount += 1;
      estimatedCount += 1;
    } else {
      status = 'missing_order';
      evidenceTier = 'missing';
      missingSatang = actualSatang;
      missingOrderPayoutSatang += actualSatang;
      missingOrderCount += 1;
      missingCount += 1;
    }

    totalOrderSatang += expectedSatang;
    totalPayoutSatang += actualSatang;
    missingExposureSatang += missingSatang;

    const observedDeductions: ObservedDeduction[] = [
      ...(orderSide?.observedDeductions ?? []),
      ...(payoutSide?.observedDeductions ?? []),
    ].map((d) => ({ ...d, evidenceTier }));
    const combinedBreakdown = summarizeObservedDeductions(observedDeductions);
    breakdownTotals = mergeBreakdowns(breakdownTotals, combinedBreakdown);

    const hasPartialRefund = Boolean(
      payoutSide?.hasPartialRefund ||
        combinedBreakdown.refundSatang !== 0 ||
        combinedBreakdown.returnSatang !== 0
    );
    if (hasPartialRefund) partialRefundCount += 1;

    const crossPeriod = detectCrossPeriod(
      orderSide?.dates ?? [],
      payoutSide?.dates ?? [],
      payoutSide?.legs ?? [],
      payoutSide?.notes ?? [],
      status
    );
    if (crossPeriod.isCrossPeriod) crossPeriodCount += 1;

    const exception = buildEvidenceBasedException({
      status,
      expectedSatang,
      actualSatang,
      diffSatang,
      breakdown: combinedBreakdown,
      observedDeductions,
      hasPartialRefund,
      isCrossPeriod: crossPeriod.isCrossPeriod,
      crossPeriodReason: crossPeriod.reason,
      orderDate: orderSide?.dates.join(', '),
      payoutDates: payoutSide?.dates ?? [],
      payoutLegs: payoutSide?.legs ?? [],
      payoutNote: payoutSide?.notes.join(', '),
    });
    if (exception.code === 'unknown') unknownExceptionCount += 1;

    const anomalyMessages: string[] = [];
    if (orderSide?.multiSkuDeduped) {
      anomalyMessages.push(
        `รวม ${orderSide.rowNumbers.length} SKU เป็นยอดออเดอร์เดียว (${mapping.orderAmountCol})`
      );
    }
    if (hasPartialRefund) {
      anomalyMessages.push('พบรายการหักคืนเงิน/คืนสินค้าบางส่วน (Partial Refund)');
    }
    if (crossPeriod.isCrossPeriod && crossPeriod.reason) {
      anomalyMessages.push(crossPeriod.reason);
    }

    const orderEvidence = orderSide
      ? buildNormalizedRowEvidenceItems(
          orderSide.normalizedRows,
          orderCsv.fileName,
          orderCsv.sheetName,
          mapping,
          { multiSkuDeduped: orderSide.multiSkuDeduped }
        )
      : [];
    const payoutEvidence = payoutSide
      ? buildNormalizedRowEvidenceItems(
          payoutSide.normalizedRows,
          payoutCsv.fileName,
          payoutCsv.sheetName,
          mapping
        )
      : [];

    const rec: ReconciledRecord = {
      key,
      displayKey: orderSide?.displayKey ?? payoutSide?.displayKey ?? key,
      status,
      evidenceTier,
      expectedSatang,
      actualSatang,
      diffSatang,
      provenSatang,
      estimatedSatang,
      missingSatang,
      invalidSatang: 0,
      orderRowNumbers: orderSide?.rowNumbers ?? [],
      payoutRowNumbers: payoutSide?.rowNumbers ?? [],
      orderRawRows: orderSide?.rawRows ?? [],
      payoutRawRows: payoutSide?.rawRows ?? [],
      orderDate: orderSide?.dates.join(', ') || undefined,
      orderSourceStatus: orderSide?.statuses.join(', ') || undefined,
      payoutDate: payoutSide?.dates.join(', ') || undefined,
      payoutNote: payoutSide?.notes.join(', ') || undefined,
      settlementIds: payoutSide?.settlementIds ?? [],
      payoutDates: payoutSide?.dates ?? [],
      payoutLegs: payoutSide?.legs ?? [],
      breakdown: combinedBreakdown,
      observedDeductions,
      evidenceItems: [...orderEvidence, ...payoutEvidence],
      multiSkuDeduped: orderSide?.multiSkuDeduped,
      hasPartialRefund,
      isCrossPeriod: crossPeriod.isCrossPeriod,
      crossPeriodReason: crossPeriod.reason,
      exception,
      hasAnomaly: anomalyMessages.length > 0,
      anomalyMessages,
    };

    validRecords.push(rec);
    recordByKey.set(key, rec);
  }

  const invalidRecords: ReconciledRecord[] = [
    ...orderValidation.invalidRows.map((r, i) =>
      buildInvalidRecord(r, i, orderCsv, mapping)
    ),
    ...payoutValidation.invalidRows.map((r, i) =>
      buildInvalidRecord(
        r,
        i + orderValidation.invalidRows.length,
        payoutCsv,
        mapping
      )
    ),
  ];

  const invalidOrderSatang = orderValidation.invalidRows.reduce(
    (sum, r) => sum + (r.amountSatang ?? 0),
    0
  );
  const invalidPayoutSatang = payoutValidation.invalidRows.reduce(
    (sum, r) => sum + (r.amountSatang ?? 0),
    0
  );
  const invalidTotalSatang = invalidOrderSatang + invalidPayoutSatang;

  const statusPriority: Record<ReconcileStatus, number> = {
    mismatch: 0,
    missing_payout: 1,
    missing_order: 2,
    invalid_row: 3,
    matched: 4,
  };

  const sortFn = (a: ReconciledRecord, b: ReconciledRecord) => {
    const pDiff = statusPriority[a.status] - statusPriority[b.status];
    if (pDiff !== 0) return pDiff;
    const absDiff = Math.abs(b.diffSatang) - Math.abs(a.diffSatang);
    if (absDiff !== 0) return absDiff;
    return a.displayKey.localeCompare(b.displayKey);
  };

  validRecords.sort(sortFn);
  const records = [...validRecords, ...invalidRecords].sort(sortFn);

  const { settlements, unmatchedBankLines, hasBankStatement } =
    buildSettlementsAndMatchBank(
      payoutValidation.validRows,
      recordByKey,
      bankCsv,
      mapping,
      toleranceSatang
    );

  // Attach matched/candidate Bank EvidenceItems to every ReconciledRecord belonging to those settlements
  if (hasBankStatement && settlements.length > 0) {
    const settlementById = new Map(
      settlements.map((s) => [s.settlementId.toUpperCase(), s])
    );
    for (const rec of validRecords) {
      if (rec.settlementIds.length === 0) continue;
      for (const sId of rec.settlementIds) {
        const stl = settlementById.get(sId.toUpperCase());
        if (stl && stl.evidenceItems.length > 0) {
          rec.evidenceItems.push(...stl.evidenceItems);
        }
      }
    }
  }

  const bankMatchedCount = settlements.filter(
    (s) =>
      s.bankMatchStatus === 'matched_exact_ref' ||
      s.bankMatchStatus === 'matched_amount_date'
  ).length;
  const bankPartialCreditCount = settlements.filter(
    (s) => s.bankMatchStatus === 'partial_credit'
  ).length;
  const bankAmbiguousCount = settlements.filter(
    (s) => s.bankMatchStatus === 'ambiguous_amount_date'
  ).length;
  const bankMismatchCount = settlements.filter(
    (s) => s.bankMatchStatus === 'bank_mismatch'
  ).length;
  const bankMissingCount = settlements.filter(
    (s) => s.bankMatchStatus === 'missing_in_bank'
  ).length;
  const totalBankMatchedSatang = settlements.reduce(
    (sum, s) => sum + s.bankMatchedSatang,
    0
  );
  const unmatchedBankSatang = unmatchedBankLines.reduce(
    (sum, b) => sum + b.amountSatang,
    0
  );

  const totalDiffSatang = totalPayoutSatang - totalOrderSatang;
  const issueCount = mismatchCount + missingPayoutCount + missingOrderCount;

  const bankWarnings =
    bankCsv && !bankCsv.fatalError
      ? parseBankStatementRows(bankCsv, mapping).warnings
      : [];

  return {
    records,
    validRecords,
    invalidRecords,
    settlements,
    unmatchedBankLines,
    summary: {
      totalRecords: validRecords.length,
      totalExportRecords: records.length,
      totalOrderSatang,
      totalPayoutSatang,
      totalDiffSatang,
      provenPayoutSatang,
      provenOrderSatang,
      estimatedOrderSatang,
      missingOrderPayoutSatang,
      mismatchShortfallSatang,
      missingExposureSatang,
      invalidOrderSatang,
      invalidPayoutSatang,
      invalidTotalSatang,
      issueCount,
      matchedCount,
      mismatchCount,
      missingPayoutCount,
      missingOrderCount,
      invalidRowCount: invalidRecords.length,
      duplicatePayoutCount: payoutValidation.duplicatePayoutCount,
      provenCount,
      estimatedCount,
      missingCount,
      partialRefundCount,
      crossPeriodCount,
      unknownExceptionCount,
      breakdownTotals,
      hasBankStatement,
      totalSettlements: settlements.length,
      bankMatchedCount,
      bankPartialCreditCount,
      bankAmbiguousCount,
      bankMismatchCount,
      bankMissingCount,
      totalBankMatchedSatang,
      unmatchedBankLineCount: unmatchedBankLines.length,
      unmatchedBankSatang,
    },
    warnings: [
      ...orderValidation.warnings,
      ...payoutValidation.warnings,
      ...bankWarnings,
    ],
  };
}

interface FieldAliasSpec {
  field: string;
  side: 'order' | 'payout' | 'bank';
  label: string;
  required: boolean;
  kind: 'key' | 'amount' | 'date' | 'text';
  strongAliases: string[];
  broadKeywords: string[];
}

const ASSESSMENT_FIELD_SPECS: FieldAliasSpec[] = [
  {
    field: 'orderKeyCol',
    side: 'order',
    label: 'Order: รหัสอ้างอิง',
    required: true,
    kind: 'key',
    strongAliases: [
      'order id',
      'order_id',
      'order sn',
      'ordersn',
      'order_sn',
      'order number',
      'order no',
      'order no.',
      'reference id',
      'หมายเลขคำสั่งซื้อ',
      'รหัสคำสั่งซื้อ',
      'เลขออเดอร์',
      'เลขที่คำสั่งซื้อ',
    ],
    broadKeywords: ['order item id', 'ref id', 'reference', 'order', 'ref', 'id', 'รหัสอ้างอิง', 'รหัส'],
  },
  {
    field: 'orderAmountCol',
    side: 'order',
    label: 'Order: ยอดคาดหวัง',
    required: true,
    kind: 'amount',
    strongAliases: [
      'total amount',
      'order total amount',
      'order total',
      'order amount',
      'grand total',
      'net sales',
      'buyer paid',
      'paid price',
      'expected payout',
      'expected payout amount',
      'order subtotal',
      'ยอดรวมคำสั่งซื้อ',
      'ยอดชำระทั้งหมด',
      'ยอดขายรวม',
      'ยอดออเดอร์',
    ],
    broadKeywords: ['subtotal', 'settlement amount', 'amount', 'total', 'price', 'จำนวนเงินทั้งหมด', 'ยอดชำระ', 'ราคาสุทธิ', 'จำนวนเงิน', 'ยอด'],
  },
  {
    field: 'payoutKeyCol',
    side: 'payout',
    label: 'Payout: รหัสอ้างอิง',
    required: true,
    kind: 'key',
    strongAliases: [
      'order id',
      'order_id',
      'order/adjustment id',
      'order sn',
      'ordersn',
      'order_sn',
      'order number',
      'order no',
      'order no.',
      'reference id',
      'หมายเลขคำสั่งซื้อ',
      'รหัสคำสั่งซื้อ',
      'เลขออเดอร์',
      'เลขที่คำสั่งซื้อ',
    ],
    broadKeywords: ['order item id', 'ref id', 'reference', 'order', 'ref', 'id', 'รหัสอ้างอิง', 'รหัส'],
  },
  {
    field: 'payoutAmountCol',
    side: 'payout',
    label: 'Payout: ยอดโอนจริง',
    required: true,
    kind: 'amount',
    strongAliases: [
      'total released amount',
      'released amount',
      'net payout',
      'payout amount',
      'total settlement amount',
      'settlement amount',
      'income amount',
      'ยอดเงินที่โอน',
      'ยอดโอนสุทธิ',
      'จำนวนเงินที่ได้รับ',
      'ยอดโอนจริง',
      'เงินโอนเข้าบัญชี',
      'รายได้สุทธิ',
      'ยอดเงินโอน',
    ],
    broadKeywords: ['net amount', 'amount', 'payout', 'settlement', 'total', 'จำนวนเงิน', 'ยอดเงิน'],
  },
  {
    field: 'payoutSettlementIdCol',
    side: 'payout',
    label: 'Payout: Settlement ID',
    required: false,
    kind: 'text',
    strongAliases: SETTLEMENT_ID_PATTERNS,
    broadKeywords: ['settlement', 'statement', 'batch', 'ชุดโอน'],
  },
  {
    field: 'payoutDateCol',
    side: 'payout',
    label: 'Payout: วันที่โอน',
    required: false,
    kind: 'date',
    strongAliases: [
      'payout date',
      'payout completed date',
      'payout completed',
      'release date',
      'settlement time',
      'settlement date',
      'transaction date',
      'วันที่โอน',
      'วันที่ทำรายการ',
    ],
    broadKeywords: ['date', 'time', 'วันที่'],
  },
  {
    field: 'orderDateCol',
    side: 'order',
    label: 'Order: วันที่สั่งซื้อ',
    required: false,
    kind: 'date',
    strongAliases: [
      'order creation date',
      'created time',
      'order date',
      'paid time',
      'วันที่สร้างคำสั่งซื้อ',
      'วันที่สั่งซื้อ',
    ],
    broadKeywords: ['date', 'time', 'วันที่'],
  },
  {
    field: 'bankAmountCol',
    side: 'bank',
    label: 'Bank: ยอดเงินเข้า',
    required: false,
    kind: 'amount',
    strongAliases: [
      'credit amount',
      'credit',
      'deposit',
      'bank payout',
      'ยอดเงินเข้า',
      'เงินฝาก',
    ],
    broadKeywords: ['amount', 'จำนวนเงิน', 'ยอดเงิน'],
  },
  {
    field: 'bankDateCol',
    side: 'bank',
    label: 'Bank: วันที่เงินเข้า',
    required: false,
    kind: 'date',
    strongAliases: ['transaction date', 'posting date', 'วันที่ทำรายการ'],
    broadKeywords: ['date', 'วันที่'],
  },
  {
    field: 'bankRefCol',
    side: 'bank',
    label: 'Bank: อ้างอิง/รายละเอียด',
    required: false,
    kind: 'text',
    strongAliases: ['reference / description', 'reference', 'settlement id', 'particulars'],
    broadKeywords: ['ref', 'description', 'details', 'รายการ', 'รายละเอียด', 'อ้างอิง'],
  },
];

function extractColumnSampleValues(
  rows: CsvRow[],
  col: string,
  kind: FieldAliasSpec['kind']
): string[] {
  if (!col || rows.length === 0) return [];
  const distinctValid: string[] = [];
  const seen = new Set<string>();
  let firstInvalid: string | null = null;
  let blankSeen = false;

  for (const row of rows) {
    const raw = (row.data[col] ?? '').trim();
    if (!raw) {
      blankSeen = true;
      continue;
    }

    let isInvalidSample = false;
    if (kind === 'amount') {
      isInvalidSample = parseMoneyToSatang(raw).satang === null;
    } else if (kind === 'key') {
      isInvalidSample = isScientificNotationRef(raw);
    } else if (kind === 'date') {
      isInvalidSample = parseDateString(raw) === null;
    }

    if (isInvalidSample && firstInvalid === null) {
      firstInvalid = raw;
      continue;
    }

    if (!seen.has(raw) && distinctValid.length < 4) {
      seen.add(raw);
      distinctValid.push(raw);
    }
    if (distinctValid.length >= 4 && firstInvalid !== null) break;
  }

  const samples = [...distinctValid];
  if (firstInvalid !== null && samples.length < 5) {
    samples.push(firstInvalid);
  }
  if (samples.length === 0 && blankSeen) {
    samples.push('(ว่างทุกแถว)');
  }
  return samples.slice(0, 5);
}

function classifyHeaderMatch(
  header: string,
  allHeaders: string[],
  spec: FieldAliasSpec
): {
  tier: 'exact_strong' | 'partial_strong' | 'broad' | 'none';
  competingHeaders: string[];
} {
  const lower = header.toLowerCase().trim();
  const isExactStrong = spec.strongAliases.some((a) => lower === a);
  const isPartialStrong =
    !isExactStrong && spec.strongAliases.some((a) => lower.includes(a));
  const isBroad =
    !isExactStrong &&
    !isPartialStrong &&
    spec.broadKeywords.some((k) => lower === k || lower.includes(k));

  const competingHeaders = allHeaders.filter((h) => {
    if (h === header) return false;
    const hLower = h.toLowerCase().trim();
    return spec.strongAliases.some((a) => hLower === a || hLower.includes(a));
  });

  if (isExactStrong) {
    return { tier: 'exact_strong', competingHeaders };
  }
  if (isPartialStrong) {
    return { tier: 'partial_strong', competingHeaders };
  }
  if (isBroad) {
    return { tier: 'broad', competingHeaders };
  }
  return { tier: 'none', competingHeaders };
}

function assessSingleField(
  spec: FieldAliasSpec,
  selectedColumn: string,
  csv: ParsedCsv | null
): MappingAssessment {
  const headers = csv?.headers ?? [];
  const rows = csv?.rows ?? [];

  if (!csv || csv.fatalError || rows.length === 0) {
    return {
      field: spec.field,
      side: spec.side,
      label: spec.label,
      required: spec.required,
      selectedColumn,
      confidence: spec.required ? 'blocked' : 'low',
      reasons: ['ยังไม่มีแถวข้อมูลที่ใช้ตรวจสอบได้'],
      sampleValues: [],
      parseRate: 0,
    };
  }

  if (!selectedColumn) {
    return {
      field: spec.field,
      side: spec.side,
      label: spec.label,
      required: spec.required,
      selectedColumn: '',
      confidence: spec.required || spec.field === 'bankAmountCol' ? 'blocked' : 'low',
      reasons: [
        spec.required
          ? `ยังไม่ได้เลือกคอลัมน์สำหรับ "${spec.label}"`
          : `ไม่ได้เลือกคอลัมน์ "${spec.label}"`,
      ],
      sampleValues: [],
      parseRate: 0,
    };
  }

  if (!headers.includes(selectedColumn)) {
    return {
      field: spec.field,
      side: spec.side,
      label: spec.label,
      required: spec.required,
      selectedColumn,
      confidence: spec.required || spec.field === 'bankAmountCol' ? 'blocked' : 'low',
      reasons: [`ไม่พบคอลัมน์ "${selectedColumn}" ในหัวตารางของไฟล์ปัจจุบัน`],
      sampleValues: [],
      parseRate: 0,
    };
  }

  const totalRows = rows.length;
  let parsedOk = 0;
  let nonEmptyCount = 0;
  const distinctValues = new Set<string>();

  for (const row of rows) {
    const raw = (row.data[selectedColumn] ?? '').trim();
    if (raw) {
      nonEmptyCount += 1;
      if (spec.kind === 'key') {
        distinctValues.add(normalizeReferenceKey(raw));
      } else if (spec.kind === 'text') {
        distinctValues.add(raw.toUpperCase());
      }
    }

    if (spec.kind === 'amount') {
      if (parseMoneyToSatang(raw).satang !== null) parsedOk += 1;
    } else if (spec.kind === 'key') {
      if (raw && !isScientificNotationRef(raw)) parsedOk += 1;
    } else if (spec.kind === 'date') {
      if (parseDateString(raw) !== null) parsedOk += 1;
    } else {
      if (raw) parsedOk += 1;
    }
  }

  const parseRate = totalRows > 0 ? Math.round((parsedOk / totalRows) * 10000) / 10000 : 0;
  const duplicateRate =
    (spec.kind === 'key' || spec.kind === 'text') && nonEmptyCount > 0
      ? Math.round(((nonEmptyCount - distinctValues.size) / nonEmptyCount) * 10000) /
        10000
      : undefined;

  const sampleValues = extractColumnSampleValues(rows, selectedColumn, spec.kind);
  const { tier, competingHeaders } = classifyHeaderMatch(selectedColumn, headers, spec);
  const reasons: string[] = [];

  if (tier === 'exact_strong') {
    reasons.push(`ชื่อคอลัมน์ "${selectedColumn}" ตรงกับมาตรฐาน (Alias)`);
  } else if (tier === 'partial_strong') {
    reasons.push(`ชื่อคอลัมน์ "${selectedColumn}" ใกล้เคียงมาตรฐาน`);
  } else if (tier === 'broad') {
    reasons.push(`อิงจากคำค้นกว้าง ("${selectedColumn}") ควรตรวจดูตัวอย่างค่าก่อนยืนยัน`);
  } else {
    reasons.push(`ชื่อคอลัมน์ "${selectedColumn}" ไม่ตรง alias มาตรฐาน (เลือกโดยผู้ใช้หรือ fallback)`);
  }

  if (competingHeaders.length > 0) {
    reasons.push(
      `พบคอลัมน์อื่นที่ใกล้เคียงกันในไฟล์: ${competingHeaders.slice(0, 3).map((h) => `"${h}"`).join(', ')}`
    );
  }

  const parsePct = Math.round(parseRate * 100);
  if (spec.kind === 'amount') {
    reasons.push(`แปลงเป็นยอดเงินสำเร็จ ${parsePct}% (${parsedOk.toLocaleString('th-TH')}/${totalRows.toLocaleString('th-TH')} แถว)`);
  } else if (spec.kind === 'key') {
    reasons.push(`อ่านรหัสอ้างอิงสมบูรณ์ ${parsePct}% (${parsedOk.toLocaleString('th-TH')}/${totalRows.toLocaleString('th-TH')} แถว)`);
  } else if (spec.kind === 'date') {
    reasons.push(`อ่านรูปแบบวันที่สำเร็จ ${parsePct}% (${parsedOk.toLocaleString('th-TH')}/${totalRows.toLocaleString('th-TH')} แถว)`);
  } else {
    reasons.push(`มีข้อมูลไม่ว่าง ${parsePct}% (${parsedOk.toLocaleString('th-TH')}/${totalRows.toLocaleString('th-TH')} แถว)`);
  }

  if (duplicateRate !== undefined && duplicateRate > 0) {
    const dupPct = Math.round(duplicateRate * 100);
    reasons.push(`พบค่าซ้ำ ${dupPct}% (ปกติสำหรับออเดอร์หลาย SKU หรือหลายรายการใน 1 Settlement)`);
  }

  let confidence: MappingConfidence;
  const isCriticalAmountOrKey = spec.required || spec.field === 'bankAmountCol';
  if (isCriticalAmountOrKey && parseRate < 0.3) {
    confidence = 'blocked';
    reasons.unshift(
      `อัตราอ่านค่าได้เพียง ${parsePct}% (ต่ำกว่าเกณฑ์ขั้นต่ำ 30%) คอลัมน์ที่เลือกอาจผิดประเภท`
    );
  } else if (tier === 'broad' || tier === 'none') {
    confidence = 'low';
  } else if (
    tier === 'partial_strong' ||
    (tier === 'exact_strong' && competingHeaders.length > 0) ||
    parseRate < 0.9
  ) {
    confidence = 'medium';
  } else {
    confidence = 'high';
  }

  return {
    field: spec.field,
    side: spec.side,
    label: spec.label,
    required: spec.required,
    selectedColumn,
    confidence,
    reasons,
    sampleValues,
    parseRate,
    duplicateRate,
  };
}

export function assessColumnMapping(
  orderCsv: ParsedCsv | null,
  payoutCsv: ParsedCsv | null,
  bankCsv: ParsedCsv | null,
  mapping: ColumnMapping
): MappingAssessment[] {
  const hasBank = Boolean(bankCsv && !bankCsv.fatalError && bankCsv.rows.length > 0);
  const assessments: MappingAssessment[] = [];

  for (const spec of ASSESSMENT_FIELD_SPECS) {
    if (spec.side === 'bank' && !hasBank) continue;

    const csv =
      spec.side === 'order' ? orderCsv : spec.side === 'payout' ? payoutCsv : bankCsv;
    const selected = String(
      mapping[spec.field as keyof ColumnMapping] ?? ''
    );

    // Include required fields always; include optional fields when mapped or for bankAmountCol when bank file exists
    if (!spec.required && !selected && spec.field !== 'bankAmountCol') {
      continue;
    }

    assessments.push(assessSingleField(spec, selected, csv));
  }

  return assessments;
}

function computeDryRunSideMetrics(
  csv: ParsedCsv | null,
  side: 'order' | 'payout',
  keyCol: string,
  amountCol: string,
  dateCol: string,
  extraCol: string,
  settlementIdCol: string,
  breakdownCols: BreakdownColumnMap,
  otherHeaders: string[]
): {
  metrics: DryRunSideMetrics;
  validKeyCounts: Map<string, number>;
  firstRawByKey: Map<string, { rawKey: string; rawAmount: string }>;
} {
  if (!csv || csv.fatalError || csv.rows.length === 0) {
    return {
      metrics: {
        totalRows: 0,
        keyReadableRate: 0,
        amountParseRate: 0,
        duplicateKeyRowCount: 0,
        duplicateKeyCount: 0,
        negativeAmountCount: 0,
        zeroAmountCount: 0,
        quarantinedRowCount: 0,
      },
      validKeyCounts: new Map(),
      firstRawByKey: new Map(),
    };
  }

  const totalRows = csv.rows.length;
  const hasKeyCol = Boolean(keyCol && csv.headers.includes(keyCol));
  const hasAmountCol = Boolean(amountCol && csv.headers.includes(amountCol));

  let readableKeyCount = 0;
  let parsedAmountCount = 0;
  let negativeAmountCount = 0;
  let zeroAmountCount = 0;
  const allKeyCounts = new Map<string, number>();

  for (const row of csv.rows) {
    if (hasKeyCol) {
      const rawKey = (row.data[keyCol] ?? '').trim();
      if (rawKey && !isScientificNotationRef(rawKey)) {
        readableKeyCount += 1;
        const normKey = normalizeReferenceKey(rawKey);
        allKeyCounts.set(normKey, (allKeyCounts.get(normKey) ?? 0) + 1);
      }
    }
    if (hasAmountCol) {
      const rawAmt = (row.data[amountCol] ?? '').trim();
      const parsed = parseMoneyToSatang(rawAmt);
      if (parsed.satang !== null) {
        parsedAmountCount += 1;
        if (parsed.satang < 0) negativeAmountCount += 1;
        else if (parsed.satang === 0) zeroAmountCount += 1;
      }
    }
  }

  let duplicateKeyCount = 0;
  let duplicateKeyRowCount = 0;
  for (const count of allKeyCounts.values()) {
    if (count > 1) {
      duplicateKeyCount += 1;
      duplicateKeyRowCount += count;
    }
  }

  let quarantinedRowCount = totalRows;
  const validKeyCounts = new Map<string, number>();
  const firstRawByKey = new Map<string, { rawKey: string; rawAmount: string }>();

  if (hasKeyCol && hasAmountCol) {
    const validation = validateAndNormalizeRows(
      csv,
      side,
      keyCol,
      amountCol,
      dateCol,
      extraCol,
      settlementIdCol,
      breakdownCols,
      otherHeaders
    );
    quarantinedRowCount = validation.invalidRows.length;
    for (const r of validation.validRows) {
      validKeyCounts.set(r.sourceRef, (validKeyCounts.get(r.sourceRef) ?? 0) + 1);
      if (!firstRawByKey.has(r.sourceRef)) {
        firstRawByKey.set(r.sourceRef, {
          rawKey: r.rawSourceRef,
          rawAmount: r.rawAmount,
        });
      }
    }
  }

  return {
    metrics: {
      totalRows,
      keyReadableRate: Math.round((readableKeyCount / totalRows) * 10000) / 10000,
      amountParseRate: Math.round((parsedAmountCount / totalRows) * 10000) / 10000,
      duplicateKeyRowCount,
      duplicateKeyCount,
      negativeAmountCount,
      zeroAmountCount,
      quarantinedRowCount,
    },
    validKeyCounts,
    firstRawByKey,
  };
}

export function runDryRunValidation(
  orderCsv: ParsedCsv | null,
  payoutCsv: ParsedCsv | null,
  mapping: ColumnMapping,
  bankCsv: ParsedCsv | null = null
): DryRunValidationReport {
  const assessments = assessColumnMapping(orderCsv, payoutCsv, bankCsv, mapping);
  const blockingReasons: string[] = [];

  if (!orderCsv || orderCsv.fatalError || orderCsv.rows.length === 0) {
    blockingReasons.push('ไฟล์ฝั่ง Order ไม่มีข้อมูลที่พร้อมตรวจสอบ');
  }
  if (!payoutCsv || payoutCsv.fatalError || payoutCsv.rows.length === 0) {
    blockingReasons.push('ไฟล์ฝั่ง Payout ไม่มีข้อมูลที่พร้อมตรวจสอบ');
  }

  for (const item of assessments) {
    if (item.required && item.confidence === 'blocked') {
      blockingReasons.push(
        `${item.label ?? item.field}: ${item.reasons[0] ?? 'การจับคู่ไม่พร้อมใช้งาน'}`
      );
    }
  }

  const orderPass = computeDryRunSideMetrics(
    orderCsv,
    'order',
    mapping.orderKeyCol,
    mapping.orderAmountCol,
    mapping.orderDateCol,
    mapping.orderStatusCol,
    '',
    mapping.breakdownCols,
    payoutCsv?.headers ?? []
  );

  const payoutPass = computeDryRunSideMetrics(
    payoutCsv,
    'payout',
    mapping.payoutKeyCol,
    mapping.payoutAmountCol,
    mapping.payoutDateCol,
    mapping.payoutNoteCol,
    mapping.payoutSettlementIdCol,
    mapping.breakdownCols,
    orderCsv?.headers ?? []
  );

  if (
    orderPass.metrics.totalRows > 0 &&
    orderPass.validKeyCounts.size === 0 &&
    mapping.orderKeyCol &&
    mapping.orderAmountCol
  ) {
    blockingReasons.push(
      'ฝั่ง Order ไม่พบแถวที่ผ่านเกณฑ์ความถูกต้องเลย (ทุกแถวถูก Quarantine) กรุณาตรวจคอลัมน์รหัสและยอดเงิน'
    );
  }
  if (
    payoutPass.metrics.totalRows > 0 &&
    payoutPass.validKeyCounts.size === 0 &&
    mapping.payoutKeyCol &&
    mapping.payoutAmountCol
  ) {
    blockingReasons.push(
      'ฝั่ง Payout ไม่พบแถวที่ผ่านเกณฑ์ความถูกต้องเลย (ทุกแถวถูก Quarantine) กรุณาตรวจคอลัมน์รหัสและยอดเงิน'
    );
  }

  let estimatedOrdersWithoutPayoutCount = 0;
  let estimatedMatchedKeyCount = 0;
  let estimatedOrphanPayoutKeyCount = 0;

  for (const key of orderPass.validKeyCounts.keys()) {
    if (payoutPass.validKeyCounts.has(key)) {
      estimatedMatchedKeyCount += 1;
    } else {
      estimatedOrdersWithoutPayoutCount += 1;
    }
  }
  for (const key of payoutPass.validKeyCounts.keys()) {
    if (!orderPass.validKeyCounts.has(key)) {
      estimatedOrphanPayoutKeyCount += 1;
    }
  }

  const sampleRowPairs: DryRunSamplePair[] = [];
  if (orderCsv && orderCsv.rows.length > 0 && mapping.orderKeyCol && mapping.orderAmountCol) {
    for (const row of orderCsv.rows.slice(0, 5)) {
      const rawKey = (row.data[mapping.orderKeyCol] ?? '').trim();
      const rawAmt = (row.data[mapping.orderAmountCol] ?? '').trim();
      const normKey = rawKey ? normalizeReferenceKey(rawKey) : '';
      const matchedPayout = normKey ? payoutPass.firstRawByKey.get(normKey) : undefined;
      sampleRowPairs.push({
        rowNumber: row.rowNumber,
        orderKey: rawKey || '(ว่าง)',
        orderAmount: rawAmt || '(ว่าง)',
        payoutMatchedKey: matchedPayout ? matchedPayout.rawKey : 'ไม่พบคู่ใน Payout',
        payoutAmount: matchedPayout ? matchedPayout.rawAmount : '-',
      });
    }
  }

  let bankSummary: DryRunValidationReport['bank'];
  if (bankCsv && !bankCsv.fatalError && bankCsv.rows.length > 0) {
    const bTotal = bankCsv.rows.length;
    const hasBankAmt = Boolean(
      mapping.bankAmountCol && bankCsv.headers.includes(mapping.bankAmountCol)
    );
    const hasBankDate = Boolean(
      mapping.bankDateCol && bankCsv.headers.includes(mapping.bankDateCol)
    );
    const hasBankRef = Boolean(
      mapping.bankRefCol && bankCsv.headers.includes(mapping.bankRefCol)
    );
    let bAmtOk = 0;
    let bDateOk = 0;
    let bRefOk = 0;
    let bNeg = 0;
    let bZero = 0;
    for (const row of bankCsv.rows) {
      if (hasBankAmt) {
        const p = parseMoneyToSatang((row.data[mapping.bankAmountCol] ?? '').trim());
        if (p.satang !== null) {
          bAmtOk += 1;
          if (p.satang < 0) bNeg += 1;
          else if (p.satang === 0) bZero += 1;
        }
      }
      if (hasBankDate && parseDateString((row.data[mapping.bankDateCol] ?? '').trim())) {
        bDateOk += 1;
      }
      if (hasBankRef && (row.data[mapping.bankRefCol] ?? '').trim()) {
        bRefOk += 1;
      }
    }
    bankSummary = {
      totalRows: bTotal,
      amountParseRate: Math.round((bAmtOk / bTotal) * 10000) / 10000,
      dateParseRate: Math.round((bDateOk / bTotal) * 10000) / 10000,
      refReadableRate: Math.round((bRefOk / bTotal) * 10000) / 10000,
      negativeAmountCount: bNeg,
      zeroAmountCount: bZero,
    };
  }

  return {
    canReconcile: blockingReasons.length === 0,
    blockingReasons,
    assessments,
    order: orderPass.metrics,
    payout: payoutPass.metrics,
    bank: bankSummary,
    estimatedOrdersWithoutPayoutCount,
    estimatedMatchedKeyCount,
    estimatedOrphanPayoutKeyCount,
    sampleRowPairs,
  };
}

