import { BlockList, isIPv4 } from 'node:net';

// Only these messages may cross the workbench API boundary. Provider replies
// and network exceptions can contain credentials, addresses and message bodies.
export class ProviderError extends Error {}

const postPaths = new Set([
  '/uploads/image', '/templates', '/campaigns', '/api/media', '/api/templates', '/api/campaigns',
  '/api/files/images/new', '/api/emails/new',
]);
const audiencePath = /^\/(?:segments|api\/lists)(?:\?[a-zA-Z0-9._~%+&=-]+)?$/;
const templatePath = /^\/api\/templates(?:\?no_body=true|\/[1-9]\d{0,15})$/;
const emailPath = /^\/api\/emails\/[1-9]\d{0,15}$/;
const loopback = new Set(['127.0.0.1', '[::1]', 'localhost']);
const maxBytes = 2 * 1024 * 1024;
const invalidImage = 'The provider did not return a public, permanent image URL. Check its media hosting settings.';

// Image URLs go into exported emails. Check literal addresses without performing
// DNS lookups or fetching any URLs supplied by a provider.
const privateIPs = new BlockList();
for (const [ip, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3],
]) privateIPs.addSubnet(ip, bits);

function publicHost(host) {
  if (isIPv4(host)) return !privateIPs.check(host);
  if (host.startsWith('[')) return /^\[[23][a-f0-9]{3}:/i.test(host) && !host.startsWith('[2001:db8:');
  return host.includes('.') && !/(?:^|\.)(?:localhost|local|internal|lan|home|home\.arpa)\.?$/i.test(host);
}

function parseURL(value, error) {
  if (typeof value !== 'string' || !/^https?:\/\/[^/]/i.test(value) || /[\s\\\x00-\x1f\x7f?#]/.test(value)) {
    throw new ProviderError(error);
  }
  let url;
  try { url = new URL(value); } catch { throw new ProviderError(error); }
  if (url.username || url.password || (url.protocol !== 'https:' && !loopback.has(url.hostname))) {
    throw new ProviderError(error);
  }
  return url;
}

function statusError(status) {
  const hint = {
    400: 'Check the draft and provider settings.',
    401: 'Check the API credentials.',
    403: 'Check the API permissions.',
    404: 'Check the provider base URL and version.',
    409: 'Check for an existing item before retrying.',
    413: 'Try smaller images.',
    422: 'Check the draft and selected audience.',
    429: 'Wait before trying again.',
  }[status] || 'Check the provider before retrying.';
  return new ProviderError('Provider returned HTTP ' + status + '. ' + hint);
}

async function readJSON(response) {
  // Count decoded bytes, even on compressed or chunked responses.
  let size = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > maxBytes) throw new ProviderError('Provider response exceeded 2 MiB. Check the provider before retrying.');
    chunks.push(chunk);
  }
  const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!value || value.success === false || value.error || (value.errors && Object.keys(value.errors).length)) {
    throw new ProviderError('The provider rejected the request. Check the draft and settings.');
  }
  return Object.hasOwn(value, 'data') ? value.data : value;
}

export function providerClient(base, authorization, fetchImpl = globalThis.fetch) {
  const endpoint = parseURL(base, 'Use an HTTPS provider base URL without credentials, query or fragment. HTTP is for loopback only.');
  if (typeof authorization !== 'string' || !authorization.trim() || /[^\x20-\x7e]/.test(authorization)) {
    throw new ProviderError('Check the provider API credentials.');
  }
  const prefix = endpoint.href.replace(/\/+$/, '');

  async function request(path, body) {
    const get = body === undefined;
    if (typeof path !== 'string' || !(get ? audiencePath.test(path) || templatePath.test(path) || emailPath.test(path) : postPaths.has(path))) {
      throw new ProviderError('Unsupported provider operation.');
    }
    const headers = { Authorization: authorization, Accept: 'application/json' };
    const options = { method: get ? 'GET' : 'POST', headers, redirect: 'error', signal: AbortSignal.timeout(20000) };
    try {
      if (body instanceof FormData) options.body = body;
      else if (!get) {
        headers['Content-Type'] = 'application/json';
        options.body = JSON.stringify(body);
      }
      const response = await fetchImpl(prefix + path, options);
      if (!response.ok) {
        await response.body?.cancel();
        throw statusError(response.status);
      }
      return await readJSON(response);
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      throw new ProviderError('No valid provider response. Check the connection and provider before retrying.');
    }
  }

  function imageURL(value) {
    if (typeof value !== 'string' || /["'<>()`{}|]/.test(value) || value.startsWith('//')) {
      throw new ProviderError(invalidImage);
    }
    // Root-relative uploads belong to the origin, not to the API's subpath.
    const url = parseURL(value.startsWith('/') ? endpoint.origin + value : value, invalidImage);
    const local = loopback.has(endpoint.hostname) && loopback.has(url.hostname);
    if (!local && !publicHost(url.hostname)) throw new ProviderError(invalidImage);
    return url.href;
  }

  return { request, imageURL };
}
