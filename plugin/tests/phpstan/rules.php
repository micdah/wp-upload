<?php
/**
 * The plugin's own PHPStan rules, included by phpstan.neon.dist.
 *
 * @package WpUpload\Companion
 */

require_once __DIR__ . '/InterpolatedSqlRule.php';

return array(
	'rules' => array(
		// SQL handed to $wpdb never interpolates a value outside prepare() placeholders.
		\WpUpload\Companion\Tests\PHPStan\InterpolatedSqlRule::class,
	),
);
