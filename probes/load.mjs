// Throughput and request-size limits of the two local MCP servers.
//
//   node probes/load.mjs
//
// The hardening skill of AI Connect asks an MCP endpoint for a per-address rate limit and a 16 KB
// body cap. This probe measures what the shipped servers do instead: how many requests a second
// they answer without a single 429, and how large a body they accept.
import { targets } from '../lib/config.mjs';
import { callTool, rpc } from '../lib/mcp-client.mjs';

/** The value at quantile q (0..1) of a list of numbers. */
function quantile(values, q) {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
}

/**
 * Sends `total` requests with `concurrency` in flight at once and reports latency and statuses.
 * Workers pull from one shared counter, so the concurrency stays constant until the work runs out.
 */
async function burst(total, concurrency, request) {
  const latencies = [];
  const outcomes = new Map();
  const count = (outcome) => outcomes.set(outcome, (outcomes.get(outcome) ?? 0) + 1);
  let claimed = 0;

  const worker = async () => {
    while (claimed < total) {
      claimed += 1;
      try {
        const answer = await request();
        latencies.push(answer.ms);
        count(answer.status);
      } catch (error) {
        // A refused or reset connection is a result too: record its code instead of stopping.
        count(error.cause?.code ?? error.message);
      }
    }
  };

  const started = performance.now();
  await Promise.all(Array.from({ length: concurrency }, worker));
  const seconds = (performance.now() - started) / 1000;

  return `${total} requests, ${concurrency} at once: ${seconds.toFixed(1)} s, ${(total / seconds).toFixed(0)} req/s, `
    + `p50 ${quantile(latencies, 0.5)} ms, p95 ${quantile(latencies, 0.95)} ms, max ${Math.max(...latencies)} ms, `
    + `statuses ${JSON.stringify(Object.fromEntries(outcomes))}`;
}

/** One tools/call whose body is padded to about `kilobytes` with an argument the tool ignores. */
const padded = (url, name, args, kilobytes) =>
  rpc(url, 'tools/call', { name, arguments: { ...args, pad: 'x'.repeat(kilobytes * 1024) } });

console.log('## example server (Node): tools/call search_books');
for (const concurrency of [1, 20, 100]) {
  console.log(await burst(1000, concurrency, () => callTool(targets.example, 'search_books', { mood: 'calm' })));
}

console.log('\n## example server: request body size');
for (const kilobytes of [16, 64, 1024, 3800, 8192]) {
  const answer = await padded(targets.example, 'search_books', { mood: 'calm' }, kilobytes);
  console.log(`${String(kilobytes).padStart(5)} KB -> HTTP ${answer.status} in ${answer.ms} ms: ${answer.text.slice(0, 110)}`);
}

// PHP's built-in server handles one request at a time, so these numbers describe this test setup,
// not WordPress in production. What carries over is the absence of any 429.
console.log('\n## WordPress plugin (PHP built-in server, SQLite): tools/call search_posts');
for (const concurrency of [1, 10]) {
  console.log(await burst(300, concurrency, () => callTool(targets.wordpress, 'search_posts', { query: 'refund' })));
}

console.log('\n## WordPress plugin: request body size');
for (const kilobytes of [1024, 8192]) {
  const answer = await padded(targets.wordpress, 'search_posts', { query: 'refund' }, kilobytes);
  console.log(`${String(kilobytes).padStart(5)} KB -> HTTP ${answer.status} in ${answer.ms} ms`);
}
