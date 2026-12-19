<?php
/**
 * Plugin Name: wp-upload dev variants
 * Description: Dev/test-stack switches for the media manager. Mounted by dev/stack.yml only. Never shipped.
 *
 * Variants live in one option, so a DB snapshot restore also restores them, and every switch
 * takes effect on the next request without a restart:
 *
 *   trash=on|off      MEDIA_TRASH (defined in dev/wordpress/wp-config-extra.php from this
 *                     option, because WordPress defines it before mu-plugins load)
 *   filebird=on|off   hides FileBird from the active plugins (its data stays untouched)
 *   peruser=on|off    answers FileBird's per-user-folders setting
 *   vp=on|off         hides Visual Portfolio from the active plugins (its data stays)
 *   role=editor|author switches the one app user's role
 *
 * Drive it with `POST /wp-json/wpu-dev/v1/variant` as the app user, or with
 * `wp wpu-dev variant ...` (`dev/compose run --rm wpcli wp wpu-dev variant trash=on`).
 * `POST /wp-json/wpu-dev/v1/eval` runs PHP over HTTP (administrators only).
 * Both routes exist only while WP_ENVIRONMENT_TYPE is `local`.
 *
 * FileBird itself is never modified: no writes to its tables or options. Per-user mode is
 * answered through a `pre_option_` filter, and "FileBird off" filters `active_plugins`.
 * "Visual Portfolio off" works the same way, so its saved layouts and posts stay in place.
 */

defined( 'ABSPATH' ) || exit;

/**
 * Makes this request die the way big photos do under load: PHP hits max_execution_time while
 * WordPress makes the sub-sizes, after the attachment is inserted. Small images then prove
 * upload resume in seconds. With `$drop_attachment_id`, the answer also loses WordPress's
 * X-WP-Upload-Attachment-ID header, as when PHP is killed outright and a proxy answers 502.
 *
 * @param bool $drop_attachment_id Whether the answer loses the attachment-id header.
 */
function wpu_dev_die_in_subsizes( $drop_attachment_id ) {
	add_filter(
		'wp_update_attachment_metadata',
		function ( $data ) use ( $drop_attachment_id ) {
			// The first save with a sub-size in it; the save without sizes before it is kept.
			if ( ! empty( $data['sizes'] ) ) {
				if ( $drop_attachment_id ) {
					header_remove( 'X-WP-Upload-Attachment-ID' );
				}
				set_time_limit( 1 );
				// phpcs:ignore Generic.CodeAnalysis.EmptyStatement -- spins until the time limit kills PHP.
				for ( ;; ) {
				}
			}
			return $data;
		}
	);
}

// `X-WPU-Dev-Die-In-Subsizes: 1` makes that one request die in its sub-sizes, for callers that
// talk to WordPress directly.
if ( 'local' === wp_get_environment_type() && ! empty( $_SERVER['HTTP_X_WPU_DEV_DIE_IN_SUBSIZES'] ) ) {
	wpu_dev_die_in_subsizes( false );
}

/*
 * Faults for requests the app server makes, where a test can't add a header. Each is a count
 * that the next matching requests use up, armed with `POST /wp-json/wpu-dev/v1/faults`:
 *
 *   die_in_subsizes     a media create (`POST /wp/v2/media`) dies in its sub-sizes
 *   drop_attachment_id  ... and such a create's answer loses the attachment-id header
 *   fail_post_process   `POST /wp/v2/media/<id>/post-process` answers 503
 *   refuse_create       a media create that succeeded answers 400 (rest_invalid_param) instead,
 *                       without the attachment-id header, as a refusal after the insert does
 *
 * Every count is its own option row, used up by one conditional UPDATE, so parallel requests
 * never take the same one.
 */
const WPU_DEV_FAULTS = array( 'die_in_subsizes', 'drop_attachment_id', 'fail_post_process', 'refuse_create' );

/**
 * The option row that holds a fault's count.
 *
 * @param string $fault One of WPU_DEV_FAULTS.
 * @return string
 */
