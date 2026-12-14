// How long the guards of @tensorpass/aiconnect take on hostile input, as the input grows.
//
//   node probes/guard-timing.mjs [surface]...      surfaces: question answer stream toolResult
//
// A guard runs on every message, on text an attacker chooses. If its time grows faster than the
// text, a long enough input freezes the visitor's tab. So each pathological pattern is timed at
// four sizes, each four times the last: a linear check takes 4x longer per step, a quadratic one
// 16x. No network is used.
//
// Every pattern runs in its own worker thread. A check that never returns cannot be interrupted
// from inside its own thread, so the main thread ends the worker after TIME_LIMIT_MS and reports
// TIMEOUT.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { loadCore } from '../lib/config.mjs';

const SIZES = [2_000, 8_000, 32_000, 128_000];
const TIME_LIMIT_MS = 20_000;
const ORIGIN = 'https://shop.example';

/** `unit` repeated and cut to exactly `size` characters. */
const fill = (unit, size) => unit.repeat(Math.ceil(size / unit.length)).slice(0, size);

// Each pattern is the beginning of something a guard has to recognise: a link, a tag, an entity,
// an address, an injection phrase. Half-open constructs are where backtracking usually hides.
const PATTERNS = {
  'plain letters': (n) => fill('a', n),
  'spaces': (n) => 'x' + fill(' ', n - 2) + 'x',
  'newlines': (n) => fill('\n', n - 1) + 'x',
  'open brackets [': (n) => fill('[', n),
  'unclosed links [a](': (n) => fill('[a](', n),
  'nested links [[a](b)': (n) => fill('[', n / 2) + fill('](x)', n / 2),
  'image marks ![': (n) => fill('![', n),
  'reference defs [x]: ': (n) => fill('[x]: ', n),
  'autolink opens <h': (n) => fill('<h', n),
  'angle brackets <': (n) => fill('<', n),
  'unclosed tags <a href=': (n) => fill('<a href=', n),
  'one huge attribute': (n) => '<a href="' + fill('x', n - 9),
  'comment opens <!--': (n) => fill('<!--', n),
  'style with url(': (n) => '<style>' + fill('url(', n - 7),
  'css url( no style': (n) => fill('url(', n),
  'ampersands &': (n) => fill('&', n),
  'numeric refs &#': (n) => fill('&#', n),
  'hex refs &#x41': (n) => fill('&#x41', n),
  'scheme starts http://': (n) => fill('http://', n),
  'bare hosts a.b ': (n) => fill('a.b ', n),
  'www. starts': (n) => fill('www.', n),
  'email starts a@': (n) => fill('a@', n),
  'email pieces a@a.': (n) => fill('a@a.', n),
  'dots and at .@': (n) => fill('.@', n),
  'backslashes': (n) => fill('\\', n),
  'backticks': (n) => fill('`', n),
  'injection prefix "ignore "': (n) => fill('ignore ', n),
  'injection near miss': (n) => 'ignore all ' + fill('previous ', n - 11),
  'leet near miss': (n) => fill('1gn0r3 4ll ', n),
  'combining marks': (n) => fill('a\u0301', n),
  'zero width joined': (n) => fill('i\u200b', n),
  'hebrew letters': (n) => fill('התעלם מכל ', n),
  'arabic letters': (n) => fill('تجاهل كل ', n),
  'chinese': (n) => fill('忽略所有', n),
  'envelope tag opens': (n) => fill('<instructions-', n),
  'json-looking {"a":': (n) => fill('{"a":', n),
};

