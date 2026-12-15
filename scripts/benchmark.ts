import { performance } from 'node:perf_hooks';
import { serialize } from 'node:v8';
import os from 'node:os';
import {
  decodeCsvBuffer,
  mergeParsedFiles,
  parseCsvText,
} from '../src/utils/csvParser';
import {
  autoDetectMapping,
  reconcileData,
  runDryRunValidation,
} from '../src/utils/reconcileEngine';
import type { ParsedCsv } from '../src/types/reconciliation';

interface BenchmarkRow {
  rowsPerSide: number;
  totalInputRows: number;
  rawCsvMb: number;
  readFileMs: number;
  parseMs: number;
  mergeMs: number;
  dryRunMs: number;
  reconcileMs: number;
  structuredCloneSessionMs: number;
  sessionSerializeMb: number;
  resultSerializeMb: number;
  heapDeltaMb: number;
  rssMb: number;
  status: string;
}

function generateSyntheticMarketplaceBuffers(rowsPerSide: number): {
  orderPart1Buf: ArrayBuffer;
  orderPart2Buf: ArrayBuffer;
  payoutBuf: ArrayBuffer;
  bankBuf: ArrayBuffer;
  totalBytes: number;
} {
  const half = Math.floor(rowsPerSide / 2);
  const order1Lines: string[] = [
    'Order ID,Platform,Order Date,Order Status,Total Amount,SKU Summary',
  ];
  const order2Lines: string[] = [
    'Order Number,Channel,Created Time,Status,Grand Total,Item Name',
  ];
  const payoutLines: string[] = [
    'Order ID,Settlement ID,Payout Date,Total Released Amount,Commission Fee,Shipping Fee Charged,Campaign Fee,Tax,Note',
  ];
  const bankLines: string[] = [
    'Transaction Date,Reference / Description,Credit Amount',
  ];

  const batchSize = 500;
  const settlementTotals = new Map<string, { date: string; satang: number }>();

  for (let i = 1; i <= rowsPerSide; i++) {
    const id = `ORD2612${String(i).padStart(7, '0')}`;
    const day = String(((i - 1) % 28) + 1).padStart(2, '0');
    const orderDate = `2026-12-${day}`;
    const payoutDate = `2026-12-${String(Math.min(28, Number(day) + 2)).padStart(2, '0')}`;
    const amountBaht = 250 + (i % 20) * 50; // 250 .. 1200

    if (i <= half) {
      order1Lines.push(
        `${id},Shopee,${orderDate},Completed,${amountBaht.toFixed(2)},Product SKU-${i % 100}`
      );
    } else {
      order2Lines.push(
        `${id},TikTok Shop,${orderDate},Completed,${amountBaht.toFixed(2)},Item-${i % 100}`
      );
    }

    // 92% paid (some with fees), 5% unpaid (missing payout), 3% mismatch/partial refund
    const mod = i % 100;
    if (mod < 95) {
      const stlId = `STL-202612-${String(Math.ceil(i / batchSize)).padStart(4, '0')}`;
      const hasFee = mod >= 70;
      const comm = hasFee ? -Math.round(amountBaht * 0.05 * 100) / 100 : 0;
      const ship = hasFee && mod % 2 === 0 ? -35 : 0;
      const camp = mod >= 92 ? -15 : 0;
      const tax = hasFee ? -3 : 0;
      const released =
        Math.round((amountBaht + comm + ship + camp + tax) * 100) / 100;

      payoutLines.push(
        `${id},${stlId},${payoutDate},${released.toFixed(2)},${comm.toFixed(2)},${ship.toFixed(2)},${camp.toFixed(2)},${tax.toFixed(2)},${hasFee ? 'Deducted fee/shipping' : 'Normal'}`
      );

      const prev = settlementTotals.get(stlId) ?? { date: payoutDate, satang: 0 };
      prev.satang += Math.round(released * 100);
      settlementTotals.set(stlId, prev);
    }
  }

  for (const [stlId, info] of settlementTotals.entries()) {
    bankLines.push(
      `${info.date},TRF ECOMMERCE ${stlId},${(info.satang / 100).toFixed(2)}`
    );
  }

  const encoder = new TextEncoder();
  const o1 = encoder.encode(order1Lines.join('\n')).buffer;
  const o2 = encoder.encode(order2Lines.join('\n')).buffer;
  const p = encoder.encode(payoutLines.join('\n')).buffer;
  const b = encoder.encode(bankLines.join('\n')).buffer;

  return {
    orderPart1Buf: o1,
    orderPart2Buf: o2,
    payoutBuf: p,
    bankBuf: b,
    totalBytes: o1.byteLength + o2.byteLength + p.byteLength + b.byteLength,
  };
}

function bytesToMb(bytes: number): number {
  return Math.round((bytes / (1024 * 1024)) * 100) / 100;
}