function wpu_dev_fault_option( $fault ) {
	return 'wpu_dev_fault_' . $fault;
}

/**
 * Uses up one of a fault's count; true when this request got one.
 *
 * @param string $fault One of WPU_DEV_FAULTS.
 * @return bool
 */
function wpu_dev_take_fault( $fault ) {
	global $wpdb;
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery
	$taken = $wpdb->query(
		$wpdb->prepare(
			"UPDATE {$wpdb->options} SET option_value = CAST(option_value AS UNSIGNED) - 1
			WHERE option_name = %s AND CAST(option_value AS UNSIGNED) > 0",
			wpu_dev_fault_option( $fault )
		)
	);
	return 1 === $taken;
}

/**
 * Every fault's remaining count.
 *
 * @return array<string, int>
 */
function wpu_dev_fault_counts() {
	global $wpdb;
	$counts = array();
	foreach ( WPU_DEV_FAULTS as $fault ) {
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery
		$value            = $wpdb->get_var(
			$wpdb->prepare( "SELECT option_value FROM {$wpdb->options} WHERE option_name = %s", wpu_dev_fault_option( $fault ) )
		);
		$counts[ $fault ] = (int) $value;
	}
	return $counts;
}

/**
 * Sets the counts of the faults named (`fault => count`); the others stay as they are.
 *
 * @param array<string, mixed> $requested Counts to set.
 * @return true|WP_Error
 */
function wpu_dev_arm_faults( array $requested ) {
	global $wpdb;
	foreach ( $requested as $fault => $count ) {
		if ( ! in_array( $fault, WPU_DEV_FAULTS, true ) ) {
			return new WP_Error( 'wpu_dev_unknown_fault', "Unknown fault '$fault'. Use " . implode( ', ', WPU_DEV_FAULTS ) . '.' );
		}
		if ( ! is_int( $count ) || $count < 0 ) {
			return new WP_Error( 'wpu_dev_invalid_fault', "The count for $fault must be a whole number from 0." );
		}
	}
	foreach ( $requested as $fault => $count ) {
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery
		$wpdb->query(
			$wpdb->prepare(
				"INSERT INTO {$wpdb->options} (option_name, option_value, autoload) VALUES (%s, %s, 'off')
				ON DUPLICATE KEY UPDATE option_value = VALUES(option_value)",
				wpu_dev_fault_option( $fault ),
				(string) $count
			)
		);
	}
	return true;
}

if ( 'local' === wp_get_environment_type() ) {
	add_filter(
		'rest_request_before_callbacks',
		function ( $response, $handler, $request ) {
			if ( 'POST' !== $request->get_method() ) {
				return $response;
			}
			$route = $request->get_route();
			if ( '/wp/v2/media' === $route && wpu_dev_take_fault( 'die_in_subsizes' ) ) {
				wpu_dev_die_in_subsizes( wpu_dev_take_fault( 'drop_attachment_id' ) );
			}
			if ( preg_match( '#^/wp/v2/media/\d+/post-process$#', $route ) && wpu_dev_take_fault( 'fail_post_process' ) ) {
				return new WP_Error( 'wpu_dev_unavailable', 'Service Unavailable', array( 'status' => 503 ) );
			}
			return $response;
		},
		10,
		3
	);

	add_filter(
		'rest_request_after_callbacks',
		function ( $response, $handler, $request ) {
			$created = 'POST' === $request->get_method() && '/wp/v2/media' === $request->get_route() && ! is_wp_error( $response );
			if ( $created && wpu_dev_take_fault( 'refuse_create' ) ) {
				header_remove( 'X-WP-Upload-Attachment-ID' );
				return new WP_Error( 'rest_invalid_param', 'Invalid parameter(s): terms', array( 'status' => 400 ) );
			}
			return $response;
		},
		10,
		3
	);
}

const WPU_DEV_VARIANT_OPTION  = 'wpu_dev_variant';
const WPU_DEV_APP_USER_OPTION = 'wpu_dev_app_user';

