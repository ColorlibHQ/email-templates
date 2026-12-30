import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { compile } from '../scripts/build.mjs';
import '../gallery/catalog.js';
import '../gallery/core.js';
import '../gallery/kit.js';
import '../gallery/zip.js';
import '../gallery/packs/common.js';
import '../gallery/packs/account.js';

const { EmailCatalog, EmailCore, EmailPacks, EmailZip, AccountKit } = globalThis;
const { common, account } = EmailPacks;
const path = name => fileURLToPath(new URL('../' + name, import.meta.url));
const read = name => readFileSync(path(name), 'utf8');

test('catalog covers the source templates and shared files are current', () => {
  const sources = readdirSync(path('src')).filter(name => /^\d+\.mjml$/.test(name));
  assert.deepEqual(EmailCatalog.map(row => row.id + '.mjml').sort(), sources.sort());
  assert.equal(common.partial, read('src/partials/base.mjml'));
  assert.equal(common.license, read('LICENSE-MIT'));
  assert.equal(account.mjml, read('src/kits/account.mjml'));
});

test('MJML applies inline CSS and HTML attributes only to matching elements', async () => {
  const html = await compile(`<mjml>
    <mj-head>
      <mj-style inline="inline">.notice > div { letter-spacing: 3px; }</mj-style>
      <mj-html-attributes>
        <mj-selector path=".notice > div">
          <mj-html-attribute name="data-kind">notice</mj-html-attribute>
        </mj-selector>
      </mj-html-attributes>
    </mj-head>
    <mj-body><mj-section><mj-column>
      <mj-text css-class="notice">Styled</mj-text>
      <mj-text>Plain</mj-text>
    </mj-column></mj-section></mj-body>
  </mjml>`, path('src'));
  assert.match(html, /<div[^>]*letter-spacing:\s*3px[^>]*>Styled<\/div>/);
  assert.match(html, /<div[^>]*data-kind="notice"[^>]*>Styled<\/div>/);
  assert.doesNotMatch(html, /<div[^>]*(?:letter-spacing|data-kind)[^>]*>Plain<\/div>/);
});

// Inspect the actual downloaded bytes. zip.test.mjs separately verifies CRCs,
// central directory offsets, filename handling and invalid inputs.
async function checkArchive(files) {
  const bytes = Buffer.from(await EmailZip.create(files).arrayBuffer());
  const end = bytes.length - 22;
  const count = bytes.readUInt16LE(end + 10);
  assert.equal(count, Object.keys(files).length);
  let cursor = bytes.readUInt32LE(end + 16);
  const seen = new Set();
  for (let i = 0; i < count; i++) {
    const length = bytes.readUInt16LE(cursor + 28);
    const name = bytes.toString('utf8', cursor + 46, cursor + 46 + length);
    const local = bytes.readUInt32LE(cursor + 42);
    const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    const data = bytes.subarray(start, start + bytes.readUInt32LE(cursor + 20));
    assert.ok(data.equals(Buffer.from(files[name])), 'Incorrect contents for ' + name);
    seen.add(name);
    cursor += 46 + length + bytes.readUInt16LE(cursor + 30) + bytes.readUInt16LE(cursor + 32);
  }
  assert.deepEqual(seen, new Set(Object.keys(files)));
}

function checkAssets(files) {
  const included = new Set(Object.keys(files).filter(name => name.startsWith('images/')));
  for (const name of ['index.html', 'template.mjml']) {
    const references = files[name].match(/\bimages\/[\w.-]+/g) || [];
    assert.deepEqual(included, new Set(references), name + ' should reference exactly the bundled images');
  }
  return included;
}

