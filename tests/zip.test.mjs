import assert from 'node:assert/strict';
import test from 'node:test';
import { crc32 } from 'node:zlib';
import '../gallery/zip.js';

const { create } = globalThis.EmailZip;

// Follow the central directory as an extractor would. Node's own CRC32
// independently verifies the payloads without requiring a system unzip tool.
async function checkZip(files) {
  const blob = create(files);
  assert.ok(blob instanceof Blob);
  assert.equal(blob.type, 'application/zip');
  const zip = Buffer.from(await blob.arrayBuffer());
  const end = zip.length - 22;
  const count = Object.keys(files).length;
  assert.equal(zip.readUInt32LE(end), 0x06054b50);
  assert.equal(zip.readUInt16LE(end + 8), count);
  assert.equal(zip.readUInt16LE(end + 10), count);
  const start = zip.readUInt32LE(end + 16);
  assert.equal(start + zip.readUInt32LE(end + 12), end);

  let cursor = start;
  let nextLocal = 0;
  for (const [path, value] of Object.entries(files)) {
    assert.equal(zip.readUInt32LE(cursor), 0x02014b50);
    assert.equal(zip.readUInt16LE(cursor + 8), 0x0800);
    assert.equal(zip.readUInt16LE(cursor + 10), 0); // Store
    const nameSize = zip.readUInt16LE(cursor + 28);
    assert.equal(zip.toString('utf8', cursor + 46, cursor + 46 + nameSize), path);
    const local = zip.readUInt32LE(cursor + 42);
    assert.equal(local, nextLocal);
    assert.equal(zip.readUInt32LE(local), 0x04034b50);
    assert.equal(zip.readUInt16LE(local + 26), nameSize);
    const data = local + 30 + nameSize;
    assert.equal(zip.toString('utf8', local + 30, data), path);
    const expected = Buffer.from(value);
    for (const record of [local + 14, cursor + 16]) {
      assert.equal(zip.readUInt32LE(record), crc32(expected));
      assert.equal(zip.readUInt32LE(record + 4), expected.length);
      assert.equal(zip.readUInt32LE(record + 8), expected.length);
    }
    nextLocal = data + expected.length;
    assert.deepEqual(zip.subarray(data, nextLocal), expected);
    cursor += 46 + nameSize;
  }
  assert.equal(nextLocal, start);
  assert.equal(cursor, end);
  return zip;
}

test('round-trips UTF-8 paths, nested binary slices, empty files and long text', async () => {
  const files = {
    'index.html': '<p>Rīga 📧 你好</p>'.repeat(5000),
    'assets/📷/海.jpg': Uint8Array.of(9, 255, 0, 1, 200, 8).subarray(1, 5),
    'empty.txt': '',
  };
  assert.deepEqual(await checkZip(files), await checkZip(files));
});

test('writes a valid empty archive', async () => {
  await checkZip({});
});

test('rejects unsafe and non-portable file paths', () => {
  for (const path of [
    '', '.', '..', './x', '../x', 'a/../x', 'a//x', '/x', 'x/', 'a\\..\\x',
    'C:/x', 'x\0y', 'x\ny', 'aux.txt', 'x/.. /y', 'a/\ud800.txt',
  ]) {
    assert.throws(() => create({ [path]: 'data' }), /Unsafe ZIP path/);
  }
});

test('guards input types and ZIP32 filename byte length', () => {
  for (const input of [null, [], 'file', { x: 123 }, { x: new Uint16Array(1) }]) {
    assert.throws(() => create(input), TypeError);
  }
  assert.throws(() => create({ ['ü'.repeat(32768)]: '' }), RangeError);
});