/**
 * Plugins a variant can hide, by variant key.
 */
const WPU_DEV_HIDEABLE_PLUGINS = array(
	'filebird' => 'filebird/filebird.php',
	'vp'       => 'visual-portfolio/class-visual-portfolio.php',
);

/**
 * The default state every snapshot is taken in.
 *
 * @return array<string, string>
 */
function wpu_dev_default_variant() {
	return array(
		'trash'    => 'off',
		'filebird' => 'on',
		'peruser'  => 'off',
		'vp'       => 'on',
	);
}

/**
 * The current switches. Falls back to the defaults while WordPress is being installed, when
 * the options table doesn't exist yet.
 *
 * @return array<string, string>
 */
function wpu_dev_variant() {
	$defaults = wpu_dev_default_variant();
	if ( wp_installing() ) {
		return $defaults;
	}
	$stored = get_option( WPU_DEV_VARIANT_OPTION, array() );
	if ( ! is_array( $stored ) ) {
		$stored = array();
	}
	return array_merge( $defaults, array_intersect_key( $stored, $defaults ) );
}

/**
 * The plugin files the current variant hides (`filebird=off`, `vp=off`).
 *
 * @return string[]
 */
function wpu_dev_hidden_plugins() {
	$variant = wpu_dev_variant();
	$hidden  = array();
	foreach ( WPU_DEV_HIDEABLE_PLUGINS as $key => $plugin_file ) {
		if ( 'off' === $variant[ $key ] ) {
			$hidden[] = $plugin_file;
		}
	}
	return $hidden;
}

/**
 * True when a variant hides this plugin file.
 *
 * @param string $plugin_file Plugin file relative to the plugins directory.
 * @return bool
 */
function wpu_dev_plugin_is_hidden( $plugin_file ) {
	return in_array( $plugin_file, wpu_dev_hidden_plugins(), true );
}

/**
 * "FileBird off" and "Visual Portfolio off": WordPress loads only the plugins this filter
 * returns, and is_plugin_active() reads the same option, so a hidden plugin behaves exactly as
 * if deactivated. Its tables, options and posts stay as they are.
 */
add_filter(
	'option_active_plugins',
	function ( $plugins ) {
		$hidden = wpu_dev_hidden_plugins();
		if ( ! $hidden || ! is_array( $plugins ) ) {
			return $plugins;
		}
		return array_values( array_diff( $plugins, $hidden ) );
	}
);

/**
 * Activating another plugin while one is hidden saves the filtered list. Put the hidden plugins
 * back into what is stored when they were active, so a variant never deactivates one for real.
 */
add_filter(
	'pre_update_option_active_plugins',
	function ( $new_value ) {
		$hidden = wpu_dev_hidden_plugins();
		if ( ! $hidden || ! is_array( $new_value ) ) {
			return $new_value;
		}
		global $wpdb;
		$stored_raw = $wpdb->get_var(
			$wpdb->prepare( "SELECT option_value FROM {$wpdb->options} WHERE option_name = %s", 'active_plugins' )
		);
		$stored     = maybe_unserialize( $stored_raw );
		foreach ( $hidden as $plugin_file ) {
			$was_active = is_array( $stored ) && in_array( $plugin_file, $stored, true );
			if ( $was_active && ! in_array( $plugin_file, $new_value, true ) ) {
				$new_value[] = $plugin_file;
			}
		}
		return $new_value;
	}
);

/**
 * FileBird's per-user folder mode ('1' = each user has their own tree). Answered here so that
 * FileBird's own option is never written.
 */
add_filter(
	'pre_option_njt_fbv_folder_per_user',
	function () {
		return 'on' === wpu_dev_variant()['peruser'] ? '1' : '0';
	}
);

/**
 * The app user, recorded by dev/wordpress/setup/users.php. Null before the stack is seeded.
 *
 * @return WP_User|null
 */
function wpu_dev_find_app_user() {
	$login = get_option( WPU_DEV_APP_USER_OPTION );
	$user  = $login ? get_user_by( 'login', $login ) : false;
	return $user ? $user : null;
}

