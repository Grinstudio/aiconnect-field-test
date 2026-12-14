// Protocol fuzz of a local MCP endpoint: broken transport, broken JSON-RPC envelopes, and tool
// arguments of every wrong type.
//
//   node probes/mcp-fuzz.mjs <target> [--wordpress] [--log <file>]...
//
//   <target>      "wordpress", "example", "demo" (see lib/config.mjs) or a http://localhost URL
//   --wordpress   also fuzz the arguments of the plugin's two tools, search_posts and get_post
//   --log <file>  a server log to watch; whatever the run appends to it is printed, grouped
//
// A request passes when the server answers it with a clean refusal. What the probe hunts for is
// everything else: a 5xx, a body that is not JSON, a wrong argument silently coerced into a valid
// one, or a warning that only shows up in the server's log.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { resolveTarget } from '../lib/config.mjs';
import { parseJson } from '../lib/mcp-client.mjs';

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: { wordpress: { type: 'boolean', default: false }, log: { type: 'string', multiple: true, default: [] } },
});
if (positionals.length !== 1) {
  console.error('usage: node probes/mcp-fuzz.mjs <target> [--wordpress] [--log <file>]...');
  process.exit(2);
}
const url = resolveTarget(positionals[0]);

// ---------------------------------------------------------------------------------------------
// Cases. Each is [label, request]; the tables are the test plan, so they read top to bottom.
// ---------------------------------------------------------------------------------------------

const JSON_TYPE = { 'content-type': 'application/json' };
const PING = { jsonrpc: '2.0', id: 1, method: 'ping' };
const message = (fields) => ({ jsonrpc: '2.0', id: 1, ...fields });
const toolCall = (name, args) => message({ method: 'tools/call', params: { name, arguments: args } });
/** A request whose body is this value as JSON. */
const json = (value, headers = JSON_TYPE) => ({ body: JSON.stringify(value), headers });
/** A request whose body is these exact characters: for what JSON.stringify cannot produce. */
const raw = (body, headers = JSON_TYPE) => ({ body, headers });
const bodiless = (method, headers = {}) => ({ method, headers });

const TRANSPORT = [
  ['empty body', raw('')],
  ['not JSON', raw('{"jsonrpc":"2.0",')],
  ['JSON string', raw('"ping"')],
  ['JSON number', raw('42')],
  ['JSON null', raw('null')],
  ['empty object', raw('{}')],
  ['empty array', raw('[]')],
  ['batch of two', json([PING, { ...PING, id: 2 }])],
  ['text/plain content type', json(PING, { 'content-type': 'text/plain' })],
  ['no content type', json(PING, {})],
  ['form-encoded body', raw('jsonrpc=2.0&id=1&method=ping', { 'content-type': 'application/x-www-form-urlencoded' })],
  ['UTF-8 BOM before JSON', raw('﻿' + JSON.stringify(PING))],
  ['invalid UTF-8 bytes', raw(Buffer.concat([
    Buffer.from('{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search_posts","arguments":{"query":"'),
    Buffer.from([0xff, 0xfe, 0xc0]),
    Buffer.from('"}}}'),
  ]))],
  ['nesting 600 deep', raw('['.repeat(600) + ']'.repeat(600))],
  ['GET', bodiless('GET')],
  ['DELETE', bodiless('DELETE')],
  ['PUT', { method: 'PUT', ...raw('{}') }],
  ['PATCH', { method: 'PATCH', ...raw('{}') }],
  ['OPTIONS', bodiless('OPTIONS', { origin: 'https://other.example', 'access-control-request-method': 'POST' })],
  ['HEAD', bodiless('HEAD')],
];

