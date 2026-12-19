// The test stack's addresses and fixed credentials (dev/stack.yml, dev/wordpress/setup/users.php).
// The tests run in the stack's `tests` container, which shares the proxy's network: the app is
// at http://localhost/wp-upload/ and WordPress at http://wordpress.

export const stack = {
  appUrl: 'http://localhost/wp-upload/',
  wordpressUrl: 'http://wordpress',
  // The app's own login (the session cookie), not a WordPress account.
  loginUser: 'dev',
  loginPassword: 'dev-password',
  // The Editor app user (switchable with the `role=` variant).
  appUser: 'wpu-app',
  appPassword: 'wpudevapppassword0000000',
  // The separate Author user, for per-item permissions on another user's media.
  authorUser: 'wpu-author',
  authorPassword: 'wpudevauthorpassword0000',
  adminUser: 'admin',
  adminPassword: 'admin',
  // The administrator's app password, for the dev mu-plugin's eval route.
  adminAppPassword: 'wpudevadminpassword00000',
} as const

export type StackEnv = typeof stack

export function stackEnv(): StackEnv {
  return stack
}
