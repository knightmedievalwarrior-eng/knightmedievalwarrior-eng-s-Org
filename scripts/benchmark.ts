import { spawnSync } from 'node:child_process';
import os from 'node:os';
import { performance } from 'node:perf_hooks';
import { serialize } from 'node:v8';
import {
  SHOPEE_GOLDEN_FIXTURE,
  TIKTOK_GOLDEN_FIXTURE,
  LAZADA_GOLDEN_FIXTURE,
} from '../src/data/goldenFixtures';
import type { ParsedCsv } from '../src/types/reconciliation';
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

type DatasetKind = 'synthetic' | 'seller-schema-mock';

interface BenchmarkRow {
  dataset: DatasetKind;
  rowsPerSide: number;
  totalInputRows: number;
  rawCsvMb: number;
  readFileMs: number;
  parseMs: number;
  mergeMs: number;
  dryRunMs: number;
  reconcileMs: number;
  saveIdbSimMs: number;
  sessionSizeMb: number;
  resultSizeMb: number;
  heapDeltaMb: number;
  rssMb: number;
  status: string;
}

function bytesToMb(bytes: number): number {
  return Math.round((bytes / (1024 * 1024)) * 100) / 100;
}

function generateSyntheticBuffers(rowsPerSide: number): {
  orderBuffers: Array<{ name: string; buf: ArrayBuffer }>;
  payoutBuffers: Array<{ name: string; buf: ArrayBuffer }>;
  bankBuffers: Array<{ name: string; buf: ArrayBuffer }>;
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
    const amountBaht = 250 + (i % 20) * 50;

    if (i <= half) {
      order1Lines.push(
        `${id},Shopee,${orderDate},Completed,${amountBaht.toFixed(2)},Product SKU-${i % 100}`
      );
    } else {
      order2Lines.push(
        `${id},TikTok Shop,${orderDate},Completed,${amountBaht.toFixed(2)},Item-${i % 100}`
      );
    }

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
    orderBuffers: [
      { name: `synthetic_orders_part1_${rowsPerSide}.csv`, buf: o1 },
      { name: `synthetic_orders_part2_${rowsPerSide}.csv`, buf: o2 },
    ],
    payoutBuffers: [{ name: `synthetic_payouts_${rowsPerSide}.csv`, buf: p }],
    bankBuffers: [{ name: `synthetic_bank_${rowsPerSide}.csv`, buf: b }],
    totalBytes: o1.byteLength + o2.byteLength + p.byteLength + b.byteLength,
  };
}

/**
 * Expands synthetic mock fixtures (ข้อมูลสมมติ ไม่ใช่ข้อมูลจริง) modeled after
 * Shopee + TikTok + Lazada Seller Center column schemas while preserving exact
 * header names, Thai/EN labels, multi-SKU rows, partial refunds, and settlement batches.
 */
