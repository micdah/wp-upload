<?php
/**
 * Upload tokens (plugin-api.md §5.22, D92): the server sends a fresh token
 * as `meta[_wpu_upload_token]` with every `POST /wp/v2/media`. Core stores
 * meta before it makes the sub-sizes, so when PHP is killed making them (and
 * the X-WP-Upload-Attachment-ID header is lost with the response), the server
 * still finds exactly the item its upload created through
 * `GET /media/by-upload-token/{token}`, and finishes it.
 *
 * Owned by the orchestrator (M4 integration).
 *
 * @package WpUpload\Companion
 */

namespace WpUpload\Companion\Rest;

use WpUpload\Companion\Plugin;
use WpUpload\Companion\Support\Errors;
use WpUpload\Companion\Support\Routes;

final class UploadTokenController {

	public const META_KEY = '_wpu_upload_token';

	/** What the server sends: a UUID, or any similar opaque id. */
	public const TOKEN_PATTERN = '[A-Za-z0-9-]{8,64}';

	public static function register(): void {
		Plugin::provide_feature( 'upload-token' );
		add_action( 'init', array( self::class, 'register_meta' ) );
		add_action( 'rest_api_init', array( self::class, 'register_routes' ) );
	}

	public static function register_meta(): void {
		register_post_meta(
			'attachment',
			self::META_KEY,
			array(
				'type'              => 'string',
				'single'            => true,
				'default'           => '',
				'show_in_rest'      => array(
					// Never in view-context responses (anonymous ones included): only the uploader looks it up.
					'schema' => array(
						'type'    => 'string',
						'pattern' => '^(' . self::TOKEN_PATTERN . ')?$',
						'context' => array( 'edit' ),
					),
				),
				// Every write, not only the REST schema's: XML-RPC custom fields and code too.
				'sanitize_callback' => array( self::class, 'sanitize_token' ),
				// Core also requires `edit_post` on the item before it asks this.
				'auth_callback'     => static function ( $allowed, $meta_key, $object_id, $user_id ) {
					return user_can( (int) $user_id, 'upload_files' );
				},
			)
		);
	}

	/**
	 * A value the lookup route can match, else empty.
	 *
	 * @param mixed $value
	 */
	public static function sanitize_token( $value ): string {
		$token = is_string( $value ) ? $value : '';
		return 1 === preg_match( '/^' . self::TOKEN_PATTERN . '$/D', $token ) ? $token : '';
	}

	public static function register_routes(): void {
		Routes::add(
			'/media/by-upload-token/(?P<token>' . self::TOKEN_PATTERN . ')',
			'GET',
			array( self::class, 'find' )
		);
	}

	/**
	 * `{id, status}` of this user's item created with this token: 404
	 * `wpu_not_found` without one, 409 `wpu_upload_token_conflict` when
	 * several carry it, 403 `wpu_forbidden` when this user may not edit it.
	 *
	 * Only the current user's own items: the user who uploads is the one who
	 * looks up, and any uploader can write the meta on their own items.
	 *
	 * @return array{id: int, status: string}|\WP_Error
	 */
	public static function find( \WP_REST_Request $request ) {
		$ids = get_posts(
			array(
				'post_type'        => 'attachment',
				'post_status'      => array( 'inherit', 'private', 'trash' ),
				'author'           => get_current_user_id(),
				'meta_key'         => self::META_KEY, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_query_meta_key
				'meta_value'       => (string) $request['token'], // phpcs:ignore WordPress.DB.SlowDBQuery.slow_query_meta_value
				'fields'           => 'ids',
				'orderby'          => 'ID',
				'order'            => 'ASC',
				'posts_per_page'   => 2,
				'no_found_rows'    => true,
				'suppress_filters' => true,
			)
		);
		if ( array() === $ids ) {
			return Errors::make( 'wpu_not_found', 'No media item has this upload token.', 404 );
		}
		if ( count( $ids ) > 1 ) {
			return Errors::make( 'wpu_upload_token_conflict', 'Several media items have this upload token.', 409 );
		}
		$id = (int) $ids[0];
		if ( ! current_user_can( 'edit_post', $id ) ) {
			return Errors::forbidden( 'You may not edit the media item with this upload token.' );
		}
		return array(
			'id'     => $id,
			// The stored status: get_post_status() reports an unattached item's `inherit` as `publish`.
			'status' => (string) get_post_field( 'post_status', $id ),
		);
	}
}
