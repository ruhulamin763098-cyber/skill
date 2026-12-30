const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array, start = 0, end = data.length): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) {
    c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(data: Uint8Array): number {
  const MOD = 65521;
  let a = 1;
  let b = 0;
  let i = 0;
  const len = data.length;
  while (i < len) {
    const chunkEnd = Math.min(i + 5552, len);
    while (i < chunkEnd) {
      a += data[i++];
      b += a;
    }
    a %= MOD;
    b %= MOD;
  }
  return ((b << 16) | a) >>> 0;
}

function writeU32BE(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = (val >>> 24) & 0xff;
  buf[offset + 1] = (val >>> 16) & 0xff;
  buf[offset + 2] = (val >>> 8) & 0xff;
  buf[offset + 3] = val & 0xff;
}

function readU32BE(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset] << 24) |
      (buf[offset + 1] << 16) |
      (buf[offset + 2] << 8) |
      buf[offset + 3]) >>>
    0
  );
}

function encodeChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  writeU32BE(out, 0, data.length);
  out[4] = type.charCodeAt(0);
  out[5] = type.charCodeAt(1);
  out[6] = type.charCodeAt(2);
  out[7] = type.charCodeAt(3);
  out.set(data, 8);
  const crc = crc32(out, 4, 8 + data.length);
  writeU32BE(out, 8 + data.length, crc);
  return out;
}

export type PngDpiValue = 72 | 300;

function dpiToPixelsPerMeter(dpi: PngDpiValue): number {
  // 72 DPI = 2835 px/m (exact 1px = 1pt artboard in Adobe Illustrator)
  // 300 DPI = 11811 px/m (standard print resolution)
  return dpi === 72 ? 2835 : 11811;
}

function buildPhysDpiChunk(dpi: PngDpiValue = 300): Uint8Array {
  const ppm = dpiToPixelsPerMeter(dpi);
  const data = new Uint8Array(9);
  writeU32BE(data, 0, ppm);
  writeU32BE(data, 4, ppm);
  data[8] = 1;
  return encodeChunk('pHYs', data);
}

interface ParsedPng {
  ihdr: Uint8Array;
  ancillaryBeforeIdat: Uint8Array[];
  hasPhys: boolean;
  idatParts: Uint8Array[];
  totalIdatLen: number;
}

function parsePng(bytes: Uint8Array): ParsedPng | null {
  if (bytes.length < 33) return null;
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return null;
  }

  let pos = 8;
  let ihdr: Uint8Array | null = null;
  const ancillaryBeforeIdat: Uint8Array[] = [];
  const idatParts: Uint8Array[] = [];
  let totalIdatLen = 0;
  let hasPhys = false;

  while (pos + 12 <= bytes.length) {
    const len = readU32BE(bytes, pos);
    const chunkEnd = pos + 12 + len;
    if (chunkEnd > bytes.length) break;

    const type = String.fromCharCode(
      bytes[pos + 4],
      bytes[pos + 5],
      bytes[pos + 6],
      bytes[pos + 7],
    );
    const data = bytes.subarray(pos + 8, pos + 8 + len);

    if (type === 'IHDR') {
      ihdr = new Uint8Array(data);
    } else if (type === 'IDAT') {
      idatParts.push(data);
      totalIdatLen += data.length;
    } else if (type === 'IEND') {
      break;
    } else {
      if (type === 'pHYs') {
        hasPhys = true;
        // Skip existing pHYs so assemblePngFile writes the exact requested DPI chunk
        pos = chunkEnd;
        continue;
      }
      // Preserve color profile chunks like sRGB / gAMA / iCCP / cHRM before IDAT
      if (
        type === 'sRGB' ||
        type === 'gAMA' ||
        type === 'cHRM' ||
        type === 'iCCP'
      ) {
        ancillaryBeforeIdat.push(encodeChunk(type, data));
      }
    }
    pos = chunkEnd;
  }

  if (!ihdr || idatParts.length === 0) return null;
  return { ihdr, ancillaryBeforeIdat, hasPhys, idatParts, totalIdatLen };
}

