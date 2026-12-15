export type ReconcileStatus =
  | 'matched'
  | 'mismatch'
  | 'missing_payout'
  | 'missing_order'
  | 'invalid_row';

export type EvidenceTier = 'proven' | 'estimated' | 'missing' | 'invalid';

export type StatusFilter =
  | 'all'
  | 'issues'
  | 'partial_refund'
  | 'cross_period'
  | 'shipping_gap'
  | 'unknown_reason'
  | ReconcileStatus
  | EvidenceTier;

export type SortField = 'diff_abs' | 'key' | 'status' | 'expected' | 'actual';

export type OrderMultiRowMode = 'auto' | 'sum' | 'dedupe_order_total';

export type InvalidReason =
  | 'missing_source_ref'
  | 'invalid_amount'
  | 'scientific_notation'
  | 'duplicate_payout'
  | 'column_mismatch'
  | 'header_mismatch';

export type BreakdownFieldKey =
  | 'sellerDiscountSatang'
  | 'platformDiscountSatang'
  | 'voucherSubsidySatang'
  | 'shippingChargedSatang'
  | 'shippingSubsidySatang'
  | 'campaignFeeSatang'
  | 'platformFeeSatang'
  | 'adsSatang'
  | 'refundSatang'
  | 'returnSatang'
  | 'adjustmentSatang'
  | 'taxSatang'
  | 'bankPayoutSatang';

export type DeductionType =
  | 'seller_discount'
  | 'platform_discount'
  | 'voucher_subsidy'
  | 'shipping_charged'
  | 'shipping_subsidy'
  | 'campaign_fee'
  | 'commission_fee'
  | 'payment_fee'
  | 'transaction_fee'
  | 'platform_fee'
  | 'ads'
  | 'refund'
  | 'return'
  | 'adjustment'
  | 'tax'
  | 'bank_payout';

export type SignRule = 'raw' | 'normalized';

export interface ObservedDeduction {
  type: DeductionType;
  breakdownField: BreakdownFieldKey;
  rawLabel: string;
  sourceFile?: string;
  sheetName?: string;
  rowNumber: number;
  columnName: string;
  rawValue: string;
  rawSatang: number;
  normalizedSatang: number;
  signRule: SignRule;
  evidenceTier: EvidenceTier;
}

export interface FinancialBreakdown {
  sellerDiscountSatang: number;
  platformDiscountSatang: number;
  voucherSubsidySatang: number;
  shippingChargedSatang: number;
  shippingSubsidySatang: number;
  campaignFeeSatang: number;
  platformFeeSatang: number;
  adsSatang: number;
  refundSatang: number;
  returnSatang: number;
  adjustmentSatang: number;
  taxSatang: number;
  bankPayoutSatang: number;
  /** Keys of fields actually observed in uploaded CSV/XLSX columns or transaction-type rows */
  observedFields: BreakdownFieldKey[];
}

export type BreakdownColumnMap = Record<BreakdownFieldKey, string>;

export type ExceptionReasonCode =
  | 'matched_ok'
  | 'partial_refund'
  | 'cross_period_adjustment'
  | 'fee_and_commission_deduction'
  | 'discount_or_subsidy_gap'
  | 'shipping_gap'
  | 'adjustment_entry'
  | 'pending_settlement_cycle'
  | 'orphan_payout_no_order'
  | 'duplicate_or_corrupt_row'
  | 'unknown';

export interface ExceptionInfo {
  code: ExceptionReasonCode;
  label: string;
  /** Evidence strictly grounded in observed CSV/XLSX values; never fabricated */
  evidenceSummary: string;
  /** Specific next file or seller-center report to open for verification */
  nextFileToOpen: string;
  /** Residual discrepancy not explained by observed breakdown columns */
  unexplainedSatang: number;
}

export interface RowWarning {
  side: 'order' | 'payout' | 'bank';
  rowNumber: number;
  sourceFile?: string;
  type: InvalidReason;
  message: string;
}

export interface CsvRow {
  rowNumber: number;
  sourceFile?: string;
  sheetName?: string;
  originalRowNumber?: number;
  data: Record<string, string>;
}

export interface SourceFileMeta {
  fileName: string;
  fileSize: number;
  format: 'csv' | 'xlsx';
  sheetName?: string;
  rowCount: number;
  headers: string[];
  fatalError?: string;
}