function generateSellerSchemaMockBuffers(rowsPerSide: number): {
  orderBuffers: Array<{ name: string; buf: ArrayBuffer }>;
  payoutBuffers: Array<{ name: string; buf: ArrayBuffer }>;
  bankBuffers: Array<{ name: string; buf: ArrayBuffer }>;
  totalBytes: number;
} {
  const shopeeOrderHeader = SHOPEE_GOLDEN_FIXTURE.orderCsv
    .split('\n')[0]
    .replace(/^\uFEFF/, '');
  const tiktokOrderHeader = TIKTOK_GOLDEN_FIXTURE.orderCsv.split('\n')[0];
  const lazadaOrderHeader = LAZADA_GOLDEN_FIXTURE.orderCsv.split('\n')[0];

  const shopeePayoutHeader = SHOPEE_GOLDEN_FIXTURE.payoutCsv
    .split('\n')[0]
    .replace(/^\uFEFF/, '');
  const tiktokPayoutHeader = TIKTOK_GOLDEN_FIXTURE.payoutCsv.split('\n')[0];
  const lazadaPayoutHeader = LAZADA_GOLDEN_FIXTURE.payoutCsv.split('\n')[0];

  const shopeeOrders: string[] = [`\uFEFF${shopeeOrderHeader}`];
  const tiktokOrders: string[] = [tiktokOrderHeader];
  const lazadaOrders: string[] = [lazadaOrderHeader];

  const shopeePayouts: string[] = [`\uFEFF${shopeePayoutHeader}`];
  const tiktokPayouts: string[] = [tiktokPayoutHeader];
  const lazadaPayouts: string[] = [lazadaPayoutHeader];

  const bankLines: string[] = ['Date,Reference,Credit'];
  const settlementTotals = new Map<string, { date: string; satang: number }>();

  for (let i = 1; i <= rowsPerSide; i++) {
    const mod3 = i % 3;
    const day = String(((i - 1) % 28) + 1).padStart(2, '0');
    const payoutDay = String(Math.min(28, Number(day) + 3)).padStart(2, '0');
    const amount = 390 + (i % 15) * 60;
    const batch = String(Math.ceil(i / 500)).padStart(4, '0');
    const hasPartialRefund = i % 25 === 0;
    const isPending = i % 33 === 0;

    if (mod3 === 0) {
      const id = `2612${String(i).padStart(6, '0')}SHP`;
      shopeeOrders.push(
        `${id},Completed,2026-12-${day} 10:20,SKU-SERUM-${i % 40},Face Serum Mock,1,${amount.toFixed(2)}`
      );
      if (!isPending) {
        const stl = `SHP-STL-${batch}`;
        const paid = hasPartialRefund ? amount - 100 : amount;
        shopeePayouts.push(
          `${id},${stl},2026-12-${payoutDay},${paid.toFixed(2)},${hasPartialRefund ? 'Partial Refund Deduction' : 'Order Income'}`
        );
        const prev = settlementTotals.get(stl) ?? { date: `2026-12-${payoutDay}`, satang: 0 };
        prev.satang += Math.round(paid * 100);
        settlementTotals.set(stl, prev);
      }
    } else if (mod3 === 1) {
      const id = `576890123${String(i).padStart(9, '0')}`;
      tiktokOrders.push(
        `${id},Completed,2026-12-${day} 12:40:00,TT-SKU-${i % 40},${amount.toFixed(2)},${amount.toFixed(2)}`
      );
      if (!isPending) {
        const stl = `TT-STL-${batch}`;
        const paid = hasPartialRefund ? amount - 120 : amount;
        tiktokPayouts.push(
          `${id},${stl},2026-12-${payoutDay},${paid.toFixed(2)},${hasPartialRefund ? 'Partial Refund' : 'Order'}`
        );
        const prev = settlementTotals.get(stl) ?? { date: `2026-12-${payoutDay}`, satang: 0 };
        prev.satang += Math.round(paid * 100);
        settlementTotals.set(stl, prev);
      }
    } else {
      const id = `LAZ9088${String(i).padStart(7, '0')}`;
      lazadaOrders.push(
        `${id},delivered,2026-12-${day} 11:30:00,LZ-SKU-${i % 40},${amount.toFixed(2)}`
      );
      if (!isPending) {
        const stl = `LAZ-STMT-${batch}`;
        const paid = hasPartialRefund ? amount - 80 : amount;
        lazadaPayouts.push(
          `${id},${stl},2026-12-${payoutDay},${paid.toFixed(2)},${hasPartialRefund ? 'Partial Return Deduction' : 'Item Price Credit'}`
        );
        const prev = settlementTotals.get(stl) ?? { date: `2026-12-${payoutDay}`, satang: 0 };
        prev.satang += Math.round(paid * 100);
        settlementTotals.set(stl, prev);
      }
    }
  }

  for (const [stl, info] of settlementTotals.entries()) {
    bankLines.push(`${info.date},MARKETPLACE TRANSFER ${stl},${(info.satang / 100).toFixed(2)}`);
  }

  const encoder = new TextEncoder();
  const sO = encoder.encode(shopeeOrders.join('\n')).buffer;
  const tO = encoder.encode(tiktokOrders.join('\n')).buffer;
  const lO = encoder.encode(lazadaOrders.join('\n')).buffer;
  const sP = encoder.encode(shopeePayouts.join('\n')).buffer;
  const tP = encoder.encode(tiktokPayouts.join('\n')).buffer;
  const lP = encoder.encode(lazadaPayouts.join('\n')).buffer;
  const b = encoder.encode(bankLines.join('\n')).buffer;

  return {
    orderBuffers: [
      { name: `shopee_orders_mock_${rowsPerSide}.csv`, buf: sO },
      { name: `tiktok_orders_mock_${rowsPerSide}.csv`, buf: tO },
      { name: `lazada_orders_mock_${rowsPerSide}.csv`, buf: lO },
    ],
    payoutBuffers: [
      { name: `shopee_payouts_mock_${rowsPerSide}.csv`, buf: sP },
      { name: `tiktok_payouts_mock_${rowsPerSide}.csv`, buf: tP },
      { name: `lazada_payouts_mock_${rowsPerSide}.csv`, buf: lP },
    ],
    bankBuffers: [{ name: `bank_mock_${rowsPerSide}.csv`, buf: b }],
    totalBytes:
      sO.byteLength +
      tO.byteLength +
      lO.byteLength +
      sP.byteLength +
      tP.byteLength +
      lP.byteLength +
      b.byteLength,
  };
}

