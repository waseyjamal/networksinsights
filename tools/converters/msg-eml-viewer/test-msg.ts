// Test files only: writes Outlook .msg files, so no email of a real person is kept in this repository.
// The unit tests and the end-to-end tests use it; the tool never does.

/** A folder of a compound file: streams of bytes and folders by name. */
export interface Folder {
  [name: string]: Uint8Array | Folder;
}

const SECTOR = 512;
const MINI = 64;
const END = 0xfffffffe;
const FREE = 0xffffffff;

/** A compound file, version 3 ([MS-CFB]). Entries of a folder hang in one line, which readers accept. */
export function writeCfb(root: Folder): Uint8Array<ArrayBuffer> {
  interface Entry {
    name: string;
    type: number;
    right: number;
    child: number;
    start: number;
    size: number;
  }
  const entries: Entry[] = [];
  const sectors: Uint8Array[] = [];
  const fat: number[] = [];
  const mini: number[] = [];
  const miniFat: number[] = [];
  const store = (bytes: Uint8Array): number => {
    if (bytes.length === 0) return END;
    const first = sectors.length;
    const count = Math.ceil(bytes.length / SECTOR);
    for (let index = 0; index < count; index++) {
      const sector = new Uint8Array(SECTOR);
      sector.set(bytes.subarray(index * SECTOR, (index + 1) * SECTOR));
      sectors.push(sector);
      fat.push(index === count - 1 ? END : first + index + 1);
    }
    return first;
  };
  const storeMini = (bytes: Uint8Array): number => {
    if (bytes.length === 0) return END;
    const first = miniFat.length;
    const count = Math.ceil(bytes.length / MINI);
    for (let index = 0; index < count; index++)
      miniFat.push(index === count - 1 ? END : first + index + 1);
    const padded = new Uint8Array(count * MINI);
    padded.set(bytes);
    for (const byte of padded) mini.push(byte);
    return first;
  };
  const add = (name: string, value: Uint8Array | Folder, type: number): number => {
    const index = entries.length;
    const entry: Entry = { name, type, right: FREE, child: FREE, start: 0, size: 0 };
    entries.push(entry);
    if (value instanceof Uint8Array) {
      entry.size = value.length;
      entry.start = value.length >= 4096 ? store(value) : storeMini(value);
    } else {
      let last: Entry | null = null;
      for (const [childName, child] of Object.entries(value)) {
        const at = add(childName, child, child instanceof Uint8Array ? 2 : 1);
        if (last) last.right = at;
        else entry.child = at;
        last = entries[at] ?? null;
      }
    }
    return index;
  };
  add("Root Entry", root, 5);
  const [top] = entries;
  if (top) {
    top.size = mini.length;
    top.start = store(Uint8Array.from(mini));
  }
  const numbers = (values: readonly number[]) => {
    const bytes = new Uint8Array(Math.ceil((values.length * 4) / SECTOR) * SECTOR).fill(0xff);
    const view = new DataView(bytes.buffer);
    values.forEach((value, index) => {
      view.setUint32(index * 4, value, true);
    });
    return bytes;
  };
  const miniFatStart = store(numbers(miniFat));
  const directory = new Uint8Array(Math.ceil((entries.length * 128) / SECTOR) * SECTOR);
  const view = new DataView(directory.buffer);
  entries.forEach((entry, index) => {
    const at = index * 128;
    for (let letter = 0; letter < entry.name.length; letter++)
      view.setUint16(at + letter * 2, entry.name.charCodeAt(letter), true);
    view.setUint16(at + 64, entry.name.length * 2 + 2, true);
    view.setUint8(at + 66, entry.type);
    view.setUint8(at + 67, 1);
    view.setUint32(at + 68, FREE, true);
    view.setUint32(at + 72, entry.right, true);
    view.setUint32(at + 76, entry.child, true);
    view.setUint32(at + 116, entry.start, true);
    view.setUint32(at + 120, entry.size, true);
  });
  const directoryStart = store(directory);
  // The table of sectors describes its own sectors too.
  let fatSectors = 1;
  while ((fat.length + fatSectors) * 4 > fatSectors * SECTOR) fatSectors++;
  const fatStart = sectors.length;
  for (let index = 0; index < fatSectors; index++) fat.push(0xfffffffd);
  const table = numbers(fat);
  const header = new Uint8Array(SECTOR);
  const head = new DataView(header.buffer);
  header.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  head.setUint16(24, 0x3e, true);
  head.setUint16(26, 3, true);
  head.setUint16(28, 0xfffe, true);
  head.setUint16(30, 9, true);
  head.setUint16(32, 6, true);
  head.setUint32(44, fatSectors, true);
  head.setUint32(48, directoryStart, true);
  head.setUint32(56, 4096, true);
  head.setUint32(60, miniFatStart, true);
  head.setUint32(64, Math.ceil((miniFat.length * 4) / SECTOR), true);
  head.setUint32(68, END, true);
  for (let index = 0; index < 109; index++)
    head.setUint32(76 + index * 4, index < fatSectors ? fatStart + index : FREE, true);
  const out = new Uint8Array(SECTOR * (1 + sectors.length) + table.length);
  out.set(header);
  sectors.forEach((sector, index) => {
    out.set(sector, SECTOR * (index + 1));
  });
  out.set(table, SECTOR * (1 + sectors.length));
  return out;
}

