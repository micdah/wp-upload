// What a caller of the `wp-upload/v1` routes can and can't do directly, outside the app's
// server: any WordPress user with `upload_files` (an Author as much as an Editor) may call
// every route with an Application Password or a logged-in cookie and nonce.
//
// - Every route refuses callers without `upload_files` with 403 `wpu_forbidden`, never 401.
// - Cookie-authenticated calls rely on core's REST nonce check.
// - Usage only counts the places in posts the caller can't read.
// - The upload token is validated on every write path.
// - Image operations never touch files outside the uploads folder, name their backups with
//   unguessable tokens, send no server paths in errors, and refuse replacements whose
//   content isn't the item's type, whatever their name.
// - Every lock is released on error and expires when PHP dies holding it.
import { createHash, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { cookieLogin } from './support/cookies.ts'
import { env } from './support/env.ts'
import { fetchOnce } from './support/http.ts'
import {
  author,
  type Credentials,
  editor,
  type Json,
  makePng,
  plugin,
  rest,
  upload,
} from './support/rest.ts'
import { wpEval, wpEvalAvailable, wpEvalJson } from './support/variants.ts'

// Uploads and image operations wait for WordPress to make every sub-size.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 })

const NAMESPACE = '/wp-upload/v1'

interface RouteCall {
  method: string
  path: string
}

/** Every route and method the plugin registers, from the namespace's own index. */
async function registeredRoutes(): Promise<RouteCall[]> {
  const reply = await rest('GET', NAMESPACE, { as: null })
  expect(reply.status).toBe(200)
  const calls: RouteCall[] = []
  for (const [pattern, route] of Object.entries(
    reply.json.routes as Record<string, { methods: string[] }>,
  )) {
    if (pattern === NAMESPACE) continue
    const path = pattern
      .replace(/\(\?P<id>[^)]*\)/g, '1')
      .replace(/\(\?P<token>[^)]*\)/g, 'abcdefgh-0000')
    for (const method of route.methods) {
      calls.push({ method, path })
    }
  }
  return calls
}

async function call(
  { method, path }: RouteCall,
  headers: Record<string, string> = {},
): Promise<{ status: number; json: Json }> {
  const response = await fetchOnce(`${env.wpUrl}/wp-json${path}`, {
    method,
    headers,
  })
  const text = await response.text()
  let json: Json = text
  try {
    json = JSON.parse(text)
  } catch {
    // keep the text
  }
  return { status: response.status, json }
}

function authHeader(as: Credentials): Record<string, string> {
  return {
    Authorization: `Basic ${Buffer.from(`${as.user}:${as.password}`).toString('base64')}`,
  }
}

async function modifiedAt(id: number): Promise<string> {
  const reply = await rest('GET', `/wp/v2/media/${id}?context=edit`)
  expect(reply.status).toBe(200)
  return `${reply.json.modified_gmt}Z`
}

async function deleteItem(id: number): Promise<void> {
  await plugin('POST', '/media/delete', { body: { ids: [id] } })
}

const sha256 = (bytes: Buffer) =>
  createHash('sha256').update(bytes).digest('hex')