for (const { id, name } of EmailCatalog) {
  await import('../gallery/packs/' + id + '.js');
  const pack = EmailPacks[id];
  const source = path('src/' + id + '.mjml');
  const exportFiles = state => EmailCore.files(pack, state, common);

  test(name + ' — unedited ZIP preserves HTML, source, partials and original assets', async () => {
    const files = exportFiles(EmailCore.draft(pack));
    assert.equal(files['index.html'], read(id + '/index.html'));
    assert.equal(files['template.mjml'], readFileSync(source, 'utf8'));
    assert.equal(files['partials/base.mjml'], common.partial);
    assert.equal(files['LICENSE-MIT'], common.license);
    assert.ok(files['subject.txt'].trim() && files['message.txt'].trim());
    for (const image of checkAssets(files)) {
      assert.ok(readFileSync(path(id + '/' + image)).equals(files[image]), image);
    }
    await checkArchive(files);
  });

  test(name + ' — edited HTML matches a fresh compile and escapes user input', async () => {
    const state = EmailCore.draft(pack);
    state.brand = 'Maple & Co';
    state.accent = '#e2c942';
    const edits = {
      title: 'Update & news', preview: 'Read <first>', copy: 'Use <b> & "quotes"',
      button: 'View offer', alt: 'Photo "1"', link: 'https://example.org/a?x=1&y=2',
      image: 'https://example.org/new.jpg',
    };
    pack.fields.forEach((field, i) => {
      if (!field.branded || field.type !== 'copy') state.values[i] = edits[field.type];
    });
    const files = exportFiles(state);
    const html = files['index.html'];
    assert.equal(html, await compile(files['template.mjml'], source));
    assert.ok(html.includes('Maple &amp; Co') && html.includes(state.accent));
    assert.ok(html.includes('Use &lt;b&gt; &amp; &quot;quotes&quot;'));
    assert.ok(html.includes('href="https://example.org/a?x=1&amp;y=2"'));
    if (pack.fields.some(f => f.type === 'button')) assert.ok(html.includes(edits.button));
    if (pack.fields.some(f => f.type === 'alt')) assert.ok(html.includes('alt="Photo &quot;1&quot;"'));
    if (pack.fields.some(f => f.type === 'image')) assert.ok(html.includes(edits.image));
    assert.equal(checkAssets(files).size, 0);
    assert.equal(files['subject.txt'], edits.title + '\n' + edits.preview);
    assert.ok(files['message.txt'].includes(edits.copy) && files['message.txt'].includes(edits.link));
  });

  test(name + ' — moving and hiding sections updates all outputs together', async () => {
    const state = EmailCore.draft(pack);
    const markers = new Map();
    pack.fields.forEach(({ type, section }, i) => {
      if (type !== 'copy' || markers.has(section)) return;
      markers.set(section, 'SECTION-' + section + '-TEST');
      state.values[i] = markers.get(section);
    });
    state.order.reverse();
    const [, hidden] = markers.keys();
    state.hidden = [hidden];
    const files = exportFiles(state);
    const visible = state.order.filter(n => markers.has(n) && !state.hidden.includes(n));
    for (const file of ['index.html', 'template.mjml', 'message.txt']) {
      assert.deepEqual(files[file].match(/SECTION-\d+-TEST/g), visible.map(n => markers.get(n)));
    }
    checkAssets(files);
    // MJML can reorder or drop unused column CSS in the head after a move.
    const rebuilt = await compile(files['template.mjml'], source);
    const body = html => html.slice(html.indexOf('<body'));
    assert.equal(body(files['index.html']), body(rebuilt));
  });
}

