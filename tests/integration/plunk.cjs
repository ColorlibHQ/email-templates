// Run with node - seed or node - verify <templates> <drafts> inside Plunk's /app.
// The seed command's stdout is a temporary secret. Capture it without logging.
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { PrismaClient } = require('@prisma/client');
const Redis = require('ioredis');
const { generateApiKey, generatePublicKey, hashApiKey, lastFour } = require('./packages/shared/dist/api-keys.js');
const { renderTemplate } = require('./packages/shared/dist/template/index.js');

const pg = new URL(process.env.DATABASE_URL);
const redis = new URL(process.env.REDIS_URL);
assert.ok(['postgres:', 'postgresql:'].includes(pg.protocol) && pg.host === '127.0.0.1:5432'
  && pg.pathname === '/workbench' && ['', '?schema=public'].includes(pg.search), 'Expected disposable workbench database');
assert.ok(redis.protocol === 'redis:' && redis.host === '127.0.0.1:6379' && !redis.search, 'Expected local Redis');
const db = new PrismaClient();

async function seed() {
  assert.equal(await db.project.count(), 0, 'Seed requires an empty instance');
  const key = generateApiKey();
  await db.project.create({ data: {
    name: 'Workbench integration', public: generatePublicKey(),
    domains: { create: { domain: 'example.test', verified: true } },
    segments: { create: { name: 'Empty test segment', type: 'STATIC' } },
    apiKeys: { create: {
      name: 'Disposable test key', format: 'V1', hash: hashApiKey(key), lastFour: lastFour(key),
      expiresAt: new Date(Date.now() + 3600000), fullAccess: false,
      permissions: { templates: 'write', campaigns: 'write', segments: 'read' },
    } },
  } });
  console.log(key);
}

async function checkRequests(templates, drafts) {
  const key = await db.apiKey.findFirstOrThrow({ select: { id: true } });
  // Plunk records requests asynchronously after responding.
  for (let i = 0; i < 20; i++) {
    const writes = { '/templates': 0, '/campaigns': 0, '/uploads/image': 0 };
    const rows = await db.apiRequest.findMany({
      select: { apiKeyId: true, method: true, path: true, statusCode: true },
    });
    for (const { apiKeyId, method, path, statusCode } of rows) {
      assert.equal(apiKeyId, key.id);
      assert.ok(statusCode >= 200 && statusCode < 300, `Plunk returned ${statusCode}`);
      if (method === 'GET') {
        assert.match(path, /^\/(?:segments|(?:templates|campaigns)\/[a-f0-9-]{36})$/);
      } else {
        assert.ok(method === 'POST' && Object.hasOwn(writes, path), 'Unexpected Plunk write');
        writes[path]++;
      }
    }
    if (i === 19 || (writes['/templates'] >= templates && writes['/campaigns'] >= drafts)) {
      assert.equal(writes['/templates'], templates);
      assert.equal(writes['/campaigns'], drafts);
      assert.ok(writes['/uploads/image'] > 0, 'Expected at least one asset upload');
      return writes;
    }
    await delay(100);
  }
}

async function checkRendering(model) {
  const variables = {
    action_url: 'https://example.test/action?id=1&mode=test',
    unsubscribeUrl: 'https://example.test/unsubscribe',
  };
  const rows = await model.findMany({ select: { subject: true, body: true, type: true } });
  for (const { subject, body, type } of rows) {
    assert.ok(subject.trim() && renderTemplate(subject, variables) === subject, 'Unexpected subject substitution');
    if (body.includes('{{otp_code | escape}}')) {
      assert.equal(type, 'TRANSACTIONAL');
      const code = '042681';
      const html = renderTemplate(body, { otp_code: code });
      assert.ok(!body.includes(code) && html.includes(code) && !html.includes('{{'), 'OTP did not render verbatim');
      continue;
    }
    const html = renderTemplate(body, variables);
    const link = type === 'TRANSACTIONAL' ? variables.action_url.replace('&', '&amp;') : variables.unsubscribeUrl;
    assert.ok(!html.includes('{{') && html.includes(link), 'Missing or unresolved Plunk link');
  }
}

async function checkQueues() {
  const client = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 1 });
  try {
    for (const queue of ['email', 'campaign', 'scheduled', 'workflow']) {
      // Even completed jobs leave the BullMQ job ID counter behind.
      const keys = await client.keys(`bull:${queue}:*`);
      assert.ok(keys.every(k => k === `bull:${queue}:meta` || k === `bull:${queue}:events`),
        `Unexpected activity in the ${queue} queue`);
    }
  } finally {
    client.disconnect();
  }
}

async function verify(templates, drafts) {
  assert.ok([templates, drafts].every(n => Number.isSafeInteger(n) && n >= 0), 'Expected template and draft counts');
  const writes = await checkRequests(templates, drafts);
  const counts = { project: 1, apiKey: 1, segment: 1, template: templates, campaign: drafts,
    contact: 0, segmentMembership: 0, email: 0 };
  for (const [model, count] of Object.entries(counts)) assert.equal(await db[model].count(), count, model);
  const segment = await db.segment.findFirstOrThrow({ where: { type: 'STATIC', memberCount: 0 } });
  assert.equal(await db.campaign.count({ where: {
    audienceType: 'SEGMENT', segmentId: segment.id, status: 'DRAFT', scheduledFor: null,
    sentAt: null, sentByApiKeyId: null, sentCount: 0, deliveredCount: 0, totalRecipients: 0,
  } }), drafts, 'Every campaign must remain an unscheduled draft for the empty segment');
  await checkRendering(db.template);
  await checkRendering(db.campaign);
  await checkQueues();
  console.log(JSON.stringify({ writes, counts, sendJobs: 0 }));
}

async function main([command, templates, drafts]) {
  if (command === 'seed') return seed();
  assert.equal(command, 'verify');
  await verify(Number(templates), Number(drafts));
}

main(process.argv.slice(2)).finally(() => db.$disconnect());
