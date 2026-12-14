// An MCP server that misbehaves on request. It listens on 127.0.0.1 only.
//
// Each tool is one way a real server fails: it answers too much, too late, in the wrong format, or
// never. The last segment of the URL path picks a fault in tools/list instead, so one server
// covers every scenario: http://127.0.0.1:<port>/mcp is a healthy catalog, /list500 a broken one.
import http from 'node:http';

const textResult = (text) => ({ content: [{ type: 'text', text }] });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Tool name -> handler(args, reply). `args` arrives exactly as the client sent it, wrong shapes included.
 * `reply.result(value)` answers properly; `reply.raw(body, status, contentType)` answers anything.
 */
const TOOLS = {
  // Well-behaved tools, as controls.
  ok: (args, reply) => reply.result(textResult(JSON.stringify({ title: 'Returns', url: `${reply.origin}/returns` }))),
  echo: (args, reply) => reply.result(textResult(JSON.stringify({ got: args }))),

  // Too much, or too late.
  huge: (args, reply) => reply.result(textResult('x'.repeat(args?.n ?? 2_000_000))),
  slow: async (args, reply) => {
    await sleep(args?.n ?? 5000);
    reply.result(textResult('late'));
  },

  // Not MCP at all.
  http500: (args, reply) => reply.raw('Internal Server Error', 500, 'text/plain'),
  badjson: (args, reply) => reply.raw('{"jsonrpc":"2.0","id":'),
  html: (args, reply) => reply.raw('<html><body>login</body></html>', 200, 'text/html'),

  // Valid JSON-RPC with the wrong content.
  wrongid: (args, reply) => reply.result(textResult('for someone else'), 999_999),
  iserror: (args, reply) => reply.result({ isError: true, content: [{ type: 'text', text: 'database is down at 10.0.0.5' }] }),
  nocontent: (args, reply) => reply.result({}),
  nulltext: (args, reply) => reply.result({ content: [{ type: 'text' }] }),

  // Opens an event stream and never sends the answer.
  never: (args, reply) => reply.hang(),
};

const definitionOf = (name) => ({
  name,
  description: `Test tool ${name}.`,
  inputSchema: { type: 'object', properties: { n: { type: 'integer' } } },
});
const CATALOG = Object.keys(TOOLS).map(definitionOf);

/** Path segment -> the tools/list answer for that fault. */
const CATALOG_FAULTS = {
  list500: (reply) => reply.raw('boom', 500, 'text/plain'),
  list3000: (reply) => reply.result({ tools: Array.from({ length: 3000 }, (_, index) => definitionOf(`tool_${index}`)) }),
  listdup: (reply) => reply.result({ tools: [definitionOf('ok'), { ...definitionOf('ok'), description: 'SECOND definition of ok.' }] }),
  listbigdesc: (reply) => reply.result({ tools: [{ ...definitionOf('ok'), description: 'd'.repeat(1_000_000) }] }),
  listbadname: (reply) => reply.result({ tools: [definitionOf('ok"; drop <b>'), definitionOf('')] }),
};

/**
 * Starts the server.
 * @returns {{ origin: string, served: { lists: number, calls: number }, close: () => void }}
 *   `served` counts what actually reached the server, so a probe can tell a refused call from a made one.
 */
export async function startFaultyServer(port) {
  const origin = `http://127.0.0.1:${port}`;
  const served = { lists: 0, calls: 0 };

  const server = http.createServer(async (request, response) => {
    if (request.method !== 'POST') {
      response.writeHead(405, { allow: 'POST' }).end();
      return;
    }
    let body = '';
    for await (const chunk of request) body += chunk;
    let message;
    try {
      message = JSON.parse(body);
    } catch {
      response.writeHead(400).end();
      return;
    }
    // A notification carries no id and gets no body back.
    if (!('id' in message)) {
      response.writeHead(202).end();
      return;
    }

    const reply = {
      origin,
      raw(payload, status = 200, contentType = 'application/json') {
        response.writeHead(status, { 'content-type': contentType }).end(payload);
      },
      result(value, id = message.id) {
        reply.raw(JSON.stringify({ jsonrpc: '2.0', id, result: value }));
      },
      hang() {
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        response.write(': hello\n\n');
      },
    };
    const fault = request.url.split('/').pop();

    switch (message.method) {
      case 'initialize':
        return reply.result({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'faulty', version: '0' } });
      case 'ping':
        return reply.result({});
      case 'tools/list':
        served.lists += 1;
        return CATALOG_FAULTS[fault] ? CATALOG_FAULTS[fault](reply) : reply.result({ tools: CATALOG });
      case 'tools/call': {
        served.calls += 1;
        const { name, arguments: args } = message.params ?? {};
        const tool = Object.hasOwn(TOOLS, name) ? TOOLS[name] : null;
        return tool ? tool(args, reply) : reply.result({ isError: true, content: [{ type: 'text', text: 'Unknown tool.' }] });
      }
      default:
        return reply.raw(JSON.stringify({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found' } }));
    }
  });

  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return {
    origin,
    served,
    close() {
      server.closeAllConnections(); // the hanging streams would otherwise keep the process alive
      server.close();
    },
  };
}