test('RSVP and course exports preserve destinations, editable sections and artwork', () => {
  for (const [id, buttons] of [[37, ['RSVP by May 15', 'Get directions', 'Add to calendar']], [38, ['Enroll in the course']]]) {
    const pack = EmailPacks[id], state = EmailCore.draft(pack);
    for (const [index, label] of buttons.entries()) {
      const link = pack.fields.findIndex(f => f.raw === label) - 1;
      assert.equal(pack.fields[link].type, 'link');
      state.values[link] = 'https://example.test/visit/' + index;
    }
    if (id === 38) state.hidden.push(pack.sections.indexOf('Enrollment deadline'));
    const files = EmailCore.files(pack, state, common);
    assert.equal(checkAssets(files).size, 1);
    for (const [index, label] of buttons.entries()) {
      assert.ok(files['message.txt'].includes(label + ' (https://example.test/visit/' + index + ')'));
      assert.ok(files['index.html'].includes('href="https://example.test/visit/' + index + '"'));
    }
    if (id === 38) assert.doesNotMatch(files['index.html'] + files['message.txt'], /Enrollment closes/);
  }
});

test('Refund confirmation includes the masked card, correct total and timeline in both formats', () => {
  const pack = EmailPacks[39], files = EmailCore.files(pack, EmailCore.draft(pack), common);
  const total = '$' + ((28 + 36) * 1.08).toFixed(2);
  for (const path of ['message.txt', 'index.html']) {
    for (const detail of ['Partial refund issued', 'Visa •••• 7042', '$28.00', '$36.00', '$5.12', total, '3–5 business days']) {
      assert.ok(files[path].includes(detail), detail);
    }
    assert.ok(!files[path].includes('Unsubscribe'));
  }
});

test('Incident presets rebuild identical HTML and preserve custom fields, branding and layout', async () => {
  const pack = EmailPacks[40], initial = EmailCore.draft(pack);
  initial.brand = 'Maple & Co';
  initial.accent = '#145642';
  initial.hidden.push(pack.sections.indexOf('Support'));
  initial.values[pack.fields.findIndex(f => f.raw === 'INC-184')] = 'INC-205';
  const snapshot = structuredClone(initial);
  for (const [choice, phase] of ['Investigating', 'Monitoring', 'Resolved'].entries()) {
    const state = EmailCore.withPreset(pack, initial, choice);
    const files = EmailCore.files(pack, state, common);
    assert.equal(EmailCore.presetIndex(pack, state), choice);
    assert.equal(files['index.html'], await compile(files['template.mjml'], path('src/40.mjml')));
    for (const name of ['message.txt', 'index.html', 'template.mjml']) {
      assert.ok(files[name].includes(phase) && files[name].includes('INC-205'));
      assert.doesNotMatch(files[name], /Contact support/);
      if (choice === 2) assert.doesNotMatch(files[name], /Next update by|14:40 UTC|15:05 UTC/);
    }
    assert.ok(files['index.html'].includes('Maple &amp; Co') && files['index.html'].includes(initial.accent));
    assert.deepEqual(EmailCore.withPreset(pack, state, 0), initial);
  }
  assert.deepEqual(initial, snapshot);
  assert.throws(() => EmailCore.withPreset(pack, initial, 3), /preset/);
});

test('Meeting and classroom presets keep custom dates, links, brand and hidden sections', async () => {
  for (const [id, date, hide, sample, omitted] of [
    [41, 'Thursday, May 13, 2027', 'Preparation', 'Starting soon', 'Review both layouts'],
    [42, 'Wednesday, May 12', 'Garden illustration', 'Preschool news', 'images/garden.jpg'],
  ]) {
    const pack = EmailPacks[id], initial = EmailCore.draft(pack);
    initial.brand = 'Maple & Co';
    initial.hidden.push(pack.sections.indexOf(hide));
    initial.values[pack.fields.findIndex(f => f.raw === date)] = 'Friday, May 7';
    initial.values[pack.fields.findIndex(f => f.type === 'button') - 1] = 'https://example.test/visit';
    const state = EmailCore.withPreset(pack, initial, 1);
    assert.equal(EmailCore.presetIndex(pack, state), 1);
    const full = EmailCore.render(pack, { ...state, hidden: [] });
    const source = path('src/' + id + '.mjml');
    assert.equal(full.html, await compile(full.mjml, source));
    const files = EmailCore.files(pack, state, common);
    // Hiding the only image lets MJML drop its unused mobile CSS on a fresh compile.
    const body = html => html.slice(html.indexOf('<body'));
    assert.equal(body(files['index.html']), body(await compile(files['template.mjml'], source)));
    assert.equal(checkAssets(files).size, 0);
    for (const name of ['message.txt', 'index.html', 'template.mjml']) {
      assert.ok(files[name].includes(sample) && files[name].includes('Friday, May 7'));
      assert.ok(files[name].includes('https://example.test/visit') && !files[name].includes(omitted));
    }
    assert.equal(files['subject.txt'], pack.presets.values[0][1] + '\n' + pack.presets.values[1][1]);
    assert.ok(files['message.txt'].includes(initial.brand));
    assert.deepEqual(EmailCore.withPreset(pack, state, 0), initial);
  }
});