/**
 * The allowed values of every switch.
 *
 * @return array<string, string[]>
 */
function wpu_dev_allowed_variant_values() {
	return array(
		'trash'    => array( 'on', 'off' ),
		'filebird' => array( 'on', 'off' ),
		'peruser'  => array( 'on', 'off' ),
		'vp'       => array( 'on', 'off' ),
		'role'     => array( 'editor', 'author' ),
	);
}

/**
 * Validates and applies switches (`key => value`), shared by the wp-cli command and the REST
 * route so both behave the same.
 *
 * @param array<string, mixed> $requested Switches to change.
 * @return true|WP_Error
 */
function wpu_dev_apply_variant( array $requested ) {
	$allowed_values = wpu_dev_allowed_variant_values();
	foreach ( $requested as $key => $value ) {
		if ( ! isset( $allowed_values[ $key ] ) ) {
			return new WP_Error( 'wpu_dev_unknown_variant', "Unknown variant '$key'. Use trash=on|off filebird=on|off peruser=on|off vp=on|off role=editor|author." );
		}
		if ( ! is_string( $value ) || ! in_array( $value, $allowed_values[ $key ], true ) ) {
			return new WP_Error( 'wpu_dev_invalid_variant', "Invalid value for $key. Use " . implode( '|', $allowed_values[ $key ] ) . '.' );
		}
	}

	if ( isset( $requested['role'] ) ) {
		$app_user = wpu_dev_find_app_user();
		if ( ! $app_user ) {
			return new WP_Error( 'wpu_dev_no_app_user', 'The app user is not set up yet. Run dev/seed.sh first.' );
		}
		$app_user->set_role( $requested['role'] );
		unset( $requested['role'] );
	}
	if ( $requested ) {
		update_option( WPU_DEV_VARIANT_OPTION, array_merge( wpu_dev_variant(), $requested ) );
	}
	// A new library rev makes the app's server re-read /info at once instead of after its 30 s
	// cache, so tests that switch a variant don't wait for it.
	if ( class_exists( '\WpUpload\Companion\Rev' ) ) {
		\WpUpload\Companion\Rev::bump();
	}
	return true;
}

/**
 * The current switches including the app user's role.
 *
 * @return array<string, string>
 */
function wpu_dev_variant_state() {
	$variant         = wpu_dev_variant();
	$app_user        = wpu_dev_find_app_user();
	$roles           = $app_user ? $app_user->roles : array();
	$variant['role'] = $roles ? implode( ',', $roles ) : 'none';
	return $variant;
}

/**
 * `GET|POST /wp-json/wpu-dev/v1/variant`: the same switches as `wp wpu-dev variant`, reachable from
 * the test runner, which has no Docker. Only on a `local` environment (the
 * dev/test stack), and only for the app user or an administrator: the app user may switch its
 * own role between Editor and Author and back. The body is a JSON object such as
 * `{"trash": "on", "role": "author"}`; both methods answer the current state.
 */
add_action(
	'rest_api_init',
	function () {
		if ( 'local' !== wp_get_environment_type() ) {
			return;
		}
		register_rest_route(
			'wpu-dev/v1',
			'/variant',
			array(
				'methods'             => array( 'GET', 'POST' ),
				'permission_callback' => function () {
					$app_user = wpu_dev_find_app_user();
					$is_app   = $app_user && get_current_user_id() === $app_user->ID;
					return $is_app || current_user_can( 'manage_options' );
				},
				'callback'            => function ( WP_REST_Request $request ) {
					if ( 'POST' === $request->get_method() ) {
						$body    = $request->get_json_params();
						$applied = wpu_dev_apply_variant( is_array( $body ) ? $body : array() );
						if ( is_wp_error( $applied ) ) {
							$applied->add_data( array( 'status' => 400 ) );
							return $applied;
						}
					}
					return rest_ensure_response( wpu_dev_variant_state() );
				},
			)
		);
	}
);