describe('routes refuse callers without upload_files', () => {
  it('answers 403 wpu_forbidden, never 401, on every route and method', async () => {
    const routes = await registeredRoutes()
    // The index lists the routes this test must cover.
    expect(routes.length).toBeGreaterThan(20)
    const refused: string[] = []
    for (const route of routes) {
      const reply = await call(route)
      if (reply.status !== 403 || reply.json?.code !== 'wpu_forbidden') {
        refused.push(
          `${route.method} ${route.path}: ${reply.status} ${reply.json?.code}`,
        )
      }
    }
    expect(refused).toEqual([])
  })

  it.skipIf(!wpEvalAvailable)(
    'answers 403 wpu_forbidden to a logged-in Contributor on every route and method',
    async () => {
      const login = `contributor-${randomUUID().slice(0, 8)}`
      wpEval(
        `wp_insert_user( array( 'user_login' => '${login}', 'user_pass' => wp_generate_password(), 'user_email' => '${login}@example.com', 'role' => 'contributor' ) );`,
      )
      const session = cookieLogin(login)
      try {
        const served: string[] = []
        for (const route of await registeredRoutes()) {
          const reply = await call(route, {
            Cookie: session.cookie,
            'X-WP-Nonce': session.nonce,
          })
          if (reply.status !== 403 || reply.json?.code !== 'wpu_forbidden') {
            served.push(
              `${route.method} ${route.path}: ${reply.status} ${reply.json?.code}`,
            )
          }
        }
        expect(served).toEqual([])
      } finally {
        session.logout()
        wpEval(
          `require_once ABSPATH . 'wp-admin/includes/user.php'; wp_delete_user( get_user_by( 'login', '${login}' )->ID );`,
        )
      }
    },
  )
})

describe.skipIf(!wpEvalAvailable)('cookie-authenticated calls', () => {
  let login: ReturnType<typeof cookieLogin>

  beforeAll(() => {
    login = cookieLogin(editor.user)
  })

  afterAll(() => {
    login.logout()
  })

  it('are served with a valid REST nonce', async () => {
    const reply = await call(
      { method: 'GET', path: `${NAMESPACE}/rev` },
      { Cookie: login.cookie, 'X-WP-Nonce': login.nonce },
    )
    expect(reply.status).toBe(200)
  })

  it('are anonymous without a nonce, so every route refuses them with 403', async () => {
    const routes = await registeredRoutes()
    const served: string[] = []
    for (const route of routes) {
      const reply = await call(route, { Cookie: login.cookie })
      if (reply.status !== 403 || reply.json?.code !== 'wpu_forbidden') {
        served.push(
          `${route.method} ${route.path}: ${reply.status} ${reply.json?.code}`,
        )
      }
    }
    expect(served).toEqual([])
  })

  it('are refused by core with a wrong nonce', async () => {
    const reply = await call(
      { method: 'POST', path: `${NAMESPACE}/maintenance/step` },
      { Cookie: login.cookie, 'X-WP-Nonce': 'not-a-nonce' },
    )
    expect(reply.status).toBe(403)
    expect(reply.json.code).toBe('rest_cookie_invalid_nonce')
  })
})

describe.skipIf(author === null)('usage as seen by an Author', () => {
  it('counts another user’s draft without its id, type, status, title or links', async () => {
    const image = await upload(
      'security-usage-draft.png',
      makePng(64, 64),
      'image/png',
    )
    const created = await rest('POST', '/wp/v2/posts', {
      body: {
        title: 'Unannounced product launch',
        status: 'draft',
        content: `<!-- wp:image {"id":${image.id}} -->\n<figure class="wp-block-image"><img src="${image.source_url}" class="wp-image-${image.id}"/></figure>\n<!-- /wp:image -->`,
      },
    })
    expect(created.status).toBe(201)
    const postId = created.json.id as number
    try {
      const asEditor = await plugin('GET', `/usage?ids=${image.id}`)
      expect(asEditor.json.items[0]).toMatchObject({
        count: 1,
        unreadable: 0,
        refs: [
          {
            postId,
            postType: 'post',
            title: 'Unannounced product launch',
            status: 'draft',
          },
        ],
      })
      const asAuthor = await plugin('GET', `/usage?ids=${image.id}`, {
        as: author,
      })
      expect(asAuthor.status).toBe(200)
      expect(asAuthor.json.items[0]).toEqual({
        id: image.id,
        count: 1,
        unreadable: 1,
        refs: [],
      })
      expect(Object.keys(asAuthor.json).sort()).toEqual([
        'complete',
        'items',
        'rev',
      ])
    } finally {
      await rest('DELETE', `/wp/v2/posts/${postId}?force=true`)
      await deleteItem(image.id)
    }
  })
})

