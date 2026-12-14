// What the WordPress plugin's tools hand the model for ordinary pages.
//
//   node probes/wp-content.mjs
//
// Three questions, each about the gap between what a page says and what the model gets to read:
//   1. a page longer than the plugin's 8 000 character cut;
//   2. a page with markup a browser hides but a text extractor keeps;
//   3. the questions visitors type, against a search that needs every word to match.
// The pages come from fixtures/wordpress/seed.php.
import { targets } from '../lib/config.mjs';
import { callTool, parseJson } from '../lib/mcp-client.mjs';
import { pageId } from '../lib/wordpress.mjs';

const WP = targets.wordpress;
const heading = (title) => console.log(`\n## ${title}`);

// --- 1. The long page: its one important fact sits after 10 000 characters of filler. ----------
heading('1. get_post on a 10 258 character page whose price is in the last paragraph');
const priceList = parseJson((await callTool(WP, 'get_post', { id: await pageId('price-list') })).toolText);
console.log(`keys returned:            ${Object.keys(priceList).join(', ')}`);
console.log(`content length:           ${priceList.content.length}`);
console.log(`contains "1490 EUR":      ${priceList.content.includes('1490 EUR')}`);
console.log(`last 60 characters:       ${JSON.stringify(priceList.content.slice(-60))}`);

// The search index has no such cut: the page is found by words the model can never read.
const byHiddenWord = await callTool(WP, 'search_posts', { query: 'ZEBRA-TAIL-7731' });
console.log(`search for the cut text:  ${byHiddenWord.toolText.slice(0, 160)}`);

// --- 2. Markup: an unregistered shortcode, an HTML comment, a display:none paragraph. ----------
heading('2. get_post on a page with a leftover shortcode, a comment and a hidden paragraph');
const gallery = parseJson((await callTool(WP, 'get_post', { id: await pageId('gallery-page') })).toolText);
console.log(`content the model reads:  ${JSON.stringify(gallery.content)}`);

// --- 3. Recall: keyword queries next to the same question as a visitor would type it. ----------
const QUESTIONS = [
  'opening hours', 'When are you open on Sundays?', 'are you open on sunday', 'What time do you close on Saturday?',
  'return policy', 'Can I return an item?', 'how do refunds work', 'refund',
  'shipping cost', 'How much does shipping cost in Estonia?', 'delivery price', 'free shipping',
  'phone number', 'contact', 'dining table price', 'How much is the Tallinn dining table?',
  'שעות פתיחה', 'מתי אתם פתוחים?',
];
// Cyrillic queries are left out on purpose: SQLite's LIKE ignores case for ASCII only, so on this
// test database "доставка" misses "Доставка" for a reason that MySQL in production does not share.
heading('3. search_posts recall (every question has its answer on one of the seeded pages)');
let hits = 0;
for (const query of QUESTIONS) {
  const found = parseJson((await callTool(WP, 'search_posts', { query })).toolText);
  const titles = Array.isArray(found) ? found.map((post) => post.title).join(' | ') : '';
  if (titles) hits += 1;
  console.log(`${titles ? 'HIT ' : 'MISS'}  ${JSON.stringify(query)}${titles ? ` -> ${titles}` : ''}`);
}
console.log(`\n${hits} hits, ${QUESTIONS.length - hits} misses out of ${QUESTIONS.length}`);
