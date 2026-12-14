<?php
/**
 * Default values for the edit and usage keys of the `wpu` field, used until
 * `EditStateProvider` and `UsageCountProvider` take those keys over.
 *
 * @package WpUpload\Companion
 */

namespace WpUpload\Companion\Field;

final class StubProvider implements Provider {

	private const VALUES = array(
		'edited'       => false,
		'editedAt'     => null,
		'undoable'     => false,
		'restorable'   => false,
		'sizesPending' => false,
		'usageCount'   => null,
	);

	public function keys(): array {
		return array_keys( self::VALUES );
	}

	public function prime( array $ids ): void {
	}

	public function value( int $id ): array {
		return self::VALUES;
	}
}
