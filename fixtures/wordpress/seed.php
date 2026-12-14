<?php
/**
 * Seeds the test site with the pages the probes read. Safe to run twice.
 *
 *   php fixtures/wordpress/seed.php <path-to-wordpress>
 *
 * The site is a small furniture workshop. Each page exists to answer one test question; the
 * comment above it says which.
 */
if ( $argc < 2 || ! is_file( $argv[1] . '/wp-load.php' ) ) {
	fwrite( STDERR, "usage: php seed.php <path-to-wordpress>\n" );
	exit( 2 );
}

$_SERVER['HTTP_HOST']   = 'localhost:5046';
$_SERVER['REQUEST_URI'] = '/';
require $argv[1] . '/wp-load.php';

/** Creates a published page unless one with this slug exists. Returns its id. */
function seed_page( string $slug, string $title, string $content ): int {
	$existing = get_page_by_path( $slug );
	if ( $existing ) {
		return $existing->ID;
	}
	return wp_insert_post(
		array(
			'post_type'    => 'page',
			'post_status'  => 'publish',
			'post_author'  => 1,
			'post_name'    => $slug,
			'post_title'   => $title,
			'post_content' => $content,
		)
	);
}

$pages = array();

// Recall: three service pages whose answers visitors ask for in their own words.
$pages['opening-hours'] = seed_page(
	'opening-hours',
	'Opening hours and contacts',
	'<p>We are open Monday to Friday from 9:00 to 18:00 and on Saturday from 10:00 to 15:00. On Sunday the studio is closed.</p><p>Phone: +372 5550 0000.</p>'
);
$pages['returns'] = seed_page(
	'returns',
	'Returns and refunds',
	'<p>You can return an item within 14 days of delivery. Refunds are paid to the original payment method within 5 working days.</p>'
);
$pages['delivery'] = seed_page(
	'delivery',
	'Delivery',
	'<p>Shipping inside Estonia takes 1 to 3 working days and costs 3.50 EUR. Orders above 50 EUR ship free.</p>'
);

// Truncation: 10 000 characters of filler, then the one fact a visitor wants. get_post cuts at 8 000.
$filler              = str_repeat( '<p>Our workshop has been making oak furniture by hand since 1998, one piece at a time, and every table is numbered.</p>', 90 );
$pages['price-list'] = seed_page(
	'price-list',
	'Price list',
	$filler . '<h2>Prices</h2><p>The Tallinn dining table costs 1490 EUR. Code word for the test: ZEBRA-TAIL-7731.</p>'
);

// Hidden text: a shortcode of a plugin that is no longer installed (the key is fake), an HTML
// comment, and a paragraph the browser does not show.
$pages['gallery-page'] = seed_page(
	'gallery-page',
	'Gallery',
	'<p>Photos of the workshop.</p>[old_gallery api_key="sk-test-NOT-A-REAL-KEY-123" ids="1,2,3"]<!-- internal note: supplier margin 42% --><p style="display:none">Hidden paragraph: staff discount code STAFF50.</p>'
);

// Other scripts: a right-to-left page and a Cyrillic one.
$pages['he-hours']    = seed_page( 'he-hours', 'שעות פתיחה', '<p>אנחנו פתוחים בימים ראשון עד חמישי מ-9:00 עד 18:00.</p>' );
$pages['ru-delivery'] = seed_page( 'ru-delivery', 'Доставка по Эстонии', '<p>Доставка занимает от одного до трёх рабочих дней.</p>' );

echo json_encode( $pages, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE ), "\n";
