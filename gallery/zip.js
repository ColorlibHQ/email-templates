// SPDX-License-Identifier: MIT
// Small, deterministic ZIP32 writer. Store entries as-is so downloads work
// offline in a classic script, including when the gallery is opened via file:.
(() => {
  'use strict';

  const utf8 = new TextEncoder();
  const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
    for (let bit = 0; bit < 8; bit++) {
      value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
    }
    return value;
  });

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
    return (crc ^ 0xffffffff) >>> 0;
  }

  function encodePath(path) {
    // Allow relative forward-slash paths only, including on Windows.
    if (/[\\:*?"<>|\x00-\x1f\uD800-\uDFFF]/u.test(path) ||
        path.split('/').some(part => !part || /[. ]$/.test(part) ||
          /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(part))) {
      throw new TypeError('Unsafe ZIP path: ' + path);
    }
    const name = utf8.encode(path);
    if (name.length > 0xffff) throw new RangeError('ZIP path too long');
    return name;
  }

  function create(files) {
    if (!files || typeof files !== 'object' ||
        ![null, Object.prototype].includes(Object.getPrototypeOf(files))) {
      throw new TypeError('Expected an object mapping ZIP paths to files');
    }
    const paths = Object.keys(files);
    if (paths.length >= 0xffff) throw new RangeError('Too many files for ZIP32');

    const entries = [];
    const directory = [];
    let offset = 0;
    let directorySize = 0;
    for (const path of paths) {
      const name = encodePath(path);
      const value = files[path];
      const bytes = typeof value === 'string' ? utf8.encode(value) : value;
      if (!(bytes instanceof Uint8Array)) throw new TypeError('Expected a string or Uint8Array');
      const size = bytes.byteLength;
      directorySize += 46 + name.length;
      if (offset + 30 + name.length + size + directorySize + 22 >= 0xffffffff) {
        throw new RangeError('Archive too large for ZIP32');
      }

      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true); // Version 2.0
      local.setUint16(6, 0x0800, true); // UTF-8 filenames
      local.setUint16(12, 0x0021, true); // 1980-01-01, first DOS date
      local.setUint32(14, crc32(bytes), true);
      local.setUint32(18, size, true); // Stored size equals original size
      local.setUint32(22, size, true);
      local.setUint16(26, name.length, true);
      entries.push(local, name, bytes);

      const central = new DataView(new ArrayBuffer(46));
      central.setUint32(0, 0x02014b50, true);
      central.setUint16(4, 20, true);
      // Version needed through extra-field length are identical in both records.
      new Uint8Array(central.buffer).set(new Uint8Array(local.buffer, 4), 6);
      central.setUint32(42, offset, true);
      directory.push(central, name);
      offset += local.byteLength + name.length + size;
    }

    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, paths.length, true);
    end.setUint16(10, paths.length, true);
    end.setUint32(12, directorySize, true);
    end.setUint32(16, offset, true);
    return new Blob([...entries, ...directory, end], { type: 'application/zip' });
  }

  globalThis.EmailZip = { create };
})();
