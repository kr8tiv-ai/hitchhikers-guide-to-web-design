/**
 * Local PNG decode and encode with node:zlib.
 * Pixel checks stay offline and need no native image library.
 */

import { deflateSync, inflateSync } from "node:zlib";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = (c & 1) === 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}

export interface RgbImage {
  width: number;
  height: number;
  channels: number;
  pixels: Buffer;
}

function crc32(bytes: Buffer): number {
  let c = 0xffffffff;
  for (let index = 0; index < bytes.length; index += 1) {
    const byte = bytes[index] ?? 0;
    const mixed = CRC_TABLE[(c ^ byte) & 0xff] ?? 0;
    c = (mixed ^ (c >>> 8)) >>> 0;
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([length, typeBuf, data, crc]);
}

function channelsFor(color: number | undefined): number {
  if (color === 0) return 1;
  if (color === 2) return 3;
  if (color === 4) return 2;
  if (color === 6) return 4;
  return 0;
}

function colorTypeFor(channels: number): number {
  if (channels === 1) return 0;
  if (channels === 3) return 2;
  if (channels === 2) return 4;
  if (channels === 4) return 6;
  throw new Error("Cannot encode this channel count.");
}

function paeth(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft;
  const leftDelta = Math.abs(estimate - left);
  const upDelta = Math.abs(estimate - up);
  const diagonal = Math.abs(estimate - upLeft);
  if (leftDelta <= upDelta && leftDelta <= diagonal) return left;
  if (upDelta <= diagonal) return up;
  return upLeft;
}

function unfilter(data: Buffer, height: number, stride: number, channels: number): Buffer {
  const out = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y += 1) {
    const filter = data[y * (stride + 1)];
    const rowStart = y * (stride + 1) + 1;
    const outStart = y * stride;
    const prevStart = (y - 1) * stride;
    for (let x = 0; x < stride; x += 1) {
      const filtered = data[rowStart + x] ?? 0;
      const left = x >= channels ? (out[outStart + x - channels] ?? 0) : 0;
      const up = y > 0 ? (out[prevStart + x] ?? 0) : 0;
      const upLeft = y > 0 && x >= channels ? (out[prevStart + x - channels] ?? 0) : 0;
      let value = filtered;
      if (filter === 1) value = (filtered + left) & 255;
      else if (filter === 2) value = (filtered + up) & 255;
      else if (filter === 3) value = (filtered + Math.floor((left + up) / 2)) & 255;
      else if (filter === 4) value = (filtered + paeth(left, up, upLeft)) & 255;
      else if (filter !== 0) throw new Error("PNG filter is not supported.");
      out[outStart + x] = value;
    }
  }
  return out;
}

export function decodePng(bytes: Buffer): RgbImage {
  if (bytes.length < 8 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error("PNG signature is missing.");
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  let sawHeader = false;
  const idat: Buffer[] = [];
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString("ascii", offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    const crcEnd = dataEnd + 4;
    if (dataEnd < dataStart || crcEnd > bytes.length) throw new Error("PNG chunk is truncated.");
    const data = bytes.subarray(dataStart, dataEnd);
    const expected = crc32(Buffer.concat([Buffer.from(type, "ascii"), data]));
    const actual = bytes.readUInt32BE(dataEnd);
    if (expected !== actual) throw new Error(`PNG ${type} checksum failed.`);
    if (type === "IHDR") {
      if (length < 13) throw new Error("PNG header is short.");
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      const depth = data[8];
      const color = data[9];
      if (depth !== 8 || data[10] !== 0 || data[11] !== 0 || data[12] !== 0) {
        throw new Error("PNG bit depth, compression, or interlace is not supported.");
      }
      channels = channelsFor(color);
      if (channels === 0 || width < 1 || height < 1) throw new Error("PNG color type or size is not supported.");
      sawHeader = true;
    } else if (type === "IDAT") {
      idat.push(Buffer.from(data));
    } else if (type === "IEND") {
      break;
    }
    offset = crcEnd;
  }
  if (!sawHeader || idat.length === 0) throw new Error("PNG is missing image data.");
  const inflated = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  if (inflated.length < height * (stride + 1)) throw new Error("PNG pixel data is short.");
  return { width, height, channels, pixels: unfilter(inflated, height, stride, channels) };
}

export function encodePng(image: RgbImage): Buffer {
  const stride = image.width * image.channels;
  const raw = Buffer.alloc((stride + 1) * image.height);
  for (let y = 0; y < image.height; y += 1) {
    const dest = y * (stride + 1);
    raw[dest] = 0;
    image.pixels.copy(raw, dest + 1, y * stride, (y + 1) * stride);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(image.width, 0);
  header.writeUInt32BE(image.height, 4);
  header[8] = 8;
  header[9] = colorTypeFor(image.channels);
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

export function pixelRgb(image: RgbImage, x: number, y: number): [number, number, number] {
  const channels = image.channels;
  const index = (y * image.width + x) * channels;
  if (channels === 1 || channels === 2) {
    const gray = image.pixels[index] ?? 0;
    return [gray, gray, gray];
  }
  return [image.pixels[index] ?? 0, image.pixels[index + 1] ?? 0, image.pixels[index + 2] ?? 0];
}

export function lumaAt(image: RgbImage, x: number, y: number): number {
  const [r, g, b] = pixelRgb(image, x, y);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

export function meanLuma(image: RgbImage): number {
  let sum = 0;
  const count = image.width * image.height;
  if (count === 0) return 0;
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) sum += lumaAt(image, x, y);
  }
  return sum / count;
}

export function meanAbsDiff(left: RgbImage, right: RgbImage): number {
  const width = Math.min(left.width, right.width);
  const height = Math.min(left.height, right.height);
  if (width === 0 || height === 0) return 1;
  let sum = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const a = pixelRgb(left, x, y);
      const b = pixelRgb(right, x, y);
      sum += Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
    }
  }
  return sum / (width * height * 3 * 255);
}

export function drawBoxes(
  image: RgbImage,
  boxes: readonly { x: number; y: number; w: number; h: number }[],
): RgbImage {
  const pixels = Buffer.alloc(image.width * image.height * 3);
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const [r, g, b] = pixelRgb(image, x, y);
      const dest = (y * image.width + x) * 3;
      pixels[dest] = r;
      pixels[dest + 1] = g;
      pixels[dest + 2] = b;
    }
  }
  const paint = (x: number, y: number): void => {
    if (x < 0 || y < 0 || x >= image.width || y >= image.height) return;
    const dest = (y * image.width + x) * 3;
    pixels[dest] = 220;
    pixels[dest + 1] = 32;
    pixels[dest + 2] = 32;
  };
  for (const box of boxes) {
    const x0 = Math.max(0, Math.floor(box.x));
    const y0 = Math.max(0, Math.floor(box.y));
    const x1 = Math.min(image.width - 1, Math.floor(box.x + box.w));
    const y1 = Math.min(image.height - 1, Math.floor(box.y + box.h));
    for (let x = x0; x <= x1; x += 1) {
      paint(x, y0);
      paint(x, y1);
    }
    for (let y = y0; y <= y1; y += 1) {
      paint(x0, y);
      paint(x1, y);
    }
  }
  return { width: image.width, height: image.height, channels: 3, pixels };
}
