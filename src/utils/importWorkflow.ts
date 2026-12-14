import type {
  MappingRecipe,
  ParsedCsv,
  PendingFileImport,
  SpreadsheetScanResult,
} from '../types/reconciliation';

/**
 * Resolves whether an uploaded file can bypass the interactive sheet confirmation modal.
 * Rule (Step 6 gate):
 * - NO XLSX/XLS file enters the reconciliation engine without explicit user sheet confirmation,
 *   UNLESS an active MappingRecipe already confirmed a sheet name for this side AND that exact
 *   non-empty sheet exists in the uploaded workbook with >= 2 rows and >= 2 columns.
 * - CSV files also go through preview confirmation unless explicitly skipped by caller.
 */
export function resolveRecipeConfirmedSheet(
  scanResult: SpreadsheetScanResult,
  activeRecipe: MappingRecipe | null
): { autoConfirm: boolean; sheetName?: string; headerRowIndex?: number } {
  if (scanResult.fatalError || scanResult.format !== 'xlsx') {
    return { autoConfirm: false };
  }

  const confirmedSheet = activeRecipe?.confirmedSheets?.[scanResult.side];
  if (!confirmedSheet) {
    return { autoConfirm: false };
  }

  const matchingCandidate = scanResult.candidates.find(
    (c) =>
      c.sheetName === confirmedSheet &&
      c.nonEmptyRows >= 2 &&
      c.columnCount >= 2
  );
  if (!matchingCandidate) {
    return { autoConfirm: false };
  }

  return {
    autoConfirm: true,
    sheetName: matchingCandidate.sheetName,
    headerRowIndex: matchingCandidate.headerRowIndex,
  };
}

export function createPendingFileImport(
  id: string,
  buffer: ArrayBuffer,
  scanResult: SpreadsheetScanResult
): PendingFileImport {
  const defaultSheet =
    scanResult.recommendedSheetName ??
    scanResult.candidates[0]?.sheetName ??
    '';
  const defaultCandidate =
    scanResult.candidates.find((c) => c.sheetName === defaultSheet) ??
    scanResult.candidates[0];

  return {
    id,
    side: scanResult.side,
    buffer,
    scanResult,
    selectedSheetName: defaultSheet,
    headerRowIndex: defaultCandidate?.headerRowIndex ?? 0,
  };
}

export function extractConfirmedSheetsFromFiles(
  orderFiles: ParsedCsv[],
  payoutFiles: ParsedCsv[],
  bankFiles: ParsedCsv[]
): MappingRecipe['confirmedSheets'] {
  const pickLastSheet = (files: ParsedCsv[]): string | undefined => {
    for (let i = files.length - 1; i >= 0; i--) {
      if (files[i].format === 'xlsx' && files[i].sheetName) {
        return files[i].sheetName;
      }
    }
    return undefined;
  };

  const confirmed: NonNullable<MappingRecipe['confirmedSheets']> = {};
  const orderSheet = pickLastSheet(orderFiles);
  const payoutSheet = pickLastSheet(payoutFiles);
  const bankSheet = pickLastSheet(bankFiles);
  if (orderSheet) confirmed.order = orderSheet;
  if (payoutSheet) confirmed.payout = payoutSheet;
  if (bankSheet) confirmed.bank = bankSheet;
  return Object.keys(confirmed).length > 0 ? confirmed : undefined;
}
