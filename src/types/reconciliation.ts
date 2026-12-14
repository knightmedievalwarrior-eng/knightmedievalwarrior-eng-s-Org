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

export interface ParsedCsv {
  fileName: string;
  fileSize: number;
  delimiter: string;
  headers: string[];
  rows: CsvRow[];
  parseWarnings: RowWarning[];
  fatalError?: string;
  format?: 'csv' | 'xlsx';
  sheetName?: string;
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
  isValid: boolean;
  invalidReason?: InvalidReason;
  validationMessage?: string;
  rawRow: CsvRow;
}

export interface PayoutLeg {
  rowNumber: number;
  sourceFile?: string;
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
  | 'bank_mismatch'
  | 'missing_in_bank';

export interface BankLineRecord {
  rowNumber: number;
  sourceFile?: string;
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
  hasCrossPeriodOrders: boolean;
  hasPartialRefunds: boolean;
  breakdown: FinancialBreakdown;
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
  /** P1 Settlement & Bank reconciliation summary */
  hasBankStatement: boolean;
  totalSettlements: number;
  bankMatchedCount: number;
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