export interface SchemaMergeRule {
  sourceFile: string;
  sourceHeader: string;
  targetHeader: string;
  ruleType: 'exact_match' | 'semantic_alias' | 'file_specific_column';
  explanation: string;
}

export interface SchemaMergeReport {
  files: SourceFileMeta[];
  mergedHeaders: string[];
  totalRows: number;
  rules: SchemaMergeRule[];
  uniqueColumnsByFile: Record<string, string[]>;
}

export type CsvEncodingLabel = 'utf-8' | 'utf-8-bom' | 'windows-874';

export interface SheetCandidate {
  sheetName: string;
  nonEmptyRows: number;
  columnCount: number;
  headerRowIndex: number;
  headers: string[];
  sampleRows: string[][];
  keyCandidate?: string;
  amountCandidate?: string;
  amountParseRate?: number;
  warnings: string[];
}

export interface SpreadsheetScanResult {
  fileName: string;
  fileSize: number;
  side: 'order' | 'payout' | 'bank';
  format: 'csv' | 'xlsx';
  delimiter: string;
  encoding?: CsvEncodingLabel;
  candidates: SheetCandidate[];
  recommendedSheetName?: string;
  fatalError?: string;
}

export interface PendingFileImport {
  id: string;
  side: 'order' | 'payout' | 'bank';
  buffer: ArrayBuffer;
  scanResult: SpreadsheetScanResult;
  selectedSheetName: string;
  headerRowIndex: number;
}

export interface ParsedCsv {
  fileName: string;
  fileSize: number;
  delimiter: string;
  encoding?: CsvEncodingLabel;
  headers: string[];
  rows: CsvRow[];
  parseWarnings: RowWarning[];
  fatalError?: string;
  format?: 'csv' | 'xlsx';
  sheetName?: string;
  headerRowIndex?: number;
  sourceFiles?: SourceFileMeta[];
  mergeReport?: SchemaMergeReport;
}

export interface ColumnMapping {
  orderKeyCol: string;
  orderAmountCol: string;
  orderDateCol: string;
  orderStatusCol: string;
  payoutKeyCol: string;
  payoutAmountCol: string;
  payoutDateCol: string;
  payoutNoteCol: string;
  payoutSettlementIdCol: string;
  orderMultiRowMode: OrderMultiRowMode;
  breakdownCols: BreakdownColumnMap;
  bankDateCol: string;
  bankAmountCol: string;
  bankRefCol: string;
}

export interface MappingRecipe {
  id: string;
  name: string;
  mapping: ColumnMapping;
  toleranceSatang: number;
  schemaSignature: {
    orderHeaders: string[];
    payoutHeaders: string[];
    bankHeaders: string[];
  };
  confirmedSheets?: {
    order?: string;
    payout?: string;
    bank?: string;
  };
  createdAt: number;
  updatedAt: number;
}

export interface SchemaDriftMissingCol {
  side: 'order' | 'payout' | 'bank';
  fieldLabel: string;
  expectedCol: string;
}

export interface SchemaDriftReport {
  recipeId: string;
  recipeName: string;
  hasDrift: boolean;
  missingMappedColumns: SchemaDriftMissingCol[];
  addedColumns: { order: string[]; payout: string[]; bank: string[] };
  removedColumns: { order: string[]; payout: string[]; bank: string[] };
}

export interface PersistedSession {
  id: 'current_session';
  orderFiles: ParsedCsv[];
  payoutFiles: ParsedCsv[];
  bankFiles: ParsedCsv[];
  mapping: ColumnMapping;
  toleranceSatang: number;
  activeRecipeId: string | null;
  mappingConfirmed?: boolean;
  updatedAt: number;
}

/**
 * Contract for a normalized ledger row prior to reconciliation:
 * - `sourceRef` is REQUIRED (non-empty normalized string, not scientific notation) for a row to be valid.
 * - `amountSatang` is integer satang; `0` is valid (e.g. genuine zero-baht income/settlement row),
 *   whereas `null` indicates blank/unparseable amount and marks the row invalid.
 * - Invalid rows are quarantined (`isValid: false`) and excluded from proven/estimated/missing totals.
 */
