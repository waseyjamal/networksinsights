// The compound file that a .msg is ([MS-CFB]): a small file system of storages and streams in one
// file. Every chain is followed at most once per sector, so a file that loops or lies about its size
// ends with an error and never with a hang. Pure.

import { EmailProblem } from "./email";

export interface CfbEntry {
  name: string;
  /** A storage holds other entries; a stream holds bytes. */
  isStorage: boolean;
  children(): CfbEntry[];
  bytes(): Uint8Array<ArrayBuffer>;
}

const MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
/** Sector numbers from here on are marks, not sectors. */
const LAST = 0xfffffffa;
const NONE = 0xffffffff;

export const isCfb = (bytes: Uint8Array) => MAGIC.every((byte, index) => bytes[index] === byte);

export function openCfb(file: Uint8Array): CfbEntry {
  const damaged = () => new EmailProblem("damaged");
  if (!isCfb(file) || file.length < 512) throw damaged();
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  const sectorShift = u16(30);
  const miniShift = u16(32);
  if ((sectorShift !== 9 && sectorShift !== 12) || miniShift !== 6) throw damaged();
  const size = 1 << sectorShift;
  const miniSize = 1 << miniShift;
  const cutoff = u32(56) || 4096;
  const sectors = Math.ceil(file.length / size);
  const place = (sector: number) => (sector + 1) * size;
  const inside = (sector: number) => sector < LAST && place(sector) < file.length;

  // Where the table of sectors is: 109 places in the header, then a chain of more.
  const tables: number[] = [];
  for (let index = 0; index < 109; index++) {
    const sector = u32(76 + index * 4);
    if (sector < LAST) tables.push(sector);
  }
  let more = u32(68);
  for (let guard = 0; inside(more) && guard < sectors; guard++) {
    const at = place(more);
    if (at + size > file.length) throw damaged();
    for (let index = 0; index < size / 4 - 1; index++) {
      const sector = u32(at + index * 4);
      if (sector < LAST) tables.push(sector);
    }
    more = u32(at + size - 4);
  }
  if (tables.length > sectors) throw damaged();
  const fat = new Uint32Array((tables.length * size) / 4).fill(NONE);
  tables.forEach((sector, index) => {
    const at = place(sector);
    if (at + size > file.length) return;
    for (let entry = 0; entry < size / 4; entry++)
      fat[(index * size) / 4 + entry] = u32(at + entry * 4);
  });

  /** The sectors of a chain, in order. */
  const chain = (first: number, table: Uint32Array, most: number): number[] => {
    const found: number[] = [];
    for (let sector = first; sector < LAST; sector = table[sector] ?? NONE) {
      if (found.length >= most) throw damaged();
      found.push(sector);
    }
    return found;
  };
  const readChain = (first: number, length: number | null): Uint8Array<ArrayBuffer> => {
    const list = chain(first, fat, sectors + 1);
    const total = length === null ? list.length * size : Math.min(length, list.length * size);
    const out = new Uint8Array(total);
    list.forEach((sector, index) => {
      const at = place(sector);
      const from = index * size;
      if (from < total)
        out.set(file.subarray(at, Math.min(file.length, at + Math.min(size, total - from))), from);
    });
    return out;
  };

  const directory = readChain(u32(48), null);
  const folder = new DataView(directory.buffer);
  const miniBytes = readChain(u32(60), null);
  const miniFat = new Uint32Array(Math.floor(miniBytes.length / 4));
  const miniView = new DataView(miniBytes.buffer);
  for (let index = 0; index < miniFat.length; index++)
    miniFat[index] = miniView.getUint32(index * 4, true);

  const count = Math.floor(directory.length / 128);
  if (count === 0) throw damaged();
  const at = (index: number) => index * 128;
  const nameOf = (index: number) => {
    const length = Math.min(64, folder.getUint16(at(index) + 64, true));
    let name = "";
    for (let step = 0; step + 2 < length; step += 2)
      name += String.fromCharCode(folder.getUint16(at(index) + step, true));
    return name;
  };
  let mini: Uint8Array | null = null;
  const miniStream = () => {
    mini ??= readChain(folder.getUint32(116, true), folder.getUint32(120, true));
    return mini;
  };

  const entry = (index: number): CfbEntry => {
    const type = directory[at(index) + 66];
    return {
      name: nameOf(index),
      isStorage: type === 1 || type === 5,
      children() {
        const found: CfbEntry[] = [];
        const seen = new Set<number>();
        const waiting = [folder.getUint32(at(index) + 76, true)];
        while (waiting.length > 0) {
          const next = waiting.pop() ?? NONE;
          if (next >= count || seen.has(next)) continue;
          seen.add(next);
          found.push(entry(next));
          waiting.push(
            folder.getUint32(at(next) + 68, true),
            folder.getUint32(at(next) + 72, true),
          );
        }
        return found;
      },
      bytes() {
        const first = folder.getUint32(at(index) + 116, true);
        const length = folder.getUint32(at(index) + 120, true);
        if (length === 0) return new Uint8Array(0);
        if (length >= cutoff) return readChain(first, length);
        const source = miniStream();
        const list = chain(first, miniFat, miniFat.length + 1);
        const out = new Uint8Array(Math.min(length, list.length * miniSize));
        list.forEach((sector, step) => {
          const from = step * miniSize;
          if (from >= out.length) return;
          out.set(
            source.subarray(
              sector * miniSize,
              sector * miniSize + Math.min(miniSize, out.length - from),
            ),
            from,
          );
        });
        return out;
      },
    };
  };
  return entry(0);
}