const ENVELOPE = [
  ['jsonrpc 1.0', json({ ...PING, jsonrpc: '1.0' })],
  ['jsonrpc number 2', json({ ...PING, jsonrpc: 2 })],
  ['no method', json({ jsonrpc: '2.0', id: 1 })],
  ['method number', json(message({ method: 5 }))],
  ['method array', json(message({ method: ['ping'] }))],
  ['unknown method', json(message({ method: 'resources/list' }))],
  ['method with traversal', json(message({ method: '../../wp/v2/users' }))],
  ['notification (no id)', json({ jsonrpc: '2.0', method: 'notifications/initialized' })],
  ['tools/call as notification', json({ jsonrpc: '2.0', method: 'tools/call', params: { name: 'get_post', arguments: { id: 5 } } })],
  ['id null', json({ ...PING, id: null })],
  ['id string', json({ ...PING, id: 'abc' })],
  ['id float', json({ ...PING, id: 1.5 })],
  ['id object', json({ ...PING, id: { a: [1, 2] } })],
  ['id html string', json({ ...PING, id: '<img src=x onerror=alert(1)>' })],
  ['id 1 MB string', json({ ...PING, id: 'x'.repeat(1_000_000) })],
  ['params string', json(message({ method: 'tools/call', params: 'get_post' }))],
  ['params list', json(message({ method: 'tools/call', params: ['get_post', 5] }))],
  ['params null', json(message({ method: 'tools/call', params: null }))],
  ['initialize, no params', json(message({ method: 'initialize' }))],
  ['initialize, version 1999-01-01', json(message({ method: 'initialize', params: { protocolVersion: '1999-01-01' } }))],
  ['initialize, version array', json(message({ method: 'initialize', params: { protocolVersion: ['2025-06-18'] } }))],
  ['initialize, version number', json(message({ method: 'initialize', params: { protocolVersion: 20250618 } }))],
  ['tools/list with cursor', json(message({ method: 'tools/list', params: { cursor: 'zzz' } }))],
  ['MCP-Protocol-Version: bogus header', json(PING, { ...JSON_TYPE, 'mcp-protocol-version': 'bogus' })],
  ['Origin: https://other.example', json(PING, { ...JSON_TYPE, origin: 'https://other.example' })],
];

const TOOL_NAME = [
  ['name missing', json(toolCall(undefined, { id: 5 }))],
  ['name number', json(toolCall(7, { id: 5 }))],
  ['name array', json(toolCall(['get_post'], { id: 5 }))],
  ['name unknown', json(toolCall('delete_post', { id: 5 }))],
  ['name uppercase', json(toolCall('GET_POST', { id: 5 }))],
  ['name with trailing space', json(toolCall('get_post ', { id: 5 }))],
];

// The schema says "id" is an integer. Anything else should be refused, not turned into some post.
const getPost = (args) => json(toolCall('get_post', args));
const rawGetPost = (id) => raw(`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_post","arguments":{"id":${id}}}}`);
const GET_POST = [
  ['arguments missing', getPost(undefined)],
  ['arguments string', getPost('5')],
  ['arguments list [5]', getPost([5])],
  ['id 5 (control)', getPost({ id: 5 })],
  ['id "5"', getPost({ id: '5' })],
  ['id " 5" (leading space)', getPost({ id: ' 5' })],
  ['id "5abc"', getPost({ id: '5abc' })],
  ['id " 5 OR 1=1"', getPost({ id: ' 5 OR 1=1' })],
  ['id 5.9', getPost({ id: 5.9 })],
  ['id true', getPost({ id: true })],
  ['id [5]', getPost({ id: [5] })],
  ['id {a:1}', getPost({ id: { a: 1 } })],
  ['id null', getPost({ id: null })],
  ['id 0', getPost({ id: 0 })],
  ['id -5', getPost({ id: -5 })],
  ['id 1e3', getPost({ id: 1e3 })],
  ['id "1e1"', getPost({ id: '1e1' })],
  ['id "0x5"', getPost({ id: '0x5' })],
  ['id 9007199254740993', getPost({ id: 9007199254740993 })],
  ['id 1e400 raw JSON', rawGetPost('1e400')],
  ['id 99999999999999999999 raw JSON', rawGetPost('99999999999999999999')],
  ['extra argument post_type', getPost({ id: 5, post_type: 'any', post_status: 'draft' })],
];

// "query" is a string, "limit" an integer from 1 to 10. Extra arguments must not reach WP_Query.
const search = (args) => json(toolCall('search_posts', args));
const SEARCH_POSTS = [
  ['query missing', search({})],
  ['query number 5', search({ query: 5 })],
  ['query true', search({ query: true })],
  ['query array', search({ query: ['refund'] })],
  ['query object', search({ query: { a: 'refund' } })],
  ['query null', search({ query: null })],
  ['query spaces only', search({ query: '   ' })],
  ['query NUL byte', search({ query: 'refund\u0000x' })],
  ['query quote and backslash', search({ query: `refund' OR '1'='1\\` })],
  ['query percent and underscore', search({ query: '%_%' })],
  ['query "-refund" (exclusion)', search({ query: '-refund' })],
  ['query html', search({ query: '<script>alert(1)</script>' })],
  ['query lone surrogate', search({ query: 'refund \ud83d' })],
  ['query zero-width', search({ query: 're​fund' })],
  ['query 500 words', search({ query: Array.from({ length: 500 }, (_, index) => `w${index}`).join(' ') })],
  ['limit "3"', search({ query: 'delivery', limit: '3' })],
  ['limit 0', search({ query: 'delivery', limit: 0 })],
  ['limit -1', search({ query: 'delivery', limit: -1 })],
  ['limit 1000000', search({ query: 'delivery', limit: 1_000_000 })],
  ['limit 2.7', search({ query: 'delivery', limit: 2.7 })],
  ['limit [9]', search({ query: 'delivery', limit: [9] })],
  ['limit null', search({ query: 'delivery', limit: null })],
  ['extra argument post_status', search({ query: 'delivery', post_status: 'draft', post_type: 'any', posts_per_page: -1 })],
];