export interface NormalizedRow {
  side: 'order' | 'payout';
  rowNumber: number;
  sourceRef: string;
  rawSourceRef: string;
  amountSatang: number | null;
  rawAmount: string;
  date?: string;
  statusOrNote?: string;
  settlementId?: string;
  breakdown: FinancialBreakdown;
  observedDeductions: ObservedDeduction[];
  isValid: boolean;
  invalidReason?: InvalidReason;
  validationMessage?: string;
  rawRow: CsvRow;
}

export interface EvidenceItem {
  side: 'order' | 'payout' | 'bank';
  fileName: string;
  sheetName?: string;
  originalRowNumber: number;
  columnName: string;
  rawValue: string;
  normalizedValue?: string;
  field: string;
  rule: string;
}

export interface PayoutLeg {
  rowNumber: number;
  originalRowNumber?: number;
  sourceFile?: string;
  sheetName?: string;
  settlementId?: string;
  payoutDate?: string;
  amountSatang: number;
  note?: string;
  isCrossPeriodLeg: boolean;
}

export interface ReconciledRecord {
  key: string;
  displayKey: string;
  status: ReconcileStatus;
  evidenceTier: EvidenceTier;
  expectedSatang: number;
  actualSatang: number;
  diffSatang: number;
  /** Realized payout confirmed against an order (matched or mismatch) */
  provenSatang: number;
  /** Expected order amount still pending payout (missing_payout only; never counted as realized) */
  estimatedSatang: number;
  /** Unmatched or shortfall exposure (mismatch shortfall, missing_payout, or missing_order orphan) */
  missingSatang: number;
  /** Quarantined amount for invalid_row only (never counted in order/payout totals) */
  invalidSatang: number;
  orderRowNumbers: number[];
  payoutRowNumbers: number[];
  orderRawRows: CsvRow[];
  payoutRawRows: CsvRow[];
  orderDate?: string;
  orderSourceStatus?: string;
  payoutDate?: string;
  payoutNote?: string;
  settlementIds: string[];
  payoutDates: string[];
  payoutLegs: PayoutLeg[];
  breakdown: FinancialBreakdown;
  observedDeductions: ObservedDeduction[];
  evidenceItems: EvidenceItem[];
  multiSkuDeduped?: boolean;
  hasPartialRefund?: boolean;
  isCrossPeriod?: boolean;
  crossPeriodReason?: string;
  exception: ExceptionInfo;
  hasAnomaly: boolean;
  anomalyMessages: string[];
  invalidSide?: 'order' | 'payout';
  invalidReason?: InvalidReason;
}

export type BankMatchStatus =
  | 'not_provided'
  | 'matched_exact_ref'
  | 'matched_amount_date'
  | 'ambiguous_amount_date'
  | 'partial_credit'
  | 'bank_mismatch'
  | 'missing_in_bank';

export interface BankLineRecord {
  rowNumber: number;
  originalRowNumber?: number;
  sourceFile?: string;
  sheetName?: string;
  date: string;
  reference: string;
  amountSatang: number;
  matchedSettlementKey?: string;
  rawRow: CsvRow;
}

export interface SettlementGroup {
  settlementKey: string;
  settlementId: string;
  payoutDate: string;
  bankPostingDate?: string;
  bankPostingDates: string[];
  orderKeys: string[];
  orderCount: number;
  payoutRowCount: number;
  /** Sum of order payout amounts belonging to this settlement */
  netSettlementSatang: number;
  /** Bank payout column sum if explicitly provided in payout CSV */
  reportedBankPayoutSatang: number;
  /** Matched Bank Statement amount if Bank Statement CSV/XLSX provided */
  bankMatchedSatang: number;
  bankDiffSatang: number;
  bankMatchStatus: BankMatchStatus;
  matchedBankLines: BankLineRecord[];
  candidateBankLines?: BankLineRecord[];
  hasCrossPeriodOrders: boolean;
  hasPartialRefunds: boolean;
  breakdown: FinancialBreakdown;
  observedDeductions: ObservedDeduction[];
  evidenceItems: EvidenceItem[];
}

