<?php
/**
 * Checks a wordpress.org plugin zip against wordpress.org's official per-file checksums
 * (https://downloads.wordpress.org/plugin-checksums/<slug>/<version>.json) before dev/run
 * installs it. Run with plain `php` in the wp-cli image (no WordPress needed). Never shipped.
 *
 * Arguments: <zip> <checksums json> <slug> <version>
 *
 * Why not a pinned hash of the zip: wordpress.org rebuilds plugin zips now and then, so the
 * zip's bytes change while its files don't. The file contents are what matter, so every file
 * in the zip must be listed with a matching SHA-256, every listed file must be in the zip, and
 * nothing else may be. A file can list several hashes (readme.txt does after a rebuild); any of
 * them matches.
 *
 * Exits 0 when the zip matches, 1 (with every problem on stderr) when it doesn't.
 */

/**
 * Prints the message to stderr and exits with status 1.
 *
 * @param string $message What went wrong.
 * @return never
 */
function wpu_verify_fail( $message ) {
	fwrite( STDERR, $message . "\n" );
	exit( 1 );
}

/**
 * The checksums file's `files` map (path => list of accepted SHA-256 hashes), after checking
 * that it describes the pinned slug and version.
 *
 * @param string $checksums_path Path of the downloaded JSON.
 * @param string $slug           Pinned plugin slug.
 * @param string $version        Pinned plugin version.
 * @return array<string, string[]>
 */
function wpu_verify_expected_hashes( $checksums_path, $slug, $version ) {
	$checksums = json_decode( (string) file_get_contents( $checksums_path ), true );
	if ( ! is_array( $checksums ) || ! isset( $checksums['files'] ) || ! is_array( $checksums['files'] ) ) {
		wpu_verify_fail( "$slug $version: the checksums file isn't wordpress.org's checksum format." );
	}
	if ( ( $checksums['plugin'] ?? null ) !== $slug || ( $checksums['version'] ?? null ) !== $version ) {
		wpu_verify_fail( "$slug $version: the checksums file is for another plugin or version." );
	}
	if ( count( $checksums['files'] ) === 0 ) {
		wpu_verify_fail( "$slug $version: the checksums file lists no files." );
	}
	$expected = array();
	foreach ( $checksums['files'] as $path => $hashes ) {
		$sha256 = $hashes['sha256'] ?? null;
		if ( is_string( $sha256 ) ) {
			$sha256 = array( $sha256 );
		}
		if ( ! is_array( $sha256 ) || count( $sha256 ) === 0 ) {
			wpu_verify_fail( "$slug $version: the checksums file has no SHA-256 for $path." );
		}
		$expected[ (string) $path ] = $sha256;
	}
	return $expected;
}

/**
 * Every file in the zip (path relative to the plugin directory => SHA-256). Entries outside
 * `<slug>/` and duplicate paths are problems.
 *
 * @param string   $zip_path  Path of the zip.
 * @param string   $slug      Pinned plugin slug.
 * @param string[] $problems  Collects what is wrong.
 * @return array<string, string>
 */
function wpu_verify_zip_hashes( $zip_path, $slug, array &$problems ) {
	$zip = new ZipArchive();
	if ( $zip->open( $zip_path, ZipArchive::RDONLY ) !== true ) {
		wpu_verify_fail( "$slug: $zip_path isn't a readable zip." );
	}
	$prefix = $slug . '/';
	$actual = array();
	for ( $index = 0; $index < $zip->numFiles; $index++ ) {
		$name = (string) $zip->getNameIndex( $index );
		if ( substr( $name, -1 ) === '/' ) {
			continue;
		}
		if ( strpos( $name, $prefix ) !== 0 ) {
			$problems[] = "outside $prefix: $name";
			continue;
		}
		$path = substr( $name, strlen( $prefix ) );
		if ( isset( $actual[ $path ] ) ) {
			$problems[] = "in the zip twice: $path";
			continue;
		}
		$contents = $zip->getFromIndex( $index );
		if ( false === $contents ) {
			$problems[] = "unreadable: $path";
			continue;
		}
		$actual[ $path ] = hash( 'sha256', $contents );
	}
	$zip->close();
	return $actual;
}

if ( count( $argv ) !== 5 ) {
	wpu_verify_fail( 'Usage: php verify-plugin-zip.php <zip> <checksums json> <slug> <version>' );
}
list( , $wpu_zip_path, $wpu_checksums_path, $wpu_slug, $wpu_version ) = $argv;

$wpu_expected = wpu_verify_expected_hashes( $wpu_checksums_path, $wpu_slug, $wpu_version );
$wpu_problems = array();
$wpu_actual   = wpu_verify_zip_hashes( $wpu_zip_path, $wpu_slug, $wpu_problems );

foreach ( $wpu_expected as $wpu_path => $wpu_hashes ) {
	if ( ! isset( $wpu_actual[ $wpu_path ] ) ) {
		$wpu_problems[] = "missing: $wpu_path";
	} elseif ( ! in_array( $wpu_actual[ $wpu_path ], $wpu_hashes, true ) ) {
		$wpu_problems[] = "checksum mismatch: $wpu_path";
	}
}
foreach ( array_keys( $wpu_actual ) as $wpu_path ) {
	if ( ! isset( $wpu_expected[ $wpu_path ] ) ) {
		$wpu_problems[] = "not in the official checksums: $wpu_path";
	}
}

if ( count( $wpu_problems ) > 0 ) {
	wpu_verify_fail( "$wpu_slug $wpu_version doesn't match wordpress.org's checksums:\n  " . implode( "\n  ", $wpu_problems ) );
}
echo "$wpu_slug $wpu_version: all " . count( $wpu_expected ) . " files match wordpress.org's checksums.\n";
