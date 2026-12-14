<?php
/**
 * Installs the local test site and activates the AI Connect plugin, without wp-cli.
 *
 *   php fixtures/wordpress/install.php <path-to-wordpress>
 *
 * The admin password is random and is not kept: no probe signs in.
 */
if ( $argc < 2 || ! is_file( $argv[1] . '/wp-load.php' ) ) {
	fwrite( STDERR, "usage: php install.php <path-to-wordpress>\n" );
	exit( 2 );
}

define( 'WP_INSTALLING', true );
$_SERVER['HTTP_HOST']   = 'localhost:5046';
$_SERVER['REQUEST_URI'] = '/';
require $argv[1] . '/wp-load.php';
require_once ABSPATH . 'wp-admin/includes/upgrade.php';
require_once ABSPATH . 'wp-admin/includes/plugin.php';

if ( is_blog_installed() ) {
	echo "already installed\n";
	exit;
}

wp_install( 'AI Connect test site', 'admin', 'admin@example.test', false, '', wp_generate_password( 32 ) );
// The MCP endpoint and the REST lookups in lib/wordpress.mjs both expect pretty permalinks.
update_option( 'permalink_structure', '/%postname%/' );

$activated = activate_plugin( 'aiconnect/aiconnect.php' );
echo is_wp_error( $activated ) ? 'plugin not activated: ' . $activated->get_error_message() . "\n" : "installed, aiconnect active\n";