test('Donation appeal keeps the gift and donation link without the optional deadline', () => {
  const pack = EmailPacks[43], state = EmailCore.draft(pack);
  state.hidden.push(pack.sections.indexOf('Donation deadline'));
  state.values[pack.fields.findIndex(f => f.type === 'button') - 1] = 'https://example.test/donate';
  const files = EmailCore.files(pack, state, common);
  assert.ok(checkAssets(files).has('images/cart.jpg'));
  for (const name of ['index.html', 'message.txt']) {
    assert.doesNotMatch(files[name], /Give by June 1/);
    for (const item of ['$25 buys two books', 'https://example.test/donate', 'Unsubscribe']) {
      assert.ok(files[name].includes(item));
    }
  }
});

test('Ticket matches the studio invitation and has a single pass link', () => {
  for (const id of [37, 44]) {
    const pack = EmailPacks[id], state = EmailCore.draft(pack);
    const { text } = EmailCore.render(pack, state);
    for (const detail of ['Studio Supper', 'Saturday', 'May 22', '2027', '6–9 pm Pacific', '18 Alder Lane', 'Portland, OR']) {
      assert.ok(text.includes(detail), detail);
    }
  }
  const ticket = EmailPacks[44];
  assert.deepEqual(ticket.fields.filter(f => f.type === 'link').map(f => f.raw), ['#']);
  assert.deepEqual(ticket.fields.filter(f => f.type === 'button').map(f => f.raw), ['View my ticket']);
});

test('Interview stages change the invitation while retaining the role, host, format and booking link', async () => {
  const pack = EmailPacks[45], initial = EmailCore.draft(pack);
  const edits = [
    ['Product Designer', 'Design Engineer'], ['Mina Patel, Design Lead', 'Jo Lee'],
    ['Video call · 30 minutes', 'On site · 1 hour'], ['#', 'https://example.test/book'],
  ];
  for (const [label, value] of edits) initial.values[pack.fields.findIndex(f => f.raw === label)] = value;
  const review = EmailCore.withPreset(pack, initial, 1);
  const files = EmailCore.files(pack, review, common);
  assert.equal(files['index.html'], await compile(files['template.mjml'], path('src/45.mjml')));
  assert.match(files['subject.txt'], /portfolio review\nPick a time/);
  for (const name of ['message.txt', 'index.html', 'template.mjml']) {
    for (const [, value] of edits) assert.ok(files[name].includes(value), value);
    assert.match(files[name], /Portfolio review[\s\S]+Choose one project/);
    assert.doesNotMatch(files[name], /First conversation|No slides/);
  }
  assert.deepEqual(EmailCore.withPreset(pack, review, 0), initial);
});