export interface MsgPart {
  /** Text by property number, such as 0x0037 for the subject. */
  text?: Record<number, string>;
  /** Text one byte a letter, already encoded. */
  narrow?: Record<number, Uint8Array>;
  bytes?: Record<number, Uint8Array>;
  numbers?: Record<number, number>;
  times?: Record<number, string>;
  recipients?: MsgPart[];
  attachments?: MsgPart[];
  /** An email attached to this one. */
  message?: MsgPart;
}

const wide = (text: string) => {
  const bytes = new Uint8Array(text.length * 2);
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < text.length; index++)
    view.setUint16(index * 2, text.charCodeAt(index), true);
  return bytes;
};

function folderOf(part: MsgPart, header: number): Folder {
  const folder: Folder = {};
  const key = (id: string) => Number(id).toString(16).toUpperCase().padStart(4, "0");
  for (const [id, text] of Object.entries(part.text ?? {}))
    folder[`__substg1.0_${key(id)}001F`] = wide(text);
  for (const [id, bytes] of Object.entries(part.narrow ?? {}))
    folder[`__substg1.0_${key(id)}001E`] = bytes;
  for (const [id, bytes] of Object.entries(part.bytes ?? {}))
    folder[`__substg1.0_${key(id)}0102`] = bytes;
  const numbers = Object.entries(part.numbers ?? {});
  const times = Object.entries(part.times ?? {});
  const fixed = new Uint8Array(header + (numbers.length + times.length) * 16);
  const view = new DataView(fixed.buffer);
  let at = header;
  for (const [id, value] of numbers) {
    view.setUint16(at, 0x0003, true);
    view.setUint16(at + 2, Number(id), true);
    view.setInt32(at + 8, value, true);
    at += 16;
  }
  for (const [id, iso] of times) {
    view.setUint16(at, 0x0040, true);
    view.setUint16(at + 2, Number(id), true);
    view.setBigUint64(at + 8, (BigInt(Date.parse(iso)) + 11_644_473_600_000n) * 10_000n, true);
    at += 16;
  }
  folder["__properties_version1.0"] = fixed;
  (part.recipients ?? []).forEach((one, index) => {
    folder[`__recip_version1.0_#${index.toString(16).padStart(8, "0")}`] = folderOf(one, 8);
  });
  (part.attachments ?? []).forEach((one, index) => {
    const made = folderOf(one, 8);
    if (one.message) made["__substg1.0_3701000D"] = folderOf(one.message, 24);
    folder[`__attach_version1.0_#${index.toString(16).padStart(8, "0")}`] = made;
  });
  return folder;
}

/** An Outlook .msg file. */
export const writeMsg = (message: MsgPart): Uint8Array<ArrayBuffer> =>
  writeCfb(folderOf(message, 32));