/**
 * `GET|POST /wp-json/wpu-dev/v1/faults`: arms the faults above with a JSON object of counts such
 * as `{"die_in_subsizes": 4}`; `0` disarms one. Both methods answer every remaining count. Same
 * conditions as the variant route.
 */
add_action(
	'rest_api_init',
	function () {
		if ( 'local' !== wp_get_environment_type() ) {
			return;
		}
		register_rest_route(
			'wpu-dev/v1',
			'/faults',
			array(
				'methods'             => array( 'GET', 'POST' ),
				'permission_callback' => function () {
					$app_user = wpu_dev_find_app_user();
					$is_app   = $app_user && get_current_user_id() === $app_user->ID;
					return $is_app || current_user_can( 'manage_options' );
				},
				'callback'            => function ( WP_REST_Request $request ) {
					if ( 'POST' === $request->get_method() ) {
						$body  = $request->get_json_params();
						$armed = wpu_dev_arm_faults( is_array( $body ) ? $body : array() );
						if ( is_wp_error( $armed ) ) {
							$armed->add_data( array( 'status' => 400 ) );
							return $armed;
						}
					}
					return rest_ensure_response( wpu_dev_fault_counts() );
				},
			)
		);
	}
);

/**
 * Runs PHP the way `wp eval` does, for `POST /wpu-dev/v1/eval`: the admin includes are loaded
 * (wp-cli has them, a REST request doesn't), the code runs as no user (as `wp eval` without
 * `--user`), and what it prints is returned. A Throwable becomes a 500 with its message and
 * the output so far.
 *
 * @param string $php PHP code without the opening tag.
 * @return array{output: string}|WP_Error
 */
function wpu_dev_eval( $php ) {
	require_once ABSPATH . 'wp-admin/includes/admin.php';
	wp_set_current_user( 0 );
	ob_start();
	try {
		eval( $php ); // phpcs:ignore Squiz.PHP.Eval.Discouraged -- dev/test stack only, administrators only.
	} catch ( Throwable $error ) {
		$output = (string) ob_get_clean();
		return new WP_Error(
			'wpu_dev_eval_failed',
			get_class( $error ) . ': ' . $error->getMessage() . ' in ' . $error->getFile() . ':' . $error->getLine(),
			array(
				'status' => 500,
				'output' => $output,
			)
		);
	}
	return array( 'output' => (string) ob_get_clean() );
}

/**
 * `POST /wp-json/wpu-dev/v1/eval` with `{"php": "..."}`: what `wp eval` does, reachable from the
 * tests container, which has no Docker. The API tests use it for PHP-level checks and
 * lifecycle steps (deactivate, uninstall, stale marks) that HTTP can't provoke. Answers
 * `{"output": "..."}`.
 *
 * It runs arbitrary PHP, so it is registered only on a `local` environment (the dev/test stack
 * defines WP_ENVIRONMENT_TYPE=local; this file is never shipped), and only an administrator
 * (`manage_options`) may call it: the app user and the Author get 403.
 */
add_action(
	'rest_api_init',
	function () {
		if ( 'local' !== wp_get_environment_type() ) {
			return;
		}
		register_rest_route(
			'wpu-dev/v1',
			'/eval',
			array(
				'methods'             => 'POST',
				'permission_callback' => function () {
					return current_user_can( 'manage_options' );
				},
				'args'                => array(
					'php' => array(
						'type'     => 'string',
						'required' => true,
					),
				),
				'callback'            => function ( WP_REST_Request $request ) {
					$result = wpu_dev_eval( (string) $request->get_param( 'php' ) );
					return is_wp_error( $result ) ? $result : rest_ensure_response( $result );
				},
			)
		);
	}
);