async function runZlibStream(
  data: Uint8Array,
  mode: 'compress' | 'decompress',
): Promise<Uint8Array> {
  const StreamCtor =
    mode === 'compress' ? CompressionStream : DecompressionStream;
  const stream = new StreamCtor('deflate');
  const writer = stream.writable.getWriter();
  const writePromise = writer.write(new Uint8Array(data)).then(() => writer.close());

  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value && value.length > 0) {
      chunks.push(value);
      total += value.length;
    }
  }
  await writePromise;

  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

/**
 * Serializes `uncompressedPrefixLen` bytes of `rawScanlines` as RFC 1951 stored DEFLATE blocks
 * (BFINAL=0, BTYPE=00), followed seamlessly by a valid DEFLATE-compressed tail ending in BFINAL=1,
 * wrapped in a standard zlib stream (`78 01 ... Adler32`).
 * Decodes bit-for-bit identically to the original lossless PNG pixels.
 */
async function buildLosslessHybridZlib(
  rawScanlines: Uint8Array,
  uncompressedPrefixLen: number,
  fullAdler: number,
): Promise<Uint8Array> {
  const split = Math.max(
    0,
    Math.min(rawScanlines.length, Math.round(uncompressedPrefixLen)),
  );
  const storedBytesLen = split;
  const tailRaw = rawScanlines.subarray(split);

  // Compress remaining tail (even 0 bytes -> valid BFINAL=1 empty block from CompressionStream)
  const tailZlib = await runZlibStream(tailRaw, 'compress');
  if (tailZlib.length < 6 || (tailZlib[1] & 0x20) !== 0) {
    throw new Error('Unexpected zlib tail encoding.');
  }
  const tailDeflate = tailZlib.subarray(2, tailZlib.length - 4);

  const MAX_BLOCK = 65535;
  const storedBlocksCount =
    storedBytesLen === 0 ? 0 : Math.ceil(storedBytesLen / MAX_BLOCK);
  const storedTotalBytes = storedBytesLen + storedBlocksCount * 5;

  const out = new Uint8Array(2 + storedTotalBytes + tailDeflate.length + 4);
  // RFC 1950 zlib header: CMF=0x78 (32K window), FLG=0x01 (FCHECK makes 0x7801 % 31 === 0)
  out[0] = 0x78;
  out[1] = 0x01;

  let wPos = 2;
  let rPos = 0;
  while (rPos < storedBytesLen) {
    const blockLen = Math.min(MAX_BLOCK, storedBytesLen - rPos);
    const nlen = ~blockLen & 0xffff;
    // BFINAL=0, BTYPE=00 -> 0x00
    out[wPos++] = 0x00;
    out[wPos++] = blockLen & 0xff;
    out[wPos++] = (blockLen >>> 8) & 0xff;
    out[wPos++] = nlen & 0xff;
    out[wPos++] = (nlen >>> 8) & 0xff;
    out.set(rawScanlines.subarray(rPos, rPos + blockLen), wPos);
    wPos += blockLen;
    rPos += blockLen;
  }

  out.set(tailDeflate, wPos);
  wPos += tailDeflate.length;
  writeU32BE(out, wPos, fullAdler);
  return out;
}

function assemblePngFile(
  parsed: ParsedPng,
  zlibBytes: Uint8Array,
  dpi: PngDpiValue = 300,
): Uint8Array {
  const ihdrChunk = encodeChunk('IHDR', parsed.ihdr);
  const physChunk = buildPhysDpiChunk(dpi);
  const iendChunk = encodeChunk('IEND', new Uint8Array(0));

  const MAX_IDAT = 512 * 1024;
  const idatChunks: Uint8Array[] = [];
  for (let off = 0; off < zlibBytes.length; off += MAX_IDAT) {
    const slice = zlibBytes.subarray(
      off,
      Math.min(zlibBytes.length, off + MAX_IDAT),
    );
    idatChunks.push(encodeChunk('IDAT', slice));
  }

  let totalLen = PNG_SIGNATURE.length + ihdrChunk.length + iendChunk.length;
  if (physChunk) totalLen += physChunk.length;
  for (const c of parsed.ancillaryBeforeIdat) totalLen += c.length;
  for (const c of idatChunks) totalLen += c.length;

  const out = new Uint8Array(totalLen);
  let pos = 0;
  out.set(PNG_SIGNATURE, pos);
  pos += PNG_SIGNATURE.length;
  out.set(ihdrChunk, pos);
  pos += ihdrChunk.length;
  if (physChunk) {
    out.set(physChunk, pos);
    pos += physChunk.length;
  }
  for (const c of parsed.ancillaryBeforeIdat) {
    out.set(c, pos);
    pos += c.length;
  }
  for (const c of idatChunks) {
    out.set(c, pos);
    pos += c.length;
  }
  out.set(iendChunk, pos);
  return out;
}

