// Self-contained animated GIF encoder: median-cut global palette + GIF-flavoured LZW.

interface Entry {
  key: number;
  n: number;
  r: number;
  g: number;
  b: number;
}

export function buildPalette(frames: Uint8ClampedArray[]): { palette: Uint8Array; lookup: Int16Array } {
  const hist = new Map<number, number>();
  for (const px of frames) {
    for (let i = 0; i < px.length; i += 4 * 3) {
      const k = ((px[i] >> 3) << 10) | ((px[i + 1] >> 3) << 5) | (px[i + 2] >> 3);
      hist.set(k, (hist.get(k) ?? 0) + 1);
    }
  }
  const entries: Entry[] = [];
  hist.forEach((n, key) => entries.push({ key, n, r: ((key >> 10) & 31) << 3 | 4, g: ((key >> 5) & 31) << 3 | 4, b: (key & 31) << 3 | 4 }));
  let boxes: Entry[][] = [entries];
  while (boxes.length < 256) {
    let bi = -1;
    let best = 0;
    boxes.forEach((b, i) => {
      if (b.length < 2) return;
      const w = b.reduce((a, e) => a + e.n, 0);
      if (w > best) {
        best = w;
        bi = i;
      }
    });
    if (bi < 0) break;
    const box = boxes[bi];
    const range = (f: (e: Entry) => number) => {
      let lo = 255;
      let hi = 0;
      for (const e of box) {
        lo = Math.min(lo, f(e));
        hi = Math.max(hi, f(e));
      }
      return hi - lo;
    };
    const rr = range((e) => e.r);
    const gr = range((e) => e.g);
    const br = range((e) => e.b);
    const ch: "r" | "g" | "b" = rr >= gr && rr >= br ? "r" : gr >= br ? "g" : "b";
    box.sort((a, b) => a[ch] - b[ch]);
    const total = box.reduce((a, e) => a + e.n, 0);
    let acc = 0;
    let split = 1;
    for (let i = 0; i < box.length; i++) {
      acc += box[i].n;
      if (acc >= total / 2) {
        split = Math.max(1, Math.min(box.length - 1, i + 1));
        break;
      }
    }
    boxes = [...boxes.slice(0, bi), box.slice(0, split), box.slice(split), ...boxes.slice(bi + 1)];
  }
  const palette = new Uint8Array(256 * 3);
  boxes.forEach((b, i) => {
    let n = 0, r = 0, g = 0, bl = 0;
    for (const e of b) {
      n += e.n;
      r += e.r * e.n;
      g += e.g * e.n;
      bl += e.b * e.n;
    }
    n = n || 1;
    palette[i * 3] = Math.round(r / n);
    palette[i * 3 + 1] = Math.round(g / n);
    palette[i * 3 + 2] = Math.round(bl / n);
  });
  return { palette, lookup: new Int16Array(32768).fill(-1) };
}

function nearest(palette: Uint8Array, count: number, r: number, g: number, b: number): number {
  let best = 0;
  let bd = Infinity;
  for (let i = 0; i < count; i++) {
    const dr = palette[i * 3] - r;
    const dg = palette[i * 3 + 1] - g;
    const db = palette[i * 3 + 2] - b;
    const d = dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11;
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  return best;
}

function lzw(indices: Uint8Array, minCode: number): number[] {
  const out: number[] = [];
  const clear = 1 << minCode;
  const eoi = clear + 1;
  let codeLen = minCode + 1;
  let next = eoi + 1;
  let table = new Map<number, number>();
  let cur = 0;
  let shift = 0;
  const emit = (code: number) => {
    cur |= code << shift;
    shift += codeLen;
    while (shift >= 8) {
      out.push(cur & 255);
      cur >>>= 8;
      shift -= 8;
    }
  };
  emit(clear);
  let ib = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (ib << 8) | k;
    const found = table.get(key);
    if (found === undefined) {
      emit(ib);
      if (next === 4096) {
        emit(clear);
        next = eoi + 1;
        codeLen = minCode + 1;
        table = new Map();
      } else {
        if (next >= 1 << codeLen) codeLen++;
        table.set(key, next++);
      }
      ib = k;
    } else ib = found;
  }
  emit(ib);
  emit(eoi);
  if (shift > 0) out.push(cur & 255);
  return out;
}

export function encodeGif(frames: Uint8ClampedArray[], w: number, h: number, delayCs: number, loops = 0): Blob {
  const { palette, lookup } = buildPalette(frames);
  const bytes: number[] = [];
  const w16 = (v: number) => bytes.push(v & 255, (v >> 8) & 255);
  bytes.push(...[..."GIF89a"].map((c) => c.charCodeAt(0)));
  w16(w);
  w16(h);
  bytes.push(0xf7, 0, 0);
  for (let i = 0; i < 768; i++) bytes.push(palette[i]);
  bytes.push(0x21, 0xff, 0x0b, ...[..."NETSCAPE2.0"].map((c) => c.charCodeAt(0)), 3, 1);
  w16(loops);
  bytes.push(0);
  for (const px of frames) {
    bytes.push(0x21, 0xf9, 4, 0x04);
    w16(Math.max(2, Math.round(delayCs)));
    bytes.push(0, 0);
    bytes.push(0x2c);
    w16(0);
    w16(0);
    w16(w);
    w16(h);
    bytes.push(0, 8);
    const idx = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < idx.length; i++, p += 4) {
      const r = px[p], g = px[p + 1], b = px[p + 2];
      const k = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      let v = lookup[k];
      if (v < 0) {
        v = nearest(palette, 256, r, g, b);
        lookup[k] = v;
      }
      idx[i] = v;
    }
    const data = lzw(idx, 8);
    for (let i = 0; i < data.length; i += 255) {
      const chunk = data.slice(i, i + 255);
      bytes.push(chunk.length, ...chunk);
    }
    bytes.push(0);
  }
  bytes.push(0x3b);
  return new Blob([new Uint8Array(bytes)], { type: "image/gif" });
}
