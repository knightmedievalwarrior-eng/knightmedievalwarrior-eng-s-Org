/**
 * Lightweight browser & Node compatible PKZIP (STORE, method 0, UTF-8 flag) builder.
 * Zero external dependencies; ideal for exporting scoped CSV/TXT evidence bundles locally.
 */

export interface ZipEntryInput {
  name: string;
  content: string | Uint8Array;
  modifiedAt?: Date;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC32_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosTimeDate(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, date.getFullYear());
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);

  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

function writeUint16LE(view: DataView, offset: number, val: number) {
  view.setUint16(offset, val & 0xffff, true);
}

function writeUint32LE(view: DataView, offset: number, val: number) {
  view.setUint32(offset, val >>> 0, true);
}

export function buildZipArchive(entries: ZipEntryInput[]): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const cleanName = entry.name.replace(/^\/+/, '');
    const nameBytes = encoder.encode(cleanName);
    const dataBytes =
      typeof entry.content === 'string'
        ? encoder.encode(entry.content)
        : entry.content;
    const crc = computeCrc32(dataBytes);
    const { dosTime, dosDate } = toDosTimeDate(entry.modifiedAt ?? new Date());

    // Local File Header (30 bytes + filename)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lhView = new DataView(localHeader.buffer);
    writeUint32LE(lhView, 0, 0x04034b50); // Signature
    writeUint16LE(lhView, 4, 20); // Version needed (2.0)
    writeUint16LE(lhView, 6, 0x0800); // General purpose flag: UTF-8 filenames
    writeUint16LE(lhView, 8, 0); // Compression method: 0 (STORE)
    writeUint16LE(lhView, 10, dosTime);
    writeUint16LE(lhView, 12, dosDate);
    writeUint32LE(lhView, 14, crc);
    writeUint32LE(lhView, 18, dataBytes.length); // Compressed size
    writeUint32LE(lhView, 22, dataBytes.length); // Uncompressed size
    writeUint16LE(lhView, 26, nameBytes.length);
    writeUint16LE(lhView, 28, 0); // Extra field length
    localHeader.set(nameBytes, 30);

    // Central Directory Header (46 bytes + filename)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cdView = new DataView(centralHeader.buffer);
    writeUint32LE(cdView, 0, 0x02014b50); // Signature
    writeUint16LE(cdView, 4, 20); // Version made by
    writeUint16LE(cdView, 6, 20); // Version needed
    writeUint16LE(cdView, 8, 0x0800); // UTF-8 flag
    writeUint16LE(cdView, 10, 0); // Method: STORE
    writeUint16LE(cdView, 12, dosTime);
    writeUint16LE(cdView, 14, dosDate);
    writeUint32LE(cdView, 16, crc);
    writeUint32LE(cdView, 20, dataBytes.length);
    writeUint32LE(cdView, 24, dataBytes.length);
    writeUint16LE(cdView, 28, nameBytes.length);
    writeUint16LE(cdView, 30, 0); // Extra len
    writeUint16LE(cdView, 32, 0); // Comment len
    writeUint16LE(cdView, 34, 0); // Disk number start
    writeUint16LE(cdView, 36, 0); // Internal file attributes
    writeUint32LE(cdView, 38, 0); // External file attributes
    writeUint32LE(cdView, 42, offset); // Relative offset of local header
    centralHeader.set(nameBytes, 46);

    localParts.push(localHeader, dataBytes);
    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  const centralDirOffset = offset;
  let centralDirSize = 0;
  for (const part of centralParts) {
    centralDirSize += part.length;
  }

  // End of Central Directory Record (22 bytes)
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  writeUint32LE(eocdView, 0, 0x06054b50); // Signature
  writeUint16LE(eocdView, 4, 0); // Disk number
  writeUint16LE(eocdView, 6, 0); // Start disk
  writeUint16LE(eocdView, 8, entries.length);
  writeUint16LE(eocdView, 10, entries.length);
  writeUint32LE(eocdView, 12, centralDirSize);
  writeUint32LE(eocdView, 16, centralDirOffset);
  writeUint16LE(eocdView, 20, 0); // Comment length

  const totalSize = centralDirOffset + centralDirSize + eocd.length;
  const buffer = new ArrayBuffer(totalSize);
  const output = new Uint8Array(buffer);

  let cursor = 0;
  for (const part of localParts) {
    output.set(part, cursor);
    cursor += part.length;
  }
  for (const part of centralParts) {
    output.set(part, cursor);
    cursor += part.length;
  }
  output.set(eocd, cursor);

  return output;
}

export function createZipBlob(entries: ZipEntryInput[]): Blob {
  const bytes = buildZipArchive(entries);
  return new Blob([bytes], { type: 'application/zip' });
}
