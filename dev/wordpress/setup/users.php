<?php
/**
 * Creates the stack's users and gives each a fixed Application Password. Run by dev/seed.sh
 * through `wp eval-file` before the seed. Never shipped.
 *
 * - `wpu-app`, an Editor (the role the app needs): the `app` container and the dev server log
 *   in as it. `role=editor|author` (the dev mu-plugin's variant) switches its role.
 * - `wpu-author`, always an Author, so tests can check per-item permissions on another user's
 *   media in one run.
 * - `admin` (created by the install), whose password lets tests use the dev mu-plugin's
 *   admin-only `wpu-dev/v1/eval` route.
 *
 * Why fixed passwords: the compose files, dev/dev.env and the tests can then hold them as
 * constants, and a restored snapshot always carries the same ones. They only ever exist in a
 * local stack.
 */

const WPU_DEV_APP_PASSWORD_NAME = 'wp-upload dev stack';

const WPU_DEV_FIXED_APP_PASSWORDS = array(
	'wpu-app'    => 'wpudevapppassword0000000',
	'wpu-author' => 'wpudevauthorpassword0000',
	'admin'      => 'wpudevadminpassword00000',
);

/**
 * Creates the user with the given role when it doesn't exist.
 *
 * @param string $login        User login.
 * @param string $display_name Display name for a new user.
 * @param string $role         Role of a new user.
 * @return WP_User
 */
function wpu_dev_ensure_user( $login, $display_name, $role ) {
	$user = get_user_by( 'login', $login );
	if ( $user ) {
		return $user;
	}
	$user_id = wp_insert_user(
		array(
			'user_login'   => $login,
			'user_email'   => $login . '@example.com',
			'user_pass'    => wp_generate_password( 32 ),
			'display_name' => $display_name,
			'role'         => $role,
		)
	);
	if ( is_wp_error( $user_id ) ) {
		WP_CLI::error( $user_id );
	}
	return get_user_by( 'id', $user_id );
}

/**
 * Replaces the user's dev-stack app passwords with one whose plain text is fixed. WordPress
 * only creates random passwords, so the new item's hash is swapped for the fixed password's.
 *
 * @param WP_User $user           The user.
 * @param string  $plain_password The fixed password.
 */
function wpu_dev_set_fixed_app_password( WP_User $user, $plain_password ) {
	foreach ( WP_Application_Passwords::get_user_application_passwords( $user->ID ) as $item ) {
		if ( WPU_DEV_APP_PASSWORD_NAME === $item['name'] ) {
			WP_Application_Passwords::delete_application_password( $user->ID, $item['uuid'] );
		}
	}
	$created = WP_Application_Passwords::create_new_application_password(
		$user->ID,
		array( 'name' => WPU_DEV_APP_PASSWORD_NAME )
	);
	if ( is_wp_error( $created ) ) {
		WP_CLI::error( $created );
	}
	$items = WP_Application_Passwords::get_user_application_passwords( $user->ID );
	foreach ( $items as $index => $item ) {
		if ( $item['uuid'] === $created[1]['uuid'] ) {
			$items[ $index ]['password'] = WP_Application_Passwords::hash_password( $plain_password );
		}
	}
	update_user_meta( $user->ID, WP_Application_Passwords::USERMETA_KEY_APPLICATION_PASSWORDS, $items );
}

$wpu_users_app = wpu_dev_ensure_user( 'wpu-app', 'wp-upload app', 'editor' );
update_option( 'wpu_dev_app_user', 'wpu-app' );

$wpu_users_author = wpu_dev_ensure_user( 'wpu-author', 'wp-upload author', 'author' );
update_option( 'wpu_dev_author_user', 'wpu-author' );

$wpu_users_admin = get_user_by( 'login', 'admin' );
if ( ! $wpu_users_admin ) {
	WP_CLI::error( "The administrator 'admin' doesn't exist." );
}

wpu_dev_set_fixed_app_password( $wpu_users_app, WPU_DEV_FIXED_APP_PASSWORDS['wpu-app'] );
wpu_dev_set_fixed_app_password( $wpu_users_author, WPU_DEV_FIXED_APP_PASSWORDS['wpu-author'] );
wpu_dev_set_fixed_app_password( $wpu_users_admin, WPU_DEV_FIXED_APP_PASSWORDS['admin'] );
WP_CLI::log( 'Users and app passwords are set.' );