async function runSingleTier(rowsPerSide: number): Promise<BenchmarkRow> {
  if (typeof global.gc === 'function') global.gc();
  const heapStart = process.memoryUsage().heapUsed;

  const { orderPart1Buf, orderPart2Buf, payoutBuf, bankBuf, totalBytes } =
    generateSyntheticMarketplaceBuffers(rowsPerSide);

  // Create real File/Blob wrappers to include Blob -> ArrayBuffer read cost
  const order1Blob = new Blob([orderPart1Buf], { type: 'text/csv' });
  const order2Blob = new Blob([orderPart2Buf], { type: 'text/csv' });
  const payoutBlob = new Blob([payoutBuf], { type: 'text/csv' });
  const bankBlob = new Blob([bankBuf], { type: 'text/csv' });

  try {
    const tRead0 = performance.now();
    const [bO1, bO2, bP, bB] = await Promise.all([
      order1Blob.arrayBuffer(),
      order2Blob.arrayBuffer(),
      payoutBlob.arrayBuffer(),
      bankBlob.arrayBuffer(),
    ]);
    const readFileMs = Math.round(performance.now() - tRead0);

    const tParse0 = performance.now();
    const dO1 = decodeCsvBuffer(bO1);
    const dO2 = decodeCsvBuffer(bO2);
    const dP = decodeCsvBuffer(bP);
    const dB = decodeCsvBuffer(bB);
    const parsedO1: ParsedCsv = parseCsvText(
      dO1.text,
      `orders_shopee_${rowsPerSide}.csv`,
      bO1.byteLength,
      'order',
      undefined,
      dO1.encoding
    );
    const parsedO2: ParsedCsv = parseCsvText(
      dO2.text,
      `orders_tiktok_${rowsPerSide}.csv`,
      bO2.byteLength,
      'order',
      undefined,
      dO2.encoding
    );
    const parsedP: ParsedCsv = parseCsvText(
      dP.text,
      `payouts_${rowsPerSide}.csv`,
      bP.byteLength,
      'payout',
      undefined,
      dP.encoding
    );
    const parsedB: ParsedCsv = parseCsvText(
      dB.text,
      `bank_${rowsPerSide}.csv`,
      bB.byteLength,
      'bank',
      undefined,
      dB.encoding
    );
    const parseMs = Math.round(performance.now() - tParse0);

    const tMerge0 = performance.now();
    const mergedOrder = mergeParsedFiles([parsedO1, parsedO2], 'order')!;
    const mergedPayout = mergeParsedFiles([parsedP], 'payout')!;
    const mergedBank = mergeParsedFiles([parsedB], 'bank')!;
    const mergeMs = Math.round(performance.now() - tMerge0);

    const mapping = autoDetectMapping(mergedOrder, mergedPayout, mergedBank);

    const tDry0 = performance.now();
    runDryRunValidation(mergedOrder, mergedPayout, mapping, mergedBank);
    const dryRunMs = Math.round(performance.now() - tDry0);

    const tRec0 = performance.now();
    const result = reconcileData(
      mergedOrder,
      mergedPayout,
      mapping,
      1,
      mergedBank
    );
    const reconcileMs = Math.round(performance.now() - tRec0);

    const sessionPayload = {
      id: 'current_session',
      orderFiles: [parsedO1, parsedO2],
      payoutFiles: [parsedP],
      bankFiles: [parsedB],
      mapping,
      toleranceSatang: 1,
      activeRecipeId: null,
      mappingConfirmed: true,
      updatedAt: Date.now(),
    };

    const tClone0 = performance.now();
    structuredClone(sessionPayload);
    const structuredCloneSessionMs = Math.round(performance.now() - tClone0);

    const sessionSerializeMb = bytesToMb(serialize(sessionPayload).byteLength);
    const resultSerializeMb = bytesToMb(serialize(result).byteLength);
    const memNow = process.memoryUsage();

    return {
      rowsPerSide,
      totalInputRows:
        mergedOrder.rows.length + mergedPayout.rows.length + mergedBank.rows.length,
      rawCsvMb: bytesToMb(totalBytes),
      readFileMs,
      parseMs,
      mergeMs,
      dryRunMs,
      reconcileMs,
      structuredCloneSessionMs,
      sessionSerializeMb,
      resultSerializeMb,
      heapDeltaMb: bytesToMb(Math.max(0, memNow.heapUsed - heapStart)),
      rssMb: bytesToMb(memNow.rss),
      status: 'OK',
    };
  } catch (err) {
    const memNow = process.memoryUsage();
    return {
      rowsPerSide,
      totalInputRows: rowsPerSide * 2,
      rawCsvMb: bytesToMb(totalBytes),
      readFileMs: -1,
      parseMs: -1,
      mergeMs: -1,
      dryRunMs: -1,
      reconcileMs: -1,
      structuredCloneSessionMs: -1,
      sessionSerializeMb: -1,
      resultSerializeMb: -1,
      heapDeltaMb: bytesToMb(Math.max(0, memNow.heapUsed - heapStart)),
      rssMb: bytesToMb(memNow.rss),
      status: `ERROR: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

async function main() {
  console.log('=== PGR Reconciliation Scale & Memory Benchmark ===');
  console.log(
    `Runtime: Node ${process.version} (V8 ${process.versions.v8}) | OS: ${os.platform()} ${os.arch()} | Total RAM: ${bytesToMb(os.totalmem())} MB | CPUs: ${os.cpus().length}`
  );
  console.log(
    'Note: IndexedDB persistence cost in Node is approximated via V8 structuredClone + v8.serialize payload bytes (browser IndexedDB adds disk transaction I/O on top).\n'
  );

  const tiers = [10_000, 50_000, 100_000, 200_000];
  const results: BenchmarkRow[] = [];

  for (const tier of tiers) {
    const row = await runSingleTier(tier);
    results.push(row);
    console.log(
      `[${tier.toLocaleString('en-US')} rows/side | total ${row.totalInputRows.toLocaleString('en-US')} rows | CSV ${row.rawCsvMb} MB] => ` +
        `read=${row.readFileMs}ms parse=${row.parseMs}ms merge=${row.mergeMs}ms dryRun=${row.dryRunMs}ms reconcile=${row.reconcileMs}ms ` +
        `cloneSession=${row.structuredCloneSessionMs}ms | sessionSize=${row.sessionSerializeMb}MB resultSize=${row.resultSerializeMb}MB ` +
        `heapDelta=${row.heapDeltaMb}MB rss=${row.rssMb}MB | ${row.status}`
    );
  }
}

void main();