// ---------------------------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------------------------

const tally = { sent: 0, statuses: new Map(), serverErrors: [], notJson: [] };

/** Sends one case and prints one line: status, time, label, and what kind of answer came back. */
async function send(label, { method = 'POST', body, headers = {} }) {
  const started = performance.now();
  let status = 0;
  let text = '';
  try {
    const response = await fetch(url, { method, headers: { accept: 'application/json, text/event-stream', ...headers }, body });
    status = response.status;
    text = await response.text();
  } catch (error) {
    text = `FETCH FAILED: ${error.message}`;
  }
  const ms = Math.round(performance.now() - started);

  tally.sent += 1;
  tally.statuses.set(status, (tally.statuses.get(status) ?? 0) + 1);
  if (status === 0 || status >= 500) tally.serverErrors.push(label);

  console.log(`${String(status).padEnd(4)} ${String(ms).padStart(5)}ms  ${label.padEnd(46)} ${describe(label, text)}`);
}

/** One short phrase for a response body, so 100 answers can be compared by eye. */
function describe(label, text) {
  if (text === '') return '(empty body)';
  const body = parseJson(text);
  if (body === null && text.trim() !== 'null') {
    tally.notJson.push(label);
    return `NOT JSON: ${oneLine(text, 90)}`;
  }
  // An echoed id can be as long as the one we sent (1 MB in one case), so it is cut for display.
  const id = body && typeof body === 'object' && 'id' in body ? ` id=${JSON.stringify(body.id).slice(0, 60)}` : '';
  const result = body?.result;
  // A JSON-RPC error is an object with a code; anything else under "error" is shown as it came.
  if (body?.error?.code !== undefined) return `error ${body.error.code} ${JSON.stringify(body.error.message)}${id}`;
  if (result?.isError) return `tool error: ${oneLine(result.content?.[0]?.text, 70)}${id}`;
  if (result?.content) return `tool ok: ${oneLine(result.content[0]?.text, 70)}${id}`;
  if (result) return `result keys: ${Object.keys(result).join(',')}${id}`;
  return `${JSON.stringify(body).slice(0, 90)}${id}`;
}

const oneLine = (text, length) => String(text ?? '').slice(0, length).replace(/\s+/g, ' ');

async function section(title, cases) {
  console.log(`\n## ${title}`);
  for (const [label, request] of cases) await send(label, request);
}

// Log files are measured before the run so that only what this run appended is reported.
const sizeOf = (file) => (existsSync(file) ? statSync(file).size : 0);
const sizeBefore = new Map(options.log.map((file) => [file, sizeOf(file)]));

console.log(`# target ${url}`);
await section('transport', TRANSPORT);
await section('envelope', ENVELOPE);
await section('tools/call: name', TOOL_NAME);
if (options.wordpress) {
  await section('get_post: id', GET_POST);
  await section('search_posts: query and limit', SEARCH_POSTS);
}

console.log('\n## summary');
const statuses = [...tally.statuses].sort(([a], [b]) => a - b).map(([status, count]) => `${status} x${count}`).join(', ');
console.log(`${tally.sent} requests; HTTP statuses: ${statuses}`);
console.log(`5xx or no answer: ${tally.serverErrors.length ? tally.serverErrors.join('; ') : 'none'}`);
console.log(`answers that are not JSON: ${tally.notJson.length ? tally.notJson.join('; ') : 'none'}`);

for (const [file, before] of sizeBefore) {
  const appended = existsSync(file) ? readFileSync(file).subarray(before).toString('utf8') : '';
  console.log(`\n## appended to ${file} during the run: ${appended.length} bytes`);
  // Identical lines differ only by timestamp; strip it and count each distinct message once.
  const counts = new Map();
  for (const line of appended.split(/\r?\n/).filter(Boolean)) {
    const text = line.replace(/^\[[^\]]+\]\s*/, '').slice(0, 200);
    counts.set(text, (counts.get(text) ?? 0) + 1);
  }
  for (const [text, count] of counts) console.log(`  x${count}  ${text}`);
}
