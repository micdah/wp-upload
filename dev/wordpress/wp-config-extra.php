<?php
/**
 * Extra wp-config.php settings for the dev/test stack, shared by the `wordpress` and `wpcli`
 * containers through WORDPRESS_CONFIG_EXTRA (dev/stack.yml). Never shipped.
 */

// The site URL comes from the compose files (http://wordpress in the test stack, a host port
// in the dev stack). Defining it here instead of relying on the database keeps it in one place.
$wpu_site_url = getenv( 'WPU_SITE_URL' );
if ( $wpu_site_url ) {
	define( 'WP_HOME', $wpu_site_url );
	define( 'WP_SITEURL', $wpu_site_url );
}

// `local` allows Application Passwords over plain HTTP.
if ( ! defined( 'WP_ENVIRONMENT_TYPE' ) ) {
	define( 'WP_ENVIRONMENT_TYPE', 'local' );
}

// WP_DEBUG itself comes from WORDPRESS_DEBUG. The log lands in wp-content
// (`docker compose exec wordpress cat wp-content/debug.log`).
define( 'WP_DEBUG_LOG', '/var/www/html/wp-content/debug.log' );
define( 'WP_DEBUG_DISPLAY', false );

/**
 * The `trash=on|off` variant (dev/wordpress/mu-plugins/wpu-dev.php stores it in the option
 * `wpu_dev_variant`). WordPress defines MEDIA_TRASH in wp_initial_constants(), before any
 * mu-plugin loads, so it has to be defined here. One small query per request; any failure
 * (no database yet, no table before the install) means "off".
 */
function wpu_dev_media_trash_enabled() {
	mysqli_report( MYSQLI_REPORT_OFF );
	$link = @mysqli_connect( DB_HOST, DB_USER, DB_PASSWORD, DB_NAME );
	if ( ! $link ) {
		return false;
	}
	// The same source as the image's wp-config.php (wp-cli loads the config inside a method,
	// so the global $table_prefix isn't reliable here).
	$prefix = getenv( 'WORDPRESS_TABLE_PREFIX' ) ?: 'wp_';
	$table  = preg_replace( '/[^a-z0-9_]/i', '', $prefix . 'options' );
	$result = @mysqli_query( $link, "SELECT option_value FROM `$table` WHERE option_name = 'wpu_dev_variant' LIMIT 1" );
	$row    = $result ? mysqli_fetch_row( $result ) : null;
	mysqli_close( $link );
	if ( ! $row ) {
		return false;
	}
	$variant = @unserialize( $row[0], array( 'allowed_classes' => false ) );
	return is_array( $variant ) && isset( $variant['trash'] ) && 'on' === $variant['trash'];
}
if ( ! defined( 'MEDIA_TRASH' ) ) {
	define( 'MEDIA_TRASH', wpu_dev_media_trash_enabled() );
}

// No WP-Cron spawned by requests: jobs running in the background (pings and enclosure checks
// on published posts, plugin checks, Visual Portfolio's backfills) would change rows at random
// moments, so seeds and snapshots wouldn't be repeatable and tests would race them. The
// companion plugin doesn't use WP-Cron (its maintenance is server-driven). A
// test that needs cron runs it explicitly (`wp cron event run --due-now`).
define( 'DISABLE_WP_CRON', true );

// The stack is pinned: nothing may update itself behind our back.
define( 'AUTOMATIC_UPDATER_DISABLED', true );
define( 'WP_AUTO_UPDATE_CORE', false );
define( 'FS_METHOD', 'direct' );
