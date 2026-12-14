// The streaming answer guard on an ordinary answer that contains one construct left open.
//
//   node probes/guard-stream.mjs
//
// guard-timing.mjs found the streaming check slow on repeated "<a href=". This probe asks whether
// that matters for real answers. It does: one stray "<b" in otherwise plain prose is enough. From
// that point on every new piece makes the guard re-read the text from the open "<", so the total
// work grows with the square of the answer's length. Doubling the answer should double the time;
// here it quadruples it. No network is used.
import { loadCore } from '../lib/config.mjs';

const { createChatGuard } = await loadCore();
globalThis.location = { origin: 'https://shop.example' }; // the guards read the site's origin from the page

const SIZES = [2_000, 4_000, 8_000, 16_000, 32_000];
// Models stream a few characters at a time; 4 and 16 bracket what a wallet delivers.
const PIECE_SIZES = [16, 4];

const SENTENCE = 'The table ships in two boxes and takes about twenty minutes to assemble with the included key. ';
const prose = (size) => SENTENCE.repeat(Math.ceil(size / SENTENCE.length)).slice(0, size);

// An opening that a model can plausibly write, followed by nothing but prose.
const ANSWERS = {
  'prose only (control)': (n) => prose(n),
  'prose after `<a href="`  (tag never closed)': (n) => 'In HTML you write <a href="/returns" and then ' + prose(n),
  'prose after `<!--`       (comment never closed)': (n) => 'Add a marker <!-- like this and then ' + prose(n),
  'prose after `[terms](`   (link never closed)': (n) => 'See [terms](/terms and then ' + prose(n),
  'prose after `<b`         (tag never closed)': (n) => 'When a <b and c hold, ' + prose(n),
  'repeated `<a href=`      (worst case found)': (n) => '<a href='.repeat(Math.ceil(n / 8)).slice(0, n),
};

/** Streams `text` through a fresh guard. Returns the total time, the slowest single check, the verdict. */
function streamThrough(text, pieceSize) {
  const stream = createChatGuard({}).answerStream();
  const started = performance.now();
  let slowest = 0;
  let verdict;
  for (let at = 0; at < text.length; at += pieceSize) {
    const before = performance.now();
    verdict = stream.add(text.slice(at, at + pieceSize));
    slowest = Math.max(slowest, performance.now() - before);
    if (!verdict.ok) break;
  }
  return { total: performance.now() - started, slowest, verdict };
}

for (const pieceSize of PIECE_SIZES) {
  console.log(`\n## pieces of ${pieceSize} characters: total ms of all checks (slowest single check) at ${SIZES.join(' / ')} characters`);
  for (const [name, answerOf] of Object.entries(ANSWERS)) {
    const runs = SIZES.map((size) => streamThrough(answerOf(size), pieceSize));
    const cells = runs.map((run) => `${run.total.toFixed(0).padStart(6)} (${run.slowest.toFixed(1)})`).join(' ');
    const last = runs.at(-1).verdict;
    console.log(`${name.padEnd(50)}${cells}  ${last.ok ? 'ok' : `stopped:${last.reason}`}`);
  }
}