describe.skipIf(!wpEvalAvailable)('the upload token', () => {
  it('stores only a valid token, whatever writes it', async () => {
    const item = await upload(
      'security-token.png',
      makePng(32, 32),
      'image/png',
    )
    try {
      const stored = (value: string) =>
        wpEvalJson(`
          update_post_meta( ${item.id}, '_wpu_upload_token', ${JSON.stringify(value)} );
          echo wp_json_encode( get_post_meta( ${item.id}, '_wpu_upload_token', true ) );
        `)
      expect(stored('3f2a9c1e-0b4d-4c3a-9e2f-1a2b3c4d5e6f')).toBe(
        '3f2a9c1e-0b4d-4c3a-9e2f-1a2b3c4d5e6f',
      )
      expect(stored("x' OR '1'='1")).toBe('')
      expect(stored('short')).toBe('')
      expect(stored(`${'a'.repeat(64)}\n`)).toBe('')
    } finally {
      await deleteItem(item.id)
    }
  })
})

describe.skipIf(!wpEvalAvailable)('image operations', () => {
  it('send no server paths in errors, and release the item lock on error', async () => {
    const item = await upload(
      'security-corrupt.png',
      makePng(64, 64),
      'image/png',
    )
    try {
      const root = wpEval(`
        file_put_contents( get_attached_file( ${item.id} ), str_repeat( 'x', 200 ) );
        echo ABSPATH;
      `)
      const reply = await plugin('POST', `/media/${item.id}/regenerate`, {
        body: {},
      })
      expect(reply.status).toBe(500)
      expect(reply.json.code).toBe('wpu_image_error')
      const reason = String(reply.json.data.reason)
      expect(reason).not.toBe('')
      expect(reason).toContain('security-corrupt')
      expect(reason).not.toContain(root)
      expect(reason).not.toContain('/wp-content/')
      expect(
        wpEval(
          `echo \\WpUpload\\Companion\\Images\\Lock::held( ${item.id} ) ? 'held' : 'free';`,
        ),
      ).toBe('free')
    } finally {
      await deleteItem(item.id)
    }
  })

  it('never write or delete files outside the uploads folder', async () => {
    const item = await upload(
      'security-outside.png',
      makePng(400, 300),
      'image/png',
    )
    const folder = `wpu-outside-uploads-${randomUUID()}`
    let deleted = false
    const listOutside = () =>
      wpEvalJson(`
        $dir   = WP_CONTENT_DIR . '/${folder}';
        $files = array();
        foreach ( (array) glob( $dir . '/*' ) as $path ) {
          $files[ basename( $path ) ] = hash_file( 'sha256', $path );
        }
        echo wp_json_encode( $files );
      `) as Record<string, string>
    wpEval(`
      $dir = WP_CONTENT_DIR . '/${folder}';
      wp_mkdir_p( $dir );
      copy( get_attached_file( ${item.id} ), $dir . '/outside.png' );
      update_post_meta( ${item.id}, '_wp_attached_file', '../${folder}/outside.png' );
    `)
    try {
      const before = listOutside()
      expect(Object.keys(before)).toEqual(['outside.png'])
      const regenerate = await plugin('POST', `/media/${item.id}/regenerate`, {
        body: {},
      })
      expect(regenerate.status).toBe(500)
      expect(regenerate.json.code).toBe('wpu_io_error')
      const edit = await plugin('POST', `/media/${item.id}/edit`, {
        body: {
          ops: [{ op: 'flipH' }],
          applyTo: 'all',
          expectedModified: await modifiedAt(item.id),
        },
      })
      expect(edit.status).toBe(500)
      expect(edit.json.code).toBe('wpu_io_error')
      // The plugin's own deletes (an undo stack's files on attachment delete, clean-up after
      // an operation) refuse a path that leaves the uploads folder.
      wpEval(`
        $uploads = wp_get_upload_dir()['basedir'];
        \\WpUpload\\Companion\\Images\\Files::delete( $uploads . '/../${folder}', 'outside.png' );
        \\WpUpload\\Companion\\Images\\Files::delete( WP_CONTENT_DIR . '/${folder}', 'outside.png' );
      `)
      await deleteItem(item.id)
      deleted = true
      expect(listOutside()).toEqual(before)
    } finally {
      if (!deleted) await deleteItem(item.id)
      wpEval(`
        $dir = WP_CONTENT_DIR . '/${folder}';
        array_map( 'unlink', (array) glob( $dir . '/*' ) );
        rmdir( $dir );
      `)
    }
  })

  it('name edit backups with 64 random bits', async () => {
    const item = await upload(
      'security-backup-name.png',
      makePng(64, 48),
      'image/png',
    )
    try {
      const edit = await plugin('POST', `/media/${item.id}/edit`, {
        body: {
          ops: [{ op: 'flipH' }],
          applyTo: 'all',
          expectedModified: await modifiedAt(item.id),
        },
      })
      expect(edit.status).toBe(200)
      const entry = wpEvalJson(`
        $stack = get_post_meta( ${item.id}, '_wpu_edit_backups', true );
        echo wp_json_encode( array( 'token' => $stack[0]['token'], 'saved' => array_values( $stack[0]['saved'] ) ) );
      `) as { token: string; saved: string[] }
      expect(entry.token).toMatch(/^[0-9a-f]{16}$/)
      expect(entry.saved.length).toBeGreaterThan(0)
      for (const name of entry.saved) {
        expect(name).toContain(entry.token)
      }
    } finally {
      await deleteItem(item.id)
    }
  })

  describe('replace', () => {
    let item: Json
    let original: string

    beforeAll(async () => {
      item = await upload('security-replace.png', makePng(80, 60), 'image/png')
      original = wpEval(
        `echo hash_file( 'sha256', get_attached_file( ${item.id} ) );`,
      )
    })

    afterAll(async () => {
      await deleteItem(item.id)
    })

    async function replaceWith(name: string, bytes: Buffer, mime: string) {
      const form = new FormData()
      form.append(
        'file',
        new Blob([new Uint8Array(bytes)], { type: mime }),
        name,
      )
      form.append('expectedModified', await modifiedAt(item.id))
      return plugin('POST', `/media/${item.id}/replace`, { form })
    }

    it('refuses content that isn’t an allowed image, whatever its name', async () => {
      const svg = Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      )
      const php = Buffer.from('<?php echo "owned";')
      for (const [name, bytes] of [
        ['photo.png', svg],
        ['photo.svg', svg],
        ['photo.png', php],
        ['photo.php', php],
      ] as const) {
        const reply = await replaceWith(name, bytes, 'image/png')
        expect(reply.status, name).toBe(415)
        expect(reply.json.code, name).toBe('wpu_unsupported_type')
      }
      expect(
        wpEval(`echo hash_file( 'sha256', get_attached_file( ${item.id} ) );`),
      ).toBe(original)
    })

    it('stores a valid image under the item’s own name, never the uploaded one', async () => {
      const bytes = makePng(90, 70)
      const reply = await replaceWith('../../evil.php.png', bytes, 'image/png')
      expect(reply.status).toBe(200)
      const after = wpEvalJson(`
        $file    = get_attached_file( ${item.id} );
        $uploads = wp_get_upload_dir()['basedir'];
        $found   = array_merge(
          (array) glob( dirname( $file ) . '/*evil*' ),
          (array) glob( $uploads . '/*evil*' ),
          (array) glob( $uploads . '/*/*/*evil*' ),
          (array) glob( WP_CONTENT_DIR . '/*evil*' ),
          (array) glob( ABSPATH . '*evil*' )
        );
        echo wp_json_encode( array( 'name' => basename( $file ), 'hash' => hash_file( 'sha256', $file ), 'evil' => $found ) );
      `) as { name: string; hash: string; evil: string[] }
      expect(after.name).toBe(String(item.source_url).split('/').pop())
      expect(after.hash).toBe(sha256(bytes))
      expect(after.evil).toEqual([])
    })
  })
})

