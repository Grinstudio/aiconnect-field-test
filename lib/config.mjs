// Where the probes point, and the one rule every probe obeys: loopback targets only.
//
// The probes send malformed, oversized and bursty traffic. That is fair against a server on
// your own machine and never against anyone else's, so the rule lives in code, not in a README.
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** MCP endpoints under test. Override with environment variables when your ports differ. */
export const targets = {
  // The WordPress plugin (integrations/wordpress/aiconnect) on a local site.
  wordpress: process.env.WP_MCP_URL ?? 'http://localhost:5046/wp-json/aiconnect/v1/mcp',
  // The Node example server (examples/web-components).
  example: process.env.EXAMPLE_MCP_URL ?? 'http://localhost:7107/api/mcp',
  // The demo app (apps/demo).
  demo: process.env.DEMO_MCP_URL ?? 'http://localhost:4605/api/mcp',
};

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Returns the URL unchanged, or throws when it leaves this machine. */
export function assertLocal(url) {
  const { protocol, hostname } = new URL(url);
  if (protocol !== 'http:' || !LOOPBACK_HOSTS.has(hostname)) {
    throw new Error(`Refusing ${url}: these probes run against http://localhost only.`);
  }
  return url;
}

/** Resolves a target name ("wordpress") or a full URL to a checked local URL. */
export function resolveTarget(nameOrUrl) {
  return assertLocal(targets[nameOrUrl] ?? nameOrUrl);
}

/**
 * Imports the built core package of an AI Connect checkout.
 * AICONNECT_DIR names the checkout; by default it is ./aiconnect next to this repository's files.
 */
export async function loadCore() {
  const checkout = resolve(process.env.AICONNECT_DIR ?? 'aiconnect');
  const entry = join(checkout, 'packages', 'core', 'dist', 'index.js');
  if (!existsSync(entry)) {
    throw new Error(`No built core package at ${entry}. Clone AI Connect, run "npm ci && npm run build", and set AICONNECT_DIR.`);
  }
  return import(pathToFileURL(entry).href);
}