if ( defined( 'WP_CLI' ) && WP_CLI ) {
	/**
	 * Gives posts a fixed date (published and modified), unless they have it already.
	 *
	 * @param int[] $post_ids Post ids.
	 */
	function wpu_dev_fix_post_dates( array $post_ids ) {
		global $wpdb;
		$post_ids = array_values( array_filter( array_map( 'intval', $post_ids ) ) );
		if ( ! $post_ids ) {
			return;
		}
		$fixed_date   = '2024-01-01 00:00:00';
		$placeholders = implode( ',', array_fill( 0, count( $post_ids ), '%d' ) );
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		$wpdb->query(
			$wpdb->prepare(
				"UPDATE {$wpdb->posts} SET post_date = %s, post_date_gmt = %s, post_modified = %s, post_modified_gmt = %s
				WHERE ID IN ($placeholders) AND post_modified_gmt <> %s",
				array_merge( array( $fixed_date, $fixed_date, $fixed_date, $fixed_date ), $post_ids, array( $fixed_date ) )
			)
		);
		foreach ( $post_ids as $post_id ) {
			clean_post_cache( $post_id );
		}
	}

	/**
	 * Visual Portfolio does its first-run work lazily: on `init` after activation it creates a
	 * "Portfolio" archive page (plus a revision), and on the first front-end or wp-admin request
	 * it runs its migrations and adds a placeholder image to the media library (`vp_general`
	 * `no_image`). Left alone, that happens at a random moment (during a test, or after a
	 * restore), dated "now", and changes the media count. The seeds call this at their end
	 * instead, so it happens at a fixed point with fixed dates. Afterwards nothing is lazy any
	 * more (`vpf_db_version` is set).
	 */
	function wpu_dev_finish_visual_portfolio_setup() {
		global $wpdb;
		if ( ! class_exists( 'Visual_Portfolio_Image_Placeholder' ) ) {
			return;
		}
		if ( ! get_option( 'vpf_db_version' ) ) {
			( new Visual_Portfolio_Image_Placeholder() )->create_placeholder_image();
			( new Visual_Portfolio_Migrations() )->init();
		}

		$archive_page = (int) get_option( '_vp_add_archive_page', 0 );
		$post_ids     = array( $archive_page );
		if ( $archive_page > 0 ) {
			$post_ids = array_merge( $post_ids, wp_get_post_revisions( $archive_page, array( 'fields' => 'ids' ) ) );
		}

		$general     = get_option( 'vp_general' );
		$placeholder = is_array( $general ) ? (int) ( $general['no_image'] ?? 0 ) : 0;
		if ( $placeholder > 0 ) {
			$post_ids[] = $placeholder;
			// The guid carries the upload month of "now"; point it at the file's fixed place.
			$wpdb->update( $wpdb->posts, array( 'guid' => wp_get_attachment_url( $placeholder ) ), array( 'ID' => $placeholder ) );
		}
		wpu_dev_fix_post_dates( $post_ids );
	}

	/**
	 * Prints the variants as one `key=value` line, easy to read and to parse.
	 */
	function wpu_dev_print_variant() {
		$pairs = array();
		foreach ( wpu_dev_variant_state() as $key => $value ) {
			$pairs[] = $key . '=' . $value;
		}
		WP_CLI::line( implode( ' ', $pairs ) );
	}

	/**
	 * Switches dev-stack variants: trash=on|off filebird=on|off peruser=on|off vp=on|off
	 * role=editor|author.
	 * Without arguments it prints the current state.
	 *
	 * @param string[] $args Positional `key=value` pairs.
	 */
	function wpu_dev_variant_command( $args ) {
		$requested = array();
		foreach ( $args as $pair ) {
			$parts = explode( '=', $pair, 2 );
			if ( 2 !== count( $parts ) ) {
				WP_CLI::error( "Unknown variant '$pair'. Use trash=on|off filebird=on|off peruser=on|off vp=on|off role=editor|author." );
			}
			$requested[ $parts[0] ] = $parts[1];
		}

		$applied = wpu_dev_apply_variant( $requested );
		if ( is_wp_error( $applied ) ) {
			WP_CLI::error( $applied->get_error_message() );
		}

		wpu_dev_print_variant();
	}

	WP_CLI::add_command( 'wpu-dev variant', 'wpu_dev_variant_command' );
}