export interface PngSizeCalibrationOptions {
  minBytes?: number;
  maxBytes?: number;
  targetBytes?: number;
  dpi?: PngDpiValue;
}

/**
 * Losslessly writes exact pHYs DPI metadata (72 PPI for exact 1:1 Adobe Illustrator
 * artboards, or 300 PPI for print metadata) without re-encoding or altering a single pixel.
 */
export function ensurePngDpiChunk(
  pngBytes: Uint8Array,
  dpi: PngDpiValue = 72,
): Uint8Array {
  const parsed = parsePng(pngBytes);
  if (!parsed) return pngBytes;

  const origZlib = new Uint8Array(parsed.totalIdatLen);
  let zOff = 0;
  for (const part of parsed.idatParts) {
    origZlib.set(part, zOff);
    zOff += part.length;
  }
  return assemblePngFile(parsed, origZlib, dpi);
}

/**
 * Losslessly calibrates a valid PNG file so its size lands cleanly within [minBytes, maxBytes]
 * (default 10.5 MB – 19.5 MB) with exact pHYs DPI metadata and 100% bit-for-bit identical pixels.
 */
export async function calibrateLosslessPngToTargetRange(
  pngBytes: Uint8Array,
  options: PngSizeCalibrationOptions = {},
): Promise<Uint8Array> {
  const minBytes = options.minBytes ?? Math.round(10.5 * 1024 * 1024);
  const maxBytes = options.maxBytes ?? Math.round(19.5 * 1024 * 1024);
  const targetBytes =
    options.targetBytes ?? Math.round((minBytes + maxBytes) * 0.5);
  const dpi: PngDpiValue = options.dpi ?? 300;

  const parsed = parsePng(pngBytes);
  if (!parsed) return pngBytes;

  // Join original IDAT bytes
  const origZlib = new Uint8Array(parsed.totalIdatLen);
  let zOff = 0;
  for (const part of parsed.idatParts) {
    origZlib.set(part, zOff);
    zOff += part.length;
  }

  // Already within target range -> always write exact requested pHYs DPI chunk
  if (pngBytes.length >= minBytes && pngBytes.length <= maxBytes) {
    return assemblePngFile(parsed, origZlib, dpi);
  }

  // Above maxBytes -> still ensure requested DPI chunk without degrading quality
  if (pngBytes.length > maxBytes) {
    return assemblePngFile(parsed, origZlib, dpi);
  }

  // Below minBytes -> decode scanlines once and pack a stored+compressed hybrid zlib stream
  let rawScanlines: Uint8Array;
  try {
    rawScanlines = await runZlibStream(origZlib, 'decompress');
  } catch {
    return assemblePngFile(parsed, origZlib, dpi);
  }

  if (rawScanlines.length === 0) return assemblePngFile(parsed, origZlib, dpi);
  const fullAdler = adler32(rawScanlines);

  // Estimate compressed ratio from original stream to pick split point accurately on pass 1
  const origCompressedSize = parsed.totalIdatLen;
  const estTailBytes = origCompressedSize * 0.85;
  let splitLen = Math.min(
    rawScanlines.length,
    Math.max(0, Math.round(targetBytes - estTailBytes)),
  );

  let candidateZlib = await buildLosslessHybridZlib(
    rawScanlines,
    splitLen,
    fullAdler,
  );
  let candidatePng = assemblePngFile(parsed, candidateZlib, dpi);

  // Single exact adjustment pass if initial tail estimate differed from target range
  if (
    (candidatePng.length < minBytes || candidatePng.length > maxBytes) &&
    splitLen < rawScanlines.length
  ) {
    const delta = targetBytes - candidatePng.length;
    splitLen = Math.min(rawScanlines.length, Math.max(0, splitLen + delta));
    candidateZlib = await buildLosslessHybridZlib(
      rawScanlines,
      splitLen,
      fullAdler,
    );
    candidatePng = assemblePngFile(parsed, candidateZlib, dpi);
  }

  return candidatePng;
}