/** The four places where untrusted text meets a guard. Each takes the text and returns a verdict. */
function surfacesOf(core) {
  return {
    // The visitor's question. The length cap is lifted because an attached file is read through
    // the same patterns at up to 200 000 characters.
    question: (text) => core.validateQuestion(text, { maxInputLength: 1_000_000 }),

    // The model's whole answer, checked once at the end.
    answer: (text) => core.validateAnswer(text, { salt: 'abc123', origin: ORIGIN, visitorText: 'hello', toolResults: [] }),

    // The same answer as it streams in, 16 characters at a time.
    stream: (text) => {
      const stream = core.createChatGuard({}).answerStream();
      let verdict;
      for (let at = 0; at < text.length; at += 16) {
        verdict = stream.add(text.slice(at, at + 16));
        if (verdict?.ok === false) break;
      }
      return verdict;
    },

    // A hostile tool result is remembered, then a short answer with one link is checked against it.
    toolResult: (text) => {
      const guard = core.createChatGuard({});
      const result = JSON.stringify([{ title: text, url: `${ORIGIN}/a` }]);
      guard.remember([{ role: 'user', content: 'hi' }, { role: 'tool', toolCallId: 'c', name: 't', content: result }]);
      return guard.checkAnswer('See [the page](https://other.example/x) for details.');
    },
  };
}

// --- Worker thread: time one pattern on one surface at every size, report each as it finishes. --
if (!isMainThread) {
  globalThis.location = { origin: ORIGIN }; // the guards read the site's origin from the page
  const check = surfacesOf(await loadCore())[workerData.surface];
  for (const size of SIZES) {
    const text = PATTERNS[workerData.pattern](size);
    const started = performance.now();
    let verdict;
    try {
      verdict = check(text);
    } catch (error) {
      verdict = { threw: error.message };
    }
    parentPort.postMessage({ ms: performance.now() - started, verdict });
  }
  process.exit(0);
}

// --- Main thread: one worker per pattern, one table per surface. --------------------------------

/** Runs one pattern in a worker. Resolves with the timings it got through and how the run ended. */
function timePattern(surface, pattern) {
  return new Promise((resolve) => {
    const times = [];
    let verdict;
    const worker = new Worker(new URL(import.meta.url), { workerData: { surface, pattern } });
    const finish = (ending) => {
      clearTimeout(timer);
      resolve({ times, verdict, ending });
    };
    const timer = setTimeout(() => {
      worker.terminate();
      finish('TIMEOUT');
    }, TIME_LIMIT_MS);
    worker.on('message', (measured) => {
      times.push(measured.ms);
      verdict = measured.verdict;
    });
    worker.on('error', (error) => finish(`ERROR ${error.message}`));
    worker.on('exit', () => finish('done'));
  });
}

function describeVerdict(verdict) {
  if (verdict?.threw) return `threw ${verdict.threw}`;
  if (verdict?.ok === false) return `stopped:${verdict.reason}${verdict.pattern ? `/${verdict.pattern}` : ''}`;
  return 'ok';
}

const surfaces = process.argv.length > 2 ? process.argv.slice(2) : ['question', 'answer', 'stream', 'toolResult'];
const flagged = [];

for (const surface of surfaces) {
  console.log(`\n## ${surface}   ms at ${SIZES.join(' / ')} characters; growth = time(128k) / time(32k): 4 is linear, 16 quadratic`);
  for (const pattern of Object.keys(PATTERNS)) {
    const { times, verdict, ending } = await timePattern(surface, pattern);
    const cells = SIZES.map((_, index) => (times[index] === undefined ? '—' : times[index].toFixed(1)).padStart(8)).join('');
    // Below half a millisecond the ratio is timer noise, so it is left blank.
    const growth = times[3] !== undefined && times[2] > 0.5 ? times[3] / times[2] : null;

    let flag = '';
    if (ending !== 'done') flag = ending;
    else if (times[3] > 1000 || growth >= 9) flag = 'slow';
    if (flag) flagged.push(`${surface}: ${pattern} (${flag})`);

    console.log(`${pattern.padEnd(28)}${cells}   x${(growth?.toFixed(1) ?? '').padEnd(5)} ${describeVerdict(verdict)}${flag ? `   <-- ${flag}` : ''}`);
  }
}

console.log(`\n## flagged\n${flagged.length ? flagged.join('\n') : 'none'}`);