describe.skipIf(!wpEvalAvailable)('locks', () => {
  it('expire when PHP dies holding the item lock', async () => {
    const item = await upload(
      'security-lock-death.png',
      makePng(400, 300),
      'image/png',
    )
    const regenerate = (headers: Record<string, string> = {}) =>
      call(
        { method: 'POST', path: `${NAMESPACE}/media/${item.id}/regenerate` },
        { ...authHeader(editor), ...headers },
      )
    try {
      // PHP is killed while WordPress saves the new sizes, under the lock.
      const died = await regenerate({ 'X-WPU-Dev-Die-In-Subsizes': '1' })
      expect(died.status).toBe(500)
      const locked = await regenerate()
      expect(locked.status).toBe(409)
      expect(locked.json.code).toBe('wpu_locked')
      // Ten minutes pass: the lock's expiry is moved into the past.
      wpEval(`
        global $wpdb;
        $wpdb->query( $wpdb->prepare( "UPDATE {$wpdb->options} SET option_value = CONCAT( %d, ':', SUBSTRING_INDEX( option_value, ':', -1 ) ) WHERE option_name = %s", time() - 1, 'wpu_image_lock_${item.id}' ) );
        wp_cache_delete( 'wpu_image_lock_${item.id}', 'options' );
      `)
      const after = await regenerate()
      expect(after.status).toBe(200)
      expect(
        wpEval(
          `echo \\WpUpload\\Companion\\Images\\Lock::held( ${item.id} ) ? 'held' : 'free';`,
        ),
      ).toBe('free')
    } finally {
      await deleteItem(item.id)
    }
  })

  it('release the maintenance lock when a step fails', () => {
    const result = wpEvalJson(`
      $fail = static function ( $query ) {
        if ( false !== strpos( $query, 'COUNT(*)' ) ) {
          throw new RuntimeException( 'database failed' );
        }
        return $query;
      };
      add_filter( 'query', $fail );
      try {
        \\WpUpload\\Companion\\Rest\\MaintenanceController::step( new WP_REST_Request( 'POST', '/wp-upload/v1/maintenance/step' ) );
        $threw = false;
      } catch ( RuntimeException $error ) {
        $threw = true;
      }
      remove_filter( 'query', $fail );
      echo wp_json_encode( array( 'threw' => $threw, 'held' => \\WpUpload\\Companion\\Mutation\\OptionLock::held( 'wpu_maintenance_lock' ) ) );
    `)
    expect(result).toEqual({ threw: true, held: false })
  })

  it('release the schema locks when a schema update fails', () => {
    const results = wpEvalJson(`
      $indexes = array(
        array( '\\\\WpUpload\\\\Companion\\\\Index\\\\MediaIndex', 'wpu_media_index_db_version', 'wpu_media_index_schema_lock' ),
        array( '\\\\WpUpload\\\\Companion\\\\Index\\\\UsageIndex', 'wpu_usage_index_db_version', 'wpu_usage_index_schema_lock' ),
      );
      $fail    = static function () {
        throw new RuntimeException( 'schema update failed' );
      };
      $results = array();
      foreach ( $indexes as list( $class, $option, $lock ) ) {
        $version = get_option( $option );
        update_option( $option, 'outdated' );
        add_filter( 'dbdelta_queries', $fail );
        try {
          $class::ensure_schema();
          $threw = false;
        } catch ( RuntimeException $error ) {
          $threw = true;
        }
        remove_filter( 'dbdelta_queries', $fail );
        $held = \\WpUpload\\Companion\\Mutation\\OptionLock::held( $lock );
        update_option( $option, $version );
        $results[] = array( 'threw' => $threw, 'held' => $held );
      }
      echo wp_json_encode( $results );
    `)
    expect(results).toEqual([
      { threw: true, held: false },
      { threw: true, held: false },
    ])
  })
})
