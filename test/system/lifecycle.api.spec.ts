import { expect, apiTest as test } from '../support/fixtures.ts'
import {
  type Credentials,
  ensureMediaIndexReady,
  info,
  PLUGIN,
  rest,
  wpEval,
  wpEvalJson,
} from '../support/plugin-api.ts'

// The companion plugin's lifecycle hooks when the plugin is managed through core's REST API
// (`/wp/v2/plugins`) rather than wp-admin or WP-CLI. Needs an administrator: the test creates
// a temporary Application Password for one.

test.describe.configure({ mode: 'default', timeout: 120_000 })

const PLUGIN_FILE = 'wp-upload-companion/wp-upload-companion.php'
const PLUGIN_ID = 'wp-upload-companion/wp-upload-companion'

interface TemporaryAdmin extends Credentials {
  id: number
  uuid: string
}

test.describe("deactivation through core's REST API", () => {
  let admin: TemporaryAdmin

  test.beforeAll(async () => {
    admin = (await wpEvalJson(`
      $admins  = get_users( array( 'role' => 'administrator', 'number' => 1 ) );
      $created = WP_Application_Passwords::create_new_application_password( $admins[0]->ID, array( 'name' => 'wpu-lifecycle-test' ) );
      echo wp_json_encode( array( 'id' => $admins[0]->ID, 'user' => $admins[0]->user_login, 'password' => $created[0], 'uuid' => $created[1]['uuid'] ) );
    `)) as TemporaryAdmin
  })

  test.afterAll(async () => {
    // Whatever happened, leave the plugin active and the password gone.
    await wpEval(
      `if ( ! is_plugin_active( '${PLUGIN_FILE}' ) ) { activate_plugin( '${PLUGIN_FILE}' ); } WP_Application_Passwords::delete_application_password( ${admin.id}, '${admin.uuid}' );`,
    )
    await ensureMediaIndexReady()
  })

  test('marks the index stale when the plugin is deactivated over REST', async () => {
    await ensureMediaIndexReady()
    const before = await rest('GET', `${PLUGIN}/rev`)
    expect(before.status).toBe(200)

    const off = await rest('POST', `/wp/v2/plugins/${PLUGIN_ID}`, {
      as: admin,
      body: { status: 'inactive' },
    })
    expect(off.status, off.text.slice(0, 300)).toBe(200)
    expect(off.body.status).toBe('inactive')
    const on = await rest('POST', `/wp/v2/plugins/${PLUGIN_ID}`, {
      as: admin,
      body: { status: 'active' },
    })
    expect(on.status, on.text.slice(0, 300)).toBe(200)

    const after = await info()
    expect(after.index.media.state).toBe('stale')
    expect(BigInt(after.rev)).toBeGreaterThan(BigInt(before.body.rev))
    await ensureMediaIndexReady()
    expect((await info()).index.media.state).toBe('ready')
  })
})
