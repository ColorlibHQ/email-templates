import assert from 'node:assert/strict';
import { networkInterfaces } from 'node:os';
import { applyImageURLs, localImages, providerContent } from '../../scripts/provider-content.mjs';
import { checkImages, checkPreview, exerciseProvider, transactional } from './catalog.mjs';

assert.ok(Object.values(networkInterfaces()).flat().every(address => address.internal),
  'Use the isolated Docker runner. Detected a non-loopback network interface.');
const { MAUTIC_URL, MAUTIC_USER, MAUTIC_PASSWORD } = process.env;
const env = { MAUTIC_URL, MAUTIC_USER, MAUTIC_PASSWORD };
assert.equal(MAUTIC_URL, 'http://127.0.0.1');
assert.equal(MAUTIC_USER, 'workbench');
assert.ok(MAUTIC_PASSWORD);
const mediaPrefix = MAUTIC_URL + '/media/images/';
let uploads = 0;
const readbacks = new Map();

// Reject any request outside the isolated fixture or the three allowed actions.
// Capture real readbacks for comparison without granting the tests any more API access.
async function guardedFetch(url, options) {
  const { pathname } = new URL(url);
  assert.equal(url, MAUTIC_URL + pathname);
  assert.equal(options.redirect, 'error');
  if (options.method === 'POST' && pathname === '/api/files/images/new') {
    assert.ok(options.body.get('file')?.type.startsWith('image/'));
    uploads++;
  } else if (options.method === 'POST' && pathname === '/api/emails/new') {
    const data = JSON.parse(options.body);
    assert.deepEqual(Object.keys(data).sort(),
      ['customHtml', 'emailType', 'isPublished', 'name', 'plainText', 'publicPreview', 'subject']);
    assert.equal(data.emailType, 'template');
    assert.equal(data.isPublished, false);
    assert.equal(data.publicPreview, false);
  } else {
    assert.equal(options.method, 'GET');
    assert.match(pathname, /^\/api\/emails\/[1-9]\d*$/);
  }
  const response = await fetch(url, options);
  if (response.ok && options.method === 'GET') {
    const { email } = await response.clone().json();
    readbacks.set(pathname.split('/').pop(), email);
  }
  return response;
}

// Mautic applies additional HTML filtering to ASCII-only messages, including
// the edited verification email. Check what survived in the actual preview.
async function rendered(page, html) {
  await page.setContent(html);
  return page.evaluate(() => ({
    text: document.body.innerText,
    images: [...document.images].map(img => [img.src, img.alt, img.width, img.height]),
    links: [...document.links].map(a => [a.getAttribute('href'), a.offsetWidth, a.offsetHeight]),
    layout: [...document.querySelectorAll('td')].map(td => [td.offsetWidth, td.offsetHeight]),
    styles: [...document.querySelectorAll('style')].map(style => style.textContent.trim()),
  }));
}

async function verifySave(page, { project, operation, name }, saved) {
  const pack = EmailPacks[project.id];
  const { state, message } = EmailDelivery.restore(pack, project);
  if (operation === 'images') {
    await checkImages(localImages(pack, state), saved, mediaPrefix);
    return;
  }
  assert.equal(operation, 'template');
  const content = providerContent('mautic', operation, pack, state, message);
  const urls = await checkImages(content.images, saved, mediaPrefix);
  const expected = applyImageURLs(content.html, urls);
  const email = readbacks.get(saved.id);
  assert.equal(String(email.id), saved.id);
  assert.equal(email.emailType, 'template');
  assert.equal(email.isPublished, false);
  assert.equal(email.publicPreview, false);
  assert.ok(!email.publishUp && !email.publishDown && !email.lists?.length && !email.sentCount);
  assert.equal(email.name, name);
  assert.equal(email.subject, content.subject);
  const body = email.customHtml;
  // Mautic trims the template, closes MJML's empty conditional comment and
  // unescapes query separators. Require exact markup for the regular catalog.
  const stored = expected.trim()
    .replaceAll('<!--[if !mso]><!-->', '<!--[if !mso]><!---->')
    .replace(/&amp;(?=[\w-]+=)/g, '&');
  if (/[^\x00-\x7f]/.test(expected)) {
    assert.ok(body === stored, name + ' HTML changed');
  } else {
    for (const width of [375, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      assert.deepEqual(await rendered(page, body), await rendered(page, stored), name + ' changed at ' + width);
    }
  }
  assert.ok(email.plainText === content.text, name + ' plain text changed');
  assert.doesNotMatch(body, /\b(?:src|background)="images\/|url\(["']?images\//);
  for (const url of urls.values()) assert.ok(body.includes(url), 'Missing hosted URL in ' + name);
  const tx = transactional.has(project.id);
  const otp = project.id === '34';
  for (const value of [body, email.plainText]) {
    assert.equal(value.includes('{unsubscribe_url}'), !tx);
    assert.equal(value.includes('{action_url}'), tx && !otp);
    assert.equal(value.includes('{otp_code}'), otp);
    assert.doesNotMatch(value, /\{\{|workbench\.invalid/);
  }
  await checkPreview(page, body, expected, tx, 'mautic', mediaPrefix);
  return { body, subject: email.subject };
}

const hosted = await exerciseProvider({ provider: 'mautic', env, guardedFetch, mediaPrefix, verifySave });
assert.equal(uploads, hosted, 'Expected one upload per hosted file');
