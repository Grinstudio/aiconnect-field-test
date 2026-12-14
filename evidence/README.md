# Evidence

Raw output of the probes and of the project's own `pentest.mjs`, run on 2026-12-14 against AI Connect
at commit `87cf48898ed4935c4781b8d8deddea3ca0003a9b`, Node 26.15.0, PHP 8.3.32, WordPress 6.8 on
SQLite, Windows 10.

Files ending in `-patched` were produced with
`patches/wordpress-schema-bounds-and-truncated.patch` applied to the checkout.

The files are unedited except for one thing: the absolute path of the working folder is removed from
log lines, and the debug log is named as in `fixtures/wordpress/README.md`.

`ci-checks.txt`, `pentest-unit.txt` and `pentest-demo.txt` come from the project's own commands
(`npm audit`, `npm run lint`, `npm run typecheck`, `pentest.mjs --unit`, `pentest.mjs --mcp`).
