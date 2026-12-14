// A minimal JSON-RPC client for MCP over HTTP.
//
// It is deliberately not the official SDK: a probe has to see the raw status, the raw body and the
// time each request took, and it has to be able to send what a well-behaved client never would.
import { assertLocal } from './config.mjs';

// A Streamable HTTP server may answer with JSON or with an event stream; a client must accept both.
const ACCEPT = 'application/json, text/event-stream';

/**
 * Sends one JSON-RPC request.
 * @returns {{ status: number, ms: number, json: any, text: string }} json is null when the body is not JSON.
 */
export async function rpc(url, method, params) {
  const started = performance.now();
  const response = await fetch(assertLocal(url), {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: ACCEPT },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const text = await response.text();
  const ms = Math.round(performance.now() - started);
  return { status: response.status, ms, json: parseJson(text), text };
}

/**
 * Calls one tool and flattens its text blocks.
 * toolText is what the model would read; isError tells a tool-level failure from a protocol one.
 */
export async function callTool(url, name, args) {
  const answer = await rpc(url, 'tools/call', { name, arguments: args });
  const blocks = answer.json?.result?.content ?? [];
  return {
    ...answer,
    toolText: blocks.map((block) => block.text ?? '').join(''),
    isError: answer.json?.result?.isError === true,
  };
}

/** JSON.parse that answers null instead of throwing. */
export function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
