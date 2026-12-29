// Publish the same unedited source archives as the gallery, one per template.
import { mkdir, writeFile } from 'node:fs/promises';
import '../gallery/catalog.js';
import '../gallery/core.js';
import '../gallery/zip.js';
import '../gallery/packs/common.js';

const directory = new URL('../downloads/', import.meta.url);
await mkdir(directory, { recursive: true });

for (const { id } of EmailCatalog) {
  await import(`../gallery/packs/${id}.js`);
  const pack = EmailPacks[id];
  const files = EmailCore.files(pack, EmailCore.draft(pack), EmailPacks.common);
  const archive = EmailZip.create(files);
  const name = `template-${String(id).padStart(2, '0')}.zip`;
  await writeFile(new URL(name, directory), new Uint8Array(await archive.arrayBuffer()));
}

console.log(`Wrote ${EmailCatalog.length} source archives to downloads/`);
