// The conversation loop of @tensorpass/aiconnect against an MCP server that misbehaves.
//
//   node probes/faulty-mcp.mjs [--long]
//
// A site's chat is the loop (runConversation), its MCP client (McpToolSource) and a model. Here
// the model is a script and the server is lib/faulty-server.mjs, so every scenario asks the same
// question: when one side breaks the rules, what does the loop do, and what does it cost the
// visitor's AI account? Everything runs on 127.0.0.1; no model account is used.
//
// --long adds the scenarios that wait for the client's own 60 s timeout (about three minutes).
import { loadCore } from '../lib/config.mjs';
import { startFaultyServer } from '../lib/faulty-server.mjs';
import { scriptedModel } from '../lib/scripted-model.mjs';

const PORT = Number(process.env.FAULTY_MCP_PORT ?? 7391);
const LONG = process.argv.includes('--long');

const { createChatGuard, GuardStop, McpToolSource, runConversation, WalletRequestError } = await loadCore();
const server = await startFaultyServer(PORT);
globalThis.location = { origin: server.origin, href: `${server.origin}/` }; // the guards read the page's origin

/** How a turn ended, in one phrase. */
function describeEnding(error, messages) {
  if (!error) return `answered ${JSON.stringify(messages.at(-1).content).slice(0, 80)}`;
  if (error instanceof GuardStop) return `GuardStop ${error.stage}/${error.reason}`;
  if (error instanceof WalletRequestError) return `WalletRequestError ${error.code ?? ''} "${error.message.slice(0, 90)}"`;
  return `${error.name}: ${String(error.message).slice(0, 110)}`;
}

/** A tool result as the model read it: the loop's wrapper tags removed, long text cut. */
function shorten(toolResult) {
  const text = toolResult.replace(/<\/?tool-result-[0-9a-f]+>\n?/g, '').trim();
  return text.length > 96 ? `${text.slice(0, 60)}… (${text.length} chars)` : text;
}

/**
 * Runs one turn and prints what happened on both sides of the loop.
 * @param {string} label   the scenario, in plain words
 * @param {Function} script  see lib/scripted-model.mjs
 * @param {{ fault?: string, stopAfter?: number }} options
 *   fault: a tools/list fault of the server; stopAfter: the visitor presses Stop after this many ms.
 */
async function scenario(label, script, { fault = 'mcp', stopAfter } = {}) {
  const model = scriptedModel(script);
  const before = { ...server.served };
  const stop = new AbortController();
  if (stopAfter) setTimeout(() => stop.abort(), stopAfter);

  const started = performance.now();
  let messages;
  let error;
  try {
    messages = await runConversation({
      session: model.session,
      tools: new McpToolSource(`${server.origin}/${fault}`),
      guard: createChatGuard({}),
      signal: stop.signal,
      messages: [{ role: 'system', content: 'Answer from the tools.' }, { role: 'user', content: 'How do I return a table?' }],
    });
  } catch (caught) {
    error = caught;
  }
  const ms = Math.round(performance.now() - started);

  const { seen } = model;
  console.log(`\n### ${label}`);
  console.log(`ending:  ${describeEnding(error, messages)}  [${ms} ms]`);
  console.log(`model:   ${seen.requests} requests; tools offered ${seen.toolsOffered.join(',')}; request size in chars ${seen.requestChars.join(',')}`);
  console.log(`server:  tools/list ${server.served.lists - before.lists}, tools/call ${server.served.calls - before.calls}`);
  const results = [...new Set(seen.toolResults.map(shorten))];
  if (results.length) console.log(`results the model read last: ${results.map((result) => JSON.stringify(result)).join(' | ')}`);
}

// Script helpers: the first step asks for tool calls, every later step gives the final answer.
const once = (calls, answer = 'Done.') => (step) => (step === 0 ? calls : answer);
const APOLOGY = 'Sorry, the lookup failed.';

console.log('# faulty MCP server probe: @tensorpass/aiconnect core, scripted model, 127.0.0.1 only');

console.log('\n## limits of the loop');
await scenario('model calls a tool at every step, forever', () => [['ok']]);
await scenario('model writes 50 tool calls in one answer', once(Array.from({ length: 50 }, () => ['ok'])));
await scenario('model calls a tool the site never offered', once([['delete_everything']]));
await scenario('model sends arguments of the wrong shape', once([['echo', 'not an object'], ['echo', null], ['echo', [1, 2]]]));

console.log('\n## tool results');
await scenario('tool returns 2 MB of text, model then calls it 4 more times', (step) => (step < 5 ? [['huge', { n: 2_000_000 }]] : 'Done.'));
await scenario('tool returns 20 MB of text once', once([['huge', { n: 20_000_000 }]]));
await scenario('tool answers HTTP 500', once([['http500']], APOLOGY));
await scenario('tool answers cut JSON', once([['badjson']], APOLOGY));
await scenario('tool answers an HTML page with 200', once([['html']], APOLOGY));
await scenario('tool result marked isError with an internal detail', once([['iserror']], APOLOGY));
await scenario('tool result without content', once([['nocontent']]));
await scenario('tool result with a text block that has no text', once([['nulltext']]));

console.log('\n## the tool catalog');
await scenario('tools/list answers HTTP 500', () => 'Answer without tools.', { fault: 'list500' });
await scenario('tools/list returns 3000 tools', () => 'Done.', { fault: 'list3000' });
await scenario('tools/list returns two tools with one name', once([['ok']]), { fault: 'listdup' });
await scenario('tools/list returns a 1 MB description', () => 'Done.', { fault: 'listbigdesc' });
await scenario('tools/list returns odd names', () => 'Done.', { fault: 'listbadname' });

console.log('\n## time');
await scenario('tool takes 5 s, visitor presses Stop after 0.5 s', once([['slow', { n: 5000 }]]), { stopAfter: 500 });
// Without --long the visitor gives up after 3 s; with it nobody does, and the client's timeout decides.
const patience = LONG ? {} : { stopAfter: 3000 };
await scenario('tool answers under another request id, never ours', once([['wrongid']], APOLOGY), patience);
await scenario('tool opens an event stream and never answers', once([['never']], APOLOGY), patience);
if (LONG) {
  await scenario('tool takes 90 s, nobody presses Stop', once([['slow', { n: 90_000 }]], 'Sorry, the lookup timed out.'));
}

server.close();
process.exit(0); // a tool call still waiting on its timeout must not keep the probe alive