test('HOA news keeps the agenda and portal links without the illustration or garden event', () => {
  const pack = EmailPacks[46], state = EmailCore.draft(pack);
  state.hidden.push(pack.sections.indexOf('Courtyard illustration'), pack.sections.indexOf('Garden gathering'));
  for (const [label, slug] of [['Read the agenda', 'agenda'], ['Open resident portal', 'portal']]) {
    state.values[pack.fields.findIndex(f => f.raw === label) - 1] = 'https://example.test/' + slug;
  }
  const files = EmailCore.files(pack, state, common);
  assert.equal(checkAssets(files).size, 0);
  assert.match(files['message.txt'], /May 12\s+Board meeting/);
  for (const name of ['message.txt', 'index.html', 'template.mjml']) {
    assert.ok(files[name].includes('https://example.test/agenda') && files[name].includes('https://example.test/portal'));
    assert.doesNotMatch(files[name], /plant swap|courtyard\.jpg/);
  }
});

test('Market update retains figures and attribution with a hosted photo and no open house', () => {
  const pack = EmailPacks[47], state = EmailCore.draft(pack);
  state.hidden.push(pack.sections.indexOf('Open house'));
  state.values[pack.fields.findIndex(f => f.type === 'image')] = 'https://example.test/homes.jpg';
  state.values[pack.fields.findIndex(f => f.raw === '$628,000')] = '$639,000';
  const files = EmailCore.files(pack, state, common);
  assert.equal(checkAssets(files).size, 0);
  assert.ok(files['index.html'].includes('https://example.test/homes.jpg'));
  for (const name of ['message.txt', 'index.html', 'template.mjml']) {
    for (const item of ['$639,000', 'Homes sold', '18 days', 'Westhaven sales records', 'Read the report']) {
      assert.ok(files[name].includes(item), item);
    }
    assert.doesNotMatch(files[name], /28 Maple Avenue|Get directions|brookside\.jpg/);
  }
});

test('Payment confirmation matches the sample invoice and can omit all transaction details', () => {
  const pack = EmailPacks[48], state = EmailCore.draft(pack);
  const { text } = EmailCore.render(pack, state);
  const invoice = EmailCore.render(EmailPacks[35], EmailCore.draft(EmailPacks[35])).text;
  for (const detail of ['Willow Press', '2084', '$585.00', 'USD']) {
    assert.ok(text.includes(detail) && invoice.includes(detail), detail);
  }
  assert.match(text, /April 12, 2027[\s\S]+Visa •••• 3816/);
  state.hidden.push(pack.sections.indexOf('Payment details'));
  const files = EmailCore.files(pack, state, common);
  for (const name of ['subject.txt', 'index.html', 'message.txt', 'template.mjml']) {
    assert.doesNotMatch(files[name], /Willow Press|585\.00|2084|April 12|3816/);
    if (name !== 'subject.txt') assert.match(files[name], /View receipt/);
  }
});

test('Invoice text separates the customer, issue date, itemized charges and total', () => {
  const pack = EmailPacks[35], state = EmailCore.draft(pack);
  state.values[pack.fields.findIndex(f => f.raw === 'Willow Press')] = 'Maple & Co';
  const { text } = EmailCore.render(pack, state);
  assert.match(text, /Billed to\nMaple & Co\nIssued\nApril 1, 2027/);
  assert.match(text, /\$360\.00[\s\S]+\$130\.00[\s\S]+\$95\.00[\s\S]+Total due \(USD\) \$585\.00/);
});

test('OTP exports keep the code out of the subject, preheader and editable fields', () => {
  const pack = EmailPacks[34], state = EmailCore.draft(pack);
  state.brand = 'Maple & Co';
  const files = EmailCore.files(pack, state, common);
  const preview = EmailCore.render(pack, state, true);
  assert.ok(preview.html.includes(EmailCore.sampleCode) && !preview.html.includes('{{otp_code}}'));
  assert.doesNotMatch(files['subject.txt'], /otp_code|\.Token/);
  for (const path of ['index.html', 'template.mjml', 'message.txt']) {
    assert.equal(files[path].split('{{otp_code}}').length, 2);
    assert.ok(!files[path].includes(EmailCore.sampleCode));
  }
  assert.ok(files['supabase.html'].includes('Maple &amp; Co'));
  assert.equal(files['supabase.html'], files['index.html'].replace('{{otp_code}}', '{{ .Token }}'));
  for (const tag of ['{{otp_code}}', '{{ .Token }}', '{{action_url}}']) {
    state.values[1] = 'Copy ' + tag;
    assert.throws(() => EmailCore.files(pack, state, common), /verification code/);
  }
});

