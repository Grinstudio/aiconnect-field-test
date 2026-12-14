# AI Connect field test

An independent test of [TensorPass AI Connect](https://github.com/tensorpass/aiconnect) at commit
[`87cf488`](https://github.com/tensorpass/aiconnect/commit/87cf48898ed4935c4781b8d8deddea3ca0003a9b)
(monorepo 0.1.22, WordPress plugin 0.2.1): the probes I wrote, their raw output, and a patch for
the plugin.

AI Connect puts an AI chat on a website. The chat runs on the visitor's own AI account and reads the
site through MCP tools. I tested it the way a site owner would meet it: installed the WordPress
plugin on a small shop site, asked what visitors ask, then sent everything a visitor, a model or a
broken server could send by mistake or on purpose.

Every number below comes from a file in [`evidence/`](evidence/), and every file there was produced
by a command in this repository.

## Findings

| # | Finding | Reproduce | Evidence |
|---|---|---|---|
| 1 | **The project's own pen test fails on its own servers.** `pentest.mjs --mcp` gives 22/26 on the WordPress plugin (no `maxLength`, no `maximum`, an oversized query is not refused, no rate limit) and 4/5 on the example server (no rate limit). | upstream `pentest.mjs --mcp <url>` | [pentest-wordpress.txt](evidence/pentest-wordpress.txt), [pentest-example.txt](evidence/pentest-example.txt) |
| 2 | **A search longer than 1 600 bytes returns unrelated posts as matches.** `WP_Query` drops the over-long term and searches for nothing; the plugin passes the latest posts on as results. At 1 600 characters the answer is "no match", at 1 601 it is every post on the site. | `npm run wp:long-query` | [wp-long-query.txt](evidence/wp-long-query.txt) |
| 3 | **Tool arguments are cast, not checked.** `get_post` with `id: true`, `[5]` or `{"a":1}` returns post 1; `"5abc"` returns post 5; `"1e1"` returns post 10. `search_posts` with a list as `query` searches for the word "Array" and writes a PHP warning to the site's log. | `npm run fuzz:wordpress` | [mcp-fuzz-wordpress.txt](evidence/mcp-fuzz-wordpress.txt) |
| 4 | **`get_post` cuts a page at 8 000 characters and does not say so.** The tool is described as reading a page "in full". On a 10 258 character price list the model never sees the price, while `search_posts` still finds the page by the text that was cut. | `npm run wp:content` (part 1) | [wp-content.txt](evidence/wp-content.txt) |
| 5 | **Text a browser hides reaches the model.** The shortcode of a plugin that is no longer installed arrives with its attributes, and so does a `display:none` paragraph. | `npm run wp:content` (part 2) | [wp-content.txt](evidence/wp-content.txt) |
| 6 | **Search misses the questions visitors type.** `search_posts` needs every word to match: 7 hits and 11 misses on 18 questions whose answers are on the site. "refund" finds the returns page; "how do refunds work" does not. | `npm run wp:content` (part 3) | [wp-content.txt](evidence/wp-content.txt) |
| 7 | **The streaming answer guard is quadratic after one unclosed tag.** After a stray `<b` in plain prose, each new piece makes the guard re-read the answer from that tag: 36 / 136 / 581 / 2 287 / 9 302 ms at 2k / 4k / 8k / 16k / 32k characters, against 31 ms for the same prose without the tag. | `npm run guard:stream` | [guard-stream.txt](evidence/guard-stream.txt), [guard-timing.txt](evidence/guard-timing.txt) |
| 8 | **Tool result text has no size budget.** A 2 MB result goes to the model whole and is sent again at every step: the six requests of one turn carry 0, 2, 4, 6, 8 and 10 MB. A 20 MB result passes too. The visitor's account pays for all of it. | `npm run faulty-mcp` | [faulty-mcp.txt](evidence/faulty-mcp.txt) |
| 9 | **The example server has no rate limit and accepts 3.8 MB bodies.** It answers 1 000 requests at 100 in flight without one 429. The project's hardening skill asks for a per-address limit and a 16 KB cap. | `npm run load` | [load.txt](evidence/load.txt) |

[`patches/wordpress-schema-bounds-and-truncated.patch`](patches/wordpress-schema-bounds-and-truncated.patch)
fixes findings 2, 3 and 4 and the schema part of 1 in 74 lines. With it the pen test gives 25/26
(the rate limit is a design decision for the maintainers), wrong argument types get a tool error,
the PHP warning is gone, and a cut page says `"truncated": true` with its full length. The "after"
runs are in [pentest-wordpress-patched.txt](evidence/pentest-wordpress-patched.txt),
[mcp-fuzz-wordpress-patched.txt](evidence/mcp-fuzz-wordpress-patched.txt) and
[wp-long-query-patched.txt](evidence/wp-long-query-patched.txt).

Security-relevant observations are not in this repository. They go to the maintainers privately, as
the project's `SECURITY.md` asks.

## What held

A test report that lists only failures misleads. These did what they promise:

- Build and the project's test suite: 1 287 of 1 287 pass. `pentest.mjs --unit`: 97 of 97.
  `npm audit --audit-level=high`, lint and typecheck exit 0 ([ci-checks.txt](evidence/ci-checks.txt)).
- 96 malformed requests to the WordPress endpoint and 51 to the example server: not one 5xx and not
  one answer that is not JSON. Broken envelopes get `-32600`; unsupported HTTP methods are refused.
- The conversation loop keeps its limits against a model that never stops: 6 requests to the model,
  8 tool calls in one answer, the last step offered no tools. A tool the site never offered is not
  called. Stop ends a hanging tool call in half a second; without Stop the client gives up after 60 s.
- A server that answers HTTP 500, cut JSON, an HTML page or `isError` becomes a short "Tool error"
  for the model. The turn goes on.
- The guards for the question, the whole answer and tool results stay linear on 36 hostile patterns
  up to 128 000 characters. Only the streaming check is flagged (finding 7).

## Reproduce

Requirements: Node 22 or newer. The WordPress probes also need PHP 8.3. No dependencies to install.

```sh
git clone https://github.com/tensorpass/aiconnect
git -C aiconnect checkout 87cf48898ed4935c4781b8d8deddea3ca0003a9b
(cd aiconnect && npm ci && npm run build)
```

Two probes need nothing else running:

```sh
npm run guard:stream    # finding 7, under a minute
npm run faulty-mcp      # finding 8 and the loop limits, about 10 s
```

For the rest, start the servers under test, each in its own terminal:

```sh
(cd aiconnect/examples/web-components && node server.mjs)   # example server, port 7107
php -S 127.0.0.1:5046 -t site                               # WordPress, see fixtures/wordpress/README.md
```

```sh
npm run wp:long-query   # finding 2
npm run fuzz:wordpress  # finding 3; add "-- --log site/debug.log" to see the PHP warning
npm run wp:content      # findings 4, 5, 6
npm run load            # finding 9
npm run guard:timing    # the full guard timing matrix, several minutes
```

To see the patch work, apply it to the checkout and run the same commands again:

```sh
git -C aiconnect apply ../patches/wordpress-schema-bounds-and-truncated.patch
```

A checkout somewhere else is named by `AICONNECT_DIR`; other ports by `WP_MCP_URL`,
`EXAMPLE_MCP_URL` and `DEMO_MCP_URL`.

## Layout

```
lib/config.mjs            targets, the loopback-only rule, loading the built core package
lib/mcp-client.mjs        a raw JSON-RPC client that keeps status, body and timing
lib/wordpress.mjs         page lookup by slug
lib/faulty-server.mjs     an MCP server with one tool per way of failing
lib/scripted-model.mjs    a model that follows a script and records what it was sent
probes/                   one file per question; each prints a plain-text report
fixtures/wordpress/       install and seed scripts for the local test site
patches/                  the plugin patch
evidence/                 the output of every run this README quotes
```

## Ground rules

- **Loopback only.** The probes fuzz and load servers. `assertLocal()` in `lib/config.mjs` refuses
  any target that is not `http://localhost`, so they cannot be pointed at someone else's site.
- **No model account.** Where a model is needed, a script plays it. The runs cost nothing and give
  the same result every time.
- **Private disclosure first.** Anything that could help an attacker is reported to the maintainers
  and stays out of this repository.

## Limits of this test

- One machine: Windows 10, Node 26.15, PHP 8.3 built-in server, SQLite instead of MySQL. The
  WordPress throughput in `load.txt` describes that setup, not production. SQLite matches non-ASCII
  text case-sensitively, so Cyrillic queries are left out of the recall count.
- The findings are about the commit named above. Later commits may have fixed any of them.
- Finding 6 has no real-model trace behind it: a model may rephrase a question into keywords and
  recover some misses within its 8 tool calls.
- The demo app (`apps/demo`) was pen-tested (5 of 6, [pentest-demo.txt](evidence/pentest-demo.txt))
  but not load-tested.
- Not covered: the Playwright suite, `pentest.mjs --model`, the popup and mobile views, voice, PDF
  attachments.

## How this was made

This test was run with an AI coding assistant (Claude Code). I set the goal, the scope and the
rules; the assistant wrote the scripts and drafted this text under my review. The claims rest on
the files in `evidence/`, which anyone can regenerate with the commands above.

## License

Apache-2.0, the license of AI Connect, so the patch can go upstream as it is.
