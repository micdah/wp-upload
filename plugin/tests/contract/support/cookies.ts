// A browser-style WordPress login for one user: auth cookies and a REST nonce made inside
// WordPress through the dev stack's eval route, so tests can call wp-admin pages and the
// REST API the way a logged-in browser does, without the user's password.
import { wpEvalJson } from './variants.ts'

export interface CookieLogin {
  /** the `Cookie` header value */
  cookie: string
  /** a valid `X-WP-Nonce` for the `wp_rest` action */
  nonce: string
  /** ends the session the cookies belong to */
  logout(): void
}

function phpString(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
}

/** Logs `login` in (a user login name, or `administrator` for the first administrator). */
export function cookieLogin(login: string): CookieLogin {
  const userLookup =
    login === 'administrator'
      ? "$user = get_users( array( 'role' => 'administrator', 'number' => 1 ) )[0];"
      : `$user = get_user_by( 'login', ${phpString(login)} );`
  const session = wpEvalJson(`
    ${userLookup}
    $expiration = time() + HOUR_IN_SECONDS;
    $token      = WP_Session_Tokens::get_instance( $user->ID )->create( $expiration );
    $logged_in  = wp_generate_auth_cookie( $user->ID, $expiration, 'logged_in', $token );
    $_COOKIE[ LOGGED_IN_COOKIE ] = $logged_in;
    wp_set_current_user( $user->ID );
    echo wp_json_encode( array(
      'user'    => $user->ID,
      'token'   => $token,
      'nonce'   => wp_create_nonce( 'wp_rest' ),
      'cookies' => array(
        AUTH_COOKIE        => wp_generate_auth_cookie( $user->ID, $expiration, 'auth', $token ),
        SECURE_AUTH_COOKIE => wp_generate_auth_cookie( $user->ID, $expiration, 'secure_auth', $token ),
        LOGGED_IN_COOKIE   => $logged_in,
      ),
    ) );
  `) as {
    user: number
    token: string
    nonce: string
    cookies: Record<string, string>
  }
  return {
    cookie: Object.entries(session.cookies)
      .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
      .join('; '),
    nonce: session.nonce,
    logout() {
      wpEvalJson(
        `WP_Session_Tokens::get_instance( ${session.user} )->destroy( ${phpString(session.token)} ); echo 'null';`,
      )
    },
  }
}