test('rejects invalid colors and keeps unsafe URLs out of markup', () => {
  const pack = EmailPacks[1];
  const state = EmailCore.draft(pack);
  state.values[pack.fields.findIndex(f => f.type === 'link')] = 'javascript:alert(1)';
  state.values[pack.fields.findIndex(f => f.type === 'image')] = 'https://example.org/" onerror="bad';
  const { html, mjml } = EmailCore.render(pack, state);
  for (const markup of [html, mjml]) assert.doesNotMatch(markup, /javascript:|onerror=/i);
  state.accent = 'not-a-color';
  assert.throws(() => EmailCore.render(pack, state));
});

test('replacing a local image includes the uploaded bytes in the ZIP', async () => {
  const pack = EmailPacks[1];
  const state = EmailCore.draft(pack);
  const index = pack.fields.findIndex(field => field.type === 'image');
  const upload = { path: 'images/replacement.png', data: 'AAEC/w==' };
  state.uploads[index] = upload;
  const files = EmailCore.files(pack, state, common);
  assert.ok(checkAssets(files).has(upload.path));
  assert.deepEqual(files[upload.path], Uint8Array.of(0, 1, 2, 255));
  await checkArchive(files);
});

for (const [destination, tag] of [['supabase', '{{ .ConfirmationURL }}'], ['postmark', '{{action_url}}']]) {
  test(destination + ' — account kit exports three rebuildable messages and provider tags', async () => {
    const settings = { destination, brand: 'A & B', accent: '#fefefe', headings: 'serif' };
    const messages = AccountKit.defaults.map(m => ({ ...m, note: 'Private <link> for [brand]' }));
    const files = AccountKit.files(messages, settings, account);
    const subjects = JSON.parse(files['subjects.json']);
    assert.deepEqual(Object.keys(subjects).sort(), ['confirmation', 'magic-link', 'recovery']);
    assert.deepEqual(JSON.parse(files['settings.json']).messages, messages);
    for (const { key } of messages) {
      const html = files[key + '.html'];
      assert.equal(html, await compile(files[key + '.mjml'], path('src/kits/account.mjml')));
      assert.ok(html.includes('href="' + tag + '"') && files[key + '.txt'].includes(tag));
      assert.ok(html.includes('Private &lt;link&gt; for A &amp; B'));
      assert.ok(html.includes('Georgia') && html.includes(settings.accent));
      assert.ok(subjects[key].includes(settings.brand));
    }
    if (destination === 'postmark') assert.ok(JSON.parse(files['sample-model.json']).action_url);
    await checkArchive(files);
  });
}

test('brand changes preserve ordinary words in headlines and buttons', () => {
  for (const [id, original] of [[6, 'Start Shopping'], [7, 'Tips For Winter Season'], [9, 'Amazing Photography'], [14, 'Business Strategy']]) {
    const pack = EmailPacks[id], state = EmailCore.draft(pack);
    state.brand = 'Maple';
    const { subject, text } = EmailCore.render(pack, state);
    assert.ok(subject.startsWith('Maple'));
    assert.ok(text.includes(original), 'Keep ' + original);
  }
});

test('preserves local URLs only for known uploads and filters invalid plain-text links', () => {
  const pack = EmailPacks[1], state = EmailCore.draft(pack);
  state.values[2] = 'javascript:alert(1)';
  assert.doesNotMatch(EmailCore.render(pack, state).text, /javascript:/);
  state.uploads[4] = { path: '../other.jpg', data: 'AAEC' };
  assert.throws(() => EmailCore.render(pack, state), /Invalid upload/);
});