export interface ReconcileSummary {
  /** Valid reconciled items (excludes invalid_row) */
  totalRecords: number;
  /** Total rows including quarantined invalid rows */
  totalExportRecords: number;
  totalOrderSatang: number;
  totalPayoutSatang: number;
  totalDiffSatang: number;
  /** 4-tier breakdown */
  provenPayoutSatang: number;
  provenOrderSatang: number;
  estimatedOrderSatang: number;
  missingOrderPayoutSatang: number;
  mismatchShortfallSatang: number;
  missingExposureSatang: number;
  invalidOrderSatang: number;
  invalidPayoutSatang: number;
  invalidTotalSatang: number;
  /** Counts */
  issueCount: number;
  matchedCount: number;
  mismatchCount: number;
  missingPayoutCount: number;
  missingOrderCount: number;
  invalidRowCount: number;
  duplicatePayoutCount: number;
  provenCount: number;
  estimatedCount: number;
  missingCount: number;
  partialRefundCount: number;
  crossPeriodCount: number;
  unknownExceptionCount: number;
  /** P1 13-field breakdown totals across valid records */
  breakdownTotals: FinancialBreakdown;
  /** P1/Step 5 Settlement & Bank reconciliation summary */
  hasBankStatement: boolean;
  totalSettlements: number;
  bankMatchedCount: number;
  bankPartialCreditCount: number;
  bankAmbiguousCount: number;
  bankMismatchCount: number;
  bankMissingCount: number;
  totalBankMatchedSatang: number;
  unmatchedBankLineCount: number;
  unmatchedBankSatang: number;
}

export interface ReconcileResult {
  records: ReconciledRecord[];
  validRecords: ReconciledRecord[];
  invalidRecords: ReconciledRecord[];
  settlements: SettlementGroup[];
  unmatchedBankLines: BankLineRecord[];
  summary: ReconcileSummary;
  warnings: RowWarning[];
}

export type AppErrorStage = 'parse' | 'reconcile' | 'restore' | 'persist' | 'guard';

export type ProcessingStage = 'read' | 'parse' | 'merge' | 'reconcile' | 'save';

export interface ProcessingProgress {
  active: boolean;
  stage: ProcessingStage;
  label: string;
  detail?: string;
  percent?: number;
  cancellable: boolean;
}

export interface AppError {
  stage: AppErrorStage;
  message: string;
  retryable: boolean;
  requestId?: number;
  relatedTarget?: string;
  technicalDetail?: string;
}

export type MappingConfidence = 'high' | 'medium' | 'low' | 'blocked';

export interface MappingAssessment {
  field: string;
  side?: 'order' | 'payout' | 'bank';
  label?: string;
  required?: boolean;
  selectedColumn: string;
  confidence: MappingConfidence;
  reasons: string[];
  sampleValues: string[];
  parseRate?: number;
  duplicateRate?: number;
}

export interface DryRunSideMetrics {
  totalRows: number;
  keyReadableRate: number;
  amountParseRate: number;
  duplicateKeyRowCount: number;
  duplicateKeyCount: number;
  negativeAmountCount: number;
  zeroAmountCount: number;
  quarantinedRowCount: number;
}

export interface DryRunSamplePair {
  rowNumber: number;
  orderKey: string;
  orderAmount: string;
  payoutMatchedKey: string;
  payoutAmount: string;
}

export interface DryRunValidationReport {
  canReconcile: boolean;
  blockingReasons: string[];
  assessments: MappingAssessment[];
  order: DryRunSideMetrics;
  payout: DryRunSideMetrics;
  bank?: {
    totalRows: number;
    amountParseRate: number;
    dateParseRate: number;
    refReadableRate: number;
    negativeAmountCount: number;
    zeroAmountCount: number;
  };
  estimatedOrdersWithoutPayoutCount: number;
  estimatedMatchedKeyCount: number;
  estimatedOrphanPayoutKeyCount: number;
  sampleRowPairs: DryRunSamplePair[];
}

export interface ClaimEvidenceBundleFiles {
  'claim-index.csv': string;
  'order-evidence.csv': string;
  'payout-evidence.csv': string;
  'bank-evidence.csv': string;
  'calculation.csv': string;
  'readme.txt': string;
}

export interface ClaimEvidenceBundle {
  files: ClaimEvidenceBundleFiles;
  claimCount: number;
  orderEvidenceRowCount: number;
  payoutEvidenceRowCount: number;
  bankEvidenceRowCount: number;
  calculationRowCount: number;
}


