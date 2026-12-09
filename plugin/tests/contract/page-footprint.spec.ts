// The plugin adds nothing to the site outside its REST routes: on a front-end page and on a
// wp-admin page that isn't its own it makes no queries, remote calls or option writes and
// prints nothing; it registers no admin-ajax, admin-post, XML-RPC, shortcode or page hooks;
// and its file prints nothing when requested directly. What runs on a page load depends on
// how the plugin is installed (regular plugin or mu-plugin), so this spec is install-sensitive.
//
// A probe mu-plugin, written for this spec and removed after it, records the queries whose
// call stack passes through the plugin's classes (SAVEQUERIES) and the remote calls it starts,
// on requests that carry the probe header only.
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cookieLogin } from './support/cookies.ts'
import { env } from './support/env.ts'
import { fetchOnce } from './support/http.ts'
import { info } from './support/library.ts'
import {
  WP_EVAL_SKIP_REASON,
  wpEval,
  wpEvalAvailable,
  wpEvalInWebRequest,
  wpEvalJson,
} from './support/variants.ts'

const PROBE_FILE = 'wpu-footprint-probe.php'

const PROBE = `<?php
// Test probe (removed after the run): what the wp-upload companion plugin does on a request
// with the X-WPU-Footprint-Probe header, written to wp-content for the test to read.
if ( empty( $_SERVER['HTTP_X_WPU_FOOTPRINT_PROBE'] ) ) {
	return;
}
if ( ! defined( 'SAVEQUERIES' ) ) {
	define( 'SAVEQUERIES', true );
}
$GLOBALS['wpu_footprint_remote'] = array();
add_filter(
	'pre_http_request',
	function ( $pre, $args, $url ) {
		foreach ( debug_backtrace( DEBUG_BACKTRACE_IGNORE_ARGS ) as $frame ) {
			if ( isset( $frame['class'] ) && 0 === strpos( $frame['class'], 'WpUpload\\\\Companion\\\\' ) ) {
				$GLOBALS['wpu_footprint_remote'][] = $url;
				break;
			}
		}
		return $pre;
	},
	10,
	3
);
add_action(
	'shutdown',
	function () {
		global $wpdb;
		$queries = array();
		foreach ( (array) $wpdb->queries as $query ) {
			if ( false !== strpos( (string) $query[2], 'WpUpload\\\\Companion\\\\' ) ) {
				$queries[] = $query[0];
			}
		}
		$key = preg_replace( '/[^a-z0-9]/', '', strtolower( (string) $_SERVER['HTTP_X_WPU_FOOTPRINT_PROBE'] ) );
		file_put_contents(
			WP_CONTENT_DIR . '/wpu-footprint-' . $key . '.json',
			wp_json_encode(
				array(
					'queries' => $queries,
					'remote'  => $GLOBALS['wpu_footprint_remote'],
					'total'   => count( (array) $wpdb->queries ),
				)
			)
		);
	},
	PHP_INT_MAX
);
`

interface Footprint {
  queries: string[]
  remote: string[]
  total: number
}

interface ProbedPage {
  status: number
  body: string
  footprint: Footprint
}

/** Loads a page with the probe on, and reads what the plugin did. */
async function probe(path: string, cookie?: string): Promise<ProbedPage> {
  const key = randomUUID().replace(/-/g, '')
  const headers: Record<string, string> = { 'X-WPU-Footprint-Probe': key }
  if (cookie) headers.Cookie = cookie
  const response = await fetchOnce(`${env.wpUrl}${path}`, {
    headers,
    redirect: 'manual',
  })
  const body = await response.text()
  const footprint = wpEvalJson(`
    $file = WP_CONTENT_DIR . '/wpu-footprint-${key}.json';
    $data = file_get_contents( $file );
    unlink( $file );
    echo $data;
  `) as Footprint
  return { status: response.status, body, footprint }
}

