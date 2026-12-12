// Synthetic MP4/QuickTime boxes for scrubVideoMetadata tests.
export const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

type Options = { wide?: boolean; toEnd?: boolean };

// wide: 64-bit size (size field 1); toEnd: size field 0 (box runs to the end of its parent).
export function box(type: string, payload: Uint8Array = new Uint8Array(0), options: Options = {}) {
  const header = options.wide ? 16 : 8;
  const out = new Uint8Array(header + payload.length);
  const view = new DataView(out.buffer);
  const total = out.length;
  if (options.wide) {
    view.setUint32(0, 1);
    view.setUint32(12, total);
  } else {
    view.setUint32(0, options.toEnd ? 0 : total);
  }
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(payload, header);
  return out;
}

export const filled = (length: number, value: number) => new Uint8Array(length).fill(value);

// Names and offsets of the boxes directly inside [start, end).
export function boxes(data: Uint8Array, start = 0, end = data.length) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const found: { name: string; at: number; size: number; header: number }[] = [];
  let at = start;
  while (at + 8 <= end) {
    let size = view.getUint32(at);
    let header = 8;
    if (size === 1) {
      size = view.getUint32(at + 12);
      header = 16;
    } else if (size === 0) {
      size = end - at;
    }
    found.push({ name: String.fromCharCode(...data.subarray(at + 4, at + 8)), at, size, header });
    at += size;
  }
  return found;
}
