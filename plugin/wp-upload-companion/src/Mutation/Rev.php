<?php
/**
 * The library revision `wpu_rev` for the mutation routes, forwarding to
 * `WpUpload\Companion\Rev`: `commit()` for mutation routes (it flushes the
 * pending media-index rows before bumping), `touch()` for hooks (one bump at
 * the end of the request).
 *
 * @package WpUpload\Companion
 */

namespace WpUpload\Companion\Mutation;

use WpUpload\Companion\Rev as LibraryRev;

final class Rev {

	/**
	 * The stored revision, read with a direct SELECT (read it before querying).
	 */
	public static function current(): string {
		return LibraryRev::current();
	}

	/**
	 * For mutation routes: bumps now and returns the rev after the change.
	 */
	public static function bump(): string {
		return LibraryRev::commit();
	}

	/**
	 * For hooks: something visible changed; the rev is bumped once at the end
	 * of the request.
	 */
	public static function touch(): void {
		LibraryRev::touch();
	}
}