async function runSingleTier(
  dataset: DatasetKind,
  rowsPerSide: number
): Promise<BenchmarkRow> {
  if (typeof global.gc === 'function') global.gc();
  const heapStart = process.memoryUsage().heapUsed;

  const generated =
    dataset === 'synthetic'
      ? generateSyntheticBuffers(rowsPerSide)
      : generateSellerSchemaMockBuffers(rowsPerSide);

  const makeBlobs = (items: Array<{ name: string; buf: ArrayBuffer }>) =>
    items.map((item) => ({
      name: item.name,
      blob: new Blob([item.buf], { type: 'text/csv' }),
    }));

  const orderBlobs = makeBlobs(generated.orderBuffers);
  const payoutBlobs = makeBlobs(generated.payoutBuffers);
  const bankBlobs = makeBlobs(generated.bankBuffers);

  try {
    const tRead0 = performance.now();
    const [orderRaw, payoutRaw, bankRaw] = await Promise.all([
      Promise.all(orderBlobs.map(async (f) => ({ name: f.name, buf: await f.blob.arrayBuffer() }))),
      Promise.all(payoutBlobs.map(async (f) => ({ name: f.name, buf: await f.blob.arrayBuffer() }))),
      Promise.all(bankBlobs.map(async (f) => ({ name: f.name, buf: await f.blob.arrayBuffer() }))),
    ]);
    const readFileMs = Math.round(performance.now() - tRead0);

    const tParse0 = performance.now();
    const parseSide = (
      items: Array<{ name: string; buf: ArrayBuffer }>,
      side: 'order' | 'payout' | 'bank'
    ): ParsedCsv[] =>
      items.map((item) => {
        const decoded = decodeCsvBuffer(item.buf);
        return parseCsvText(
          decoded.text,
          item.name,
          item.buf.byteLength,
          side,
          undefined,
          decoded.encoding
        );
      });

    const parsedOrders = parseSide(orderRaw, 'order');
    const parsedPayouts = parseSide(payoutRaw, 'payout');
    const parsedBanks = parseSide(bankRaw, 'bank');
    const parseMs = Math.round(performance.now() - tParse0);

    const tMerge0 = performance.now();
    const mergedOrder = mergeParsedFiles(parsedOrders, 'order')!;
    const mergedPayout = mergeParsedFiles(parsedPayouts, 'payout')!;
    const mergedBank = mergeParsedFiles(parsedBanks, 'bank')!;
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
      orderFiles: parsedOrders,
      payoutFiles: parsedPayouts,
      bankFiles: parsedBanks,
      mapping,
      toleranceSatang: 1,
      activeRecipeId: null,
      mappingConfirmed: true,
      updatedAt: Date.now(),
    };

    const tSave0 = performance.now();
    structuredClone(sessionPayload);
    const serializedSession = serialize(sessionPayload);
    const saveIdbSimMs = Math.round(performance.now() - tSave0);

    const serializedResult = serialize(result);
    const memNow = process.memoryUsage();

    return {
      dataset,
      rowsPerSide,
      totalInputRows:
        mergedOrder.rows.length + mergedPayout.rows.length + mergedBank.rows.length,
      rawCsvMb: bytesToMb(generated.totalBytes),
      readFileMs,
      parseMs,
      mergeMs,
      dryRunMs,
      reconcileMs,
      saveIdbSimMs,
      sessionSizeMb: bytesToMb(serializedSession.byteLength),
      resultSizeMb: bytesToMb(serializedResult.byteLength),
      heapDeltaMb: bytesToMb(Math.max(0, memNow.heapUsed - heapStart)),
      rssMb: bytesToMb(memNow.rss),
      status: 'OK',
    };
  } catch (err) {
    const memNow = process.memoryUsage();
    return {
      dataset,
      rowsPerSide,
      totalInputRows: rowsPerSide * 2,
      rawCsvMb: bytesToMb(generated.totalBytes),
      readFileMs: -1,
      parseMs: -1,
      mergeMs: -1,
      dryRunMs: -1,
      reconcileMs: -1,
      saveIdbSimMs: -1,
      sessionSizeMb: -1,
      resultSizeMb: -1,
      heapDeltaMb: bytesToMb(Math.max(0, memNow.heapUsed - heapStart)),
      rssMb: bytesToMb(memNow.rss),
      status: `ERROR: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

function runIsolatedChild(dataset: DatasetKind, rowsPerSide: number): BenchmarkRow {
  const heapCapMb = Number(process.env.PGR_BENCH_HEAP_MB || '2048');
  const timeoutMs = Number(process.env.PGR_BENCH_TIMEOUT_MS || '90000');
  const scriptPath = process.argv[1];

  const child = spawnSync(
    process.execPath,
    [
      `--max-old-space-size=${heapCapMb}`,
      '--expose-gc',
      scriptPath,
      `--single-dataset=${dataset}`,
      `--single-rows=${rowsPerSide}`,
    ],
    {
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: 4 * 1024 * 1024,
    }
  );

  const lines = (child.stdout || '').trim().split('\n');
  const jsonLine = [...lines].reverse().find((l) => l.startsWith('BENCH_JSON:'));
  if (jsonLine) {
    return JSON.parse(jsonLine.slice('BENCH_JSON:'.length)) as BenchmarkRow;
  }

  const stderrSummary = (child.stderr || '')
    .split('\n')
    .filter(Boolean)
    .slice(0, 3)
    .join(' | ');
  const failureReason =
    child.error?.message.includes('ETIMEDOUT') || child.signal === 'SIGTERM'
      ? `TIMEOUT (${Math.round(timeoutMs / 1000)}s limit exceeded — simulates browser long-task/tab freeze)`
      : stderrSummary.includes('heap out of memory') || stderrSummary.includes('Allocation failed')
        ? `OOM CRASH (exceeded ${heapCapMb} MB V8 heap — simulates browser Aw, Snap! tab crash)`
        : `PROCESS_EXIT_${child.status ?? child.signal}: ${stderrSummary || 'Unknown failure'}`;

  return {
    dataset,
    rowsPerSide,
    totalInputRows: rowsPerSide * 2,
    rawCsvMb: -1,
    readFileMs: -1,
    parseMs: -1,
    mergeMs: -1,
    dryRunMs: -1,
    reconcileMs: -1,
    saveIdbSimMs: -1,
    sessionSizeMb: -1,
    resultSizeMb: -1,
    heapDeltaMb: -1,
    rssMb: -1,
    status: failureReason,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const singleDatasetArg = args.find((a) => a.startsWith('--single-dataset='));
  const singleRowsArg = args.find((a) => a.startsWith('--single-rows='));

  if (singleDatasetArg && singleRowsArg) {
    const dataset = singleDatasetArg.split('=')[1] as DatasetKind;
    const rows = Number(singleRowsArg.split('=')[1]);
    const row = await runSingleTier(dataset, rows);
    console.log(`BENCH_JSON:${JSON.stringify(row)}`);
    return;
  }

  const heapCapMb = Number(process.env.PGR_BENCH_HEAP_MB || '2048');
  console.log('=== PGR Reconciliation Scale & Memory Benchmark (Isolated Subprocesses) ===');
  console.log(
    `Runtime: Node ${process.version} (V8 ${process.versions.v8}) | OS: ${os.platform()} ${os.arch()} | Host RAM: ${bytesToMb(os.totalmem())} MB | Per-tier V8 Heap Cap: ${heapCapMb} MB`
  );
  console.log(
    'Note: IndexedDB persistence in Node is simulated via V8 structuredClone + v8.serialize payload bytes (browser IndexedDB adds disk transaction commit time & quota checks).\n'
  );

  const datasets: DatasetKind[] = ['synthetic', 'seller-schema-mock'];
  const tiers = [10_000, 50_000, 100_000, 200_000];

  for (const dataset of datasets) {
    console.log(`\n--- Dataset: ${dataset.toUpperCase()} ---`);
    for (const tier of tiers) {
      const row = runIsolatedChild(dataset, tier);
      console.log(
        `[${row.rowsPerSide.toLocaleString('en-US')} rows/side | total ${row.totalInputRows.toLocaleString('en-US')} | CSV ${row.rawCsvMb} MB] => ` +
          `read=${row.readFileMs}ms parse=${row.parseMs}ms merge=${row.mergeMs}ms dryRun=${row.dryRunMs}ms reconcile=${row.reconcileMs}ms ` +
          `saveIdbSim=${row.saveIdbSimMs}ms | sessionSize=${row.sessionSizeMb}MB resultSize=${row.resultSizeMb}MB ` +
          `heapDelta=${row.heapDeltaMb}MB rss=${row.rssMb}MB | ${row.status}`
      );
    }
  }
}

void main();