describe.skipIf(!wpEvalAvailable)('the plugin outside its REST routes', () => {
  beforeAll(() => {
    const source = Buffer.from(PROBE).toString('base64')
    wpEval(
      `file_put_contents( WPMU_PLUGIN_DIR . '/${PROBE_FILE}', base64_decode( '${source}' ) );`,
    )
  })

  afterAll(() => {
    wpEval(`unlink( WPMU_PLUGIN_DIR . '/${PROBE_FILE}' );`)
  })

  it('makes no queries or remote calls and prints nothing on a front-end page', async () => {
    const page = await probe('/')
    expect(page.status).toBe(200)
    // The probe saw the page's queries, so an empty list means none were the plugin's.
    expect(page.footprint.total).toBeGreaterThan(0)
    expect(page.footprint.queries).toEqual([])
    expect(page.footprint.remote).toEqual([])
    expect(page.body).not.toContain('wp-upload-companion')
  })

  it('makes no queries or remote calls and prints nothing on a wp-admin page that isn’t its own', async () => {
    const login = cookieLogin('administrator')
    try {
      const page = await probe('/wp-admin/profile.php', login.cookie)
      expect(page.status).toBe(200)
      expect(page.footprint.total).toBeGreaterThan(0)
      expect(page.footprint.queries).toEqual([])
      expect(page.footprint.remote).toEqual([])
      expect(page.body).not.toContain('wp-upload-companion')
    } finally {
      login.logout()
    }
  })

  // In WP-CLI the plugin records the callback on every load, so this needs the eval route.
  it.skipIf(!wpEvalInWebRequest)(
    'records its uninstall callback when the Plugins screen loads',
    async () => {
      const { install } = await info()
      if (install !== 'plugin') {
        return // A mu-plugin can't be uninstalled.
      }
      const file = 'wp-upload-companion/wp-upload-companion.php'
      const stored = `
      $stored = (array) get_option( 'uninstall_plugins', array() );
      echo wp_json_encode( $stored['${file}'] ?? null );
    `
      wpEval(`
      $stored = (array) get_option( 'uninstall_plugins', array() );
      unset( $stored['${file}'] );
      update_option( 'uninstall_plugins', $stored );
    `)
      expect(wpEvalJson(stored)).toBeNull()
      const login = cookieLogin('administrator')
      try {
        const page = await probe('/wp-admin/plugins.php', login.cookie)
        expect(page.status).toBe(200)
      } finally {
        login.logout()
      }
      expect(wpEvalJson(stored)).toEqual([
        'WpUpload\\Companion\\Plugin',
        'uninstall',
      ])
    },
  )

  it('registers no admin-ajax, admin-post, XML-RPC, shortcode or page-output hooks', () => {
    const hooks = wpEvalJson(`
      $ours = static function ( $callback ) {
        if ( $callback instanceof Closure ) {
          $scope = ( new ReflectionFunction( $callback ) )->getClosureScopeClass();
          return null !== $scope && 0 === strpos( $scope->getName(), 'WpUpload\\\\Companion\\\\' );
        }
        if ( is_array( $callback ) ) {
          $class = is_object( $callback[0] ) ? get_class( $callback[0] ) : (string) $callback[0];
          return 0 === strpos( $class, 'WpUpload\\\\Companion\\\\' );
        }
        return is_string( $callback ) && 0 === strpos( $callback, 'WpUpload\\\\Companion\\\\' );
      };
      $names = array();
      foreach ( $GLOBALS['wp_filter'] as $hook => $wp_hook ) {
        foreach ( $wp_hook->callbacks as $callbacks ) {
          foreach ( $callbacks as $callback ) {
            if ( $ours( $callback['function'] ) ) {
              $names[] = $hook;
            }
          }
        }
      }
      $shortcodes = array();
      foreach ( $GLOBALS['shortcode_tags'] as $tag => $callback ) {
        if ( $ours( $callback ) ) {
          $shortcodes[] = $tag;
        }
      }
      echo wp_json_encode( array( 'hooks' => array_values( array_unique( $names ) ), 'shortcodes' => $shortcodes ) );
    `) as { hooks: string[]; shortcodes: string[] }
    // The plugin is loaded: it does hook into WordPress.
    expect(hooks.hooks).toContain('rest_api_init')
    const entryPoints = hooks.hooks.filter((hook) =>
      /^(wp_ajax_|admin_post|xmlrpc_)/.test(hook),
    )
    expect(entryPoints).toEqual([])
    const pageOutput = hooks.hooks.filter((hook) =>
      [
        'wp_enqueue_scripts',
        'admin_enqueue_scripts',
        'enqueue_block_assets',
        'enqueue_block_editor_assets',
        'wp_head',
        'wp_footer',
        'admin_head',
        'admin_footer',
        'admin_menu',
        'admin_notices',
        'template_redirect',
        'the_content',
        'widgets_init',
      ].includes(hook),
    )
    expect(pageOutput).toEqual([])
    expect(hooks.shortcodes).toEqual([])
  })

  it('prints nothing when its file is requested directly', async () => {
    const { install } = await info()
    const path =
      install === 'mu-plugin'
        ? '/wp-content/mu-plugins/wp-upload-companion.php'
        : '/wp-content/plugins/wp-upload-companion/wp-upload-companion.php'
    const response = await fetchOnce(`${env.wpUrl}${path}`, {})
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('')
  })
})

describe.skipIf(wpEvalAvailable)('the plugin outside its REST routes', () => {
  it.skip(`needs PHP inside WordPress (${WP_EVAL_SKIP_REASON})`, () => {})
})
