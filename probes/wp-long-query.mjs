// What search_posts answers as the query grows.
//
//   node probes/wp-long-query.mjs
//
// The query is made of a word no post contains, so the only honest answer at every length is
// "no match". WP_Query silently drops a search term longer than 1 600 bytes and then runs with no
// search at all, which the plugin passes on as ten "matches".
import { targets } from '../lib/config.mjs';
import { callTool, parseJson } from '../lib/mcp-client.mjs';

const WORD = 'zzqqxxnomatch';
// Both sides of the 1 600 byte limit, and far beyond it.
const LENGTHS = [13, 200, 1000, 1599, 1600, 1601, 2000, 20_000];

/** A query of exactly `length` characters built from the word, with no trailing space. */
function queryOf(length) {
  const repeated = `${WORD} `.repeat(Math.ceil(length / (WORD.length + 1)));
  return repeated.slice(0, length).trimEnd().padEnd(length, 'z');
}

for (const length of LENGTHS) {
  const answer = await callTool(targets.wordpress, 'search_posts', { query: queryOf(length), limit: 10 });
  const posts = parseJson(answer.toolText);
  const summary = Array.isArray(posts)
    ? `${posts.length} posts: ${posts.map((post) => `${post.id}:${post.title}`).join(' | ')}`
    : answer.toolText;
  console.log(`${String(length).padStart(5)} chars -> isError=${answer.isError}  ${summary.slice(0, 300)}`);
}
