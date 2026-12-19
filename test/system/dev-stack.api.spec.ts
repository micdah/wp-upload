import { expect, apiTest as test } from '../support/fixtures.ts'
import {
  adminLogin,
  authorLogin,
  type Credentials,
  editorLogin,
  rest,
} from '../support/plugin-api.ts'

// The test stack's own hook, not the plugin's: the dev mu-plugin's `POST /wpu-dev/v1/eval`
// (dev/wordpress/mu-plugins/wpu-dev.php), which the PHP-level checks use. It runs arbitrary
// PHP, so only an administrator may call it.

function evalAs(as: Credentials | null, php: string) {
  return rest('POST', '/wpu-dev/v1/eval', { body: { php }, as })
}

test.describe('the dev stack eval route', () => {
  test('runs PHP as wp eval does, for an administrator', async () => {
    const reply = await evalAs(
      adminLogin,
      "echo wp_json_encode( array( get_current_user_id(), function_exists( 'is_plugin_active' ) ) );",
    )
    expect(reply.status).toBe(200)
    // No current user (as `wp eval` without --user), and the admin includes loaded.
    expect(JSON.parse(reply.body.output)).toEqual([0, true])
  })

  test('answers 500 with the message and the output so far when the code throws', async () => {
    const reply = await evalAs(
      adminLogin,
      "echo 'before'; throw new RuntimeException( 'boom' );",
    )
    expect(reply.status).toBe(500)
    expect(reply.body.code).toBe('wpu_dev_eval_failed')
    expect(reply.body.message).toContain('RuntimeException: boom')
    expect(reply.body.data.output).toBe('before')
  })

  test('refuses the app user, the Author and anonymous requests', async () => {
    const php = "echo 'ran';"
    expect((await evalAs(editorLogin, php)).status).toBe(403)
    expect((await evalAs(authorLogin, php)).status).toBe(403)
    expect((await evalAs(null, php)).status).toBe(401)
  })
})
