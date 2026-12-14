# Local WordPress test site

The WordPress probes need a site that runs the AI Connect plugin and holds a known set of pages.
Everything stays on your machine: PHP's built-in server and an SQLite file, no MySQL, no Docker.

Tested with WordPress 6.8, PHP 8.3 (extensions `sqlite3`, `pdo_sqlite`, `mbstring`) and the
[SQLite Database Integration](https://wordpress.org/plugins/sqlite-database-integration/) plugin.

1. Unpack WordPress into `site/` in this repository (the folder is git-ignored).
2. Unpack SQLite Database Integration into `site/wp-content/plugins/` and copy its `db.copy` to
   `site/wp-content/db.php`.
3. Create `site/wp-config.php` from `wp-config-sample.php` and add:

   ```php
   define( 'WP_HOME', 'http://localhost:5046' );
   define( 'WP_SITEURL', 'http://localhost:5046' );
   define( 'WP_DEBUG', true );
   define( 'WP_DEBUG_DISPLAY', false );
   define( 'WP_DEBUG_LOG', __DIR__ . '/debug.log' ); // mcp-fuzz.mjs --log reads this file
   define( 'WP_HTTP_BLOCK_EXTERNAL', true );         // the test site calls nobody
   define( 'DISABLE_WP_CRON', true );
   ```

4. Link the plugin from your AI Connect checkout into the site, so a patch to the checkout is live
   at once:

   ```sh
   ln -s "$PWD/aiconnect/integrations/wordpress/aiconnect" site/wp-content/plugins/aiconnect
   ```

   On Windows: `mklink /J site\wp-content\plugins\aiconnect aiconnect\integrations\wordpress\aiconnect`.

5. Install, seed and serve:

   ```sh
   php fixtures/wordpress/install.php site
   php fixtures/wordpress/seed.php site
   php -S 127.0.0.1:5046 -t site
   ```

`seed.php` prints the ids of the pages it made. The probes look pages up by slug, so the ids do not
have to match the ones in `evidence/`.
