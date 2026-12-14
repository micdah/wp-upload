// Runs a command (the client's Vitest run) in a private network namespace,
// when the system allows one; otherwise runs it as is.
//
//   node scripts/isolated-network.mjs vitest run
//
// Why: Chromium fails the requests waiting for a connection with
// ERR_NETWORK_CHANGED whenever the host's network interfaces change, and
// Docker adds and removes a veth interface for every container it starts or
// stops. With dev/run stacks busy on the same machine, the browser specs'
// module requests to Vite failed that way ("Failed to fetch dynamically
// imported module"). In its own namespace the browser sees no such change.
// Inside a container (dev/run's runner, CI) or off Linux there is nothing
// to isolate from, and unshare is usually not allowed: the command runs
// directly.

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { constants } from 'node:os'

const UNSHARE = ['--user', '--map-current-user', '--net', '--keep-caps']
// Loopback for Vite, plus one more interface (a veth pair, which hosts that
// run Docker have): with loopback alone the browser says it is offline.
// The browser also needs an address on it. Not an IPv6 link-local one: the
// kernel adds those about 1.5 s after the link comes up, just as the browser
// loads its first test iframes, and that change failed their module requests
// the same way (a tester that never started: "did not become ready within
// 60000ms"). A fixed IPv4 address from the documentation range is there
// before the browser starts.
// (A kernel booted without IPv6 has no addrgenmode to set.)
const IPV6 = existsSync('/proc/sys/net/ipv6')
const NETWORK_UP = [
  'ip link set lo up',
  'ip link add wpu0 type veth peer name wpu1',
  ...(IPV6
    ? ['ip link set wpu0 addrgenmode none', 'ip link set wpu1 addrgenmode none']
    : []),
  'ip addr add 192.0.2.1/24 dev wpu0',
  'ip link set wpu0 up',
  'ip link set wpu1 up',
].join(' && ')

/** Whether unshare can make the namespace and bring its network up. */
function canIsolate() {
  if (process.platform !== 'linux') {
    return false
  }
  const probe = spawnSync('unshare', [...UNSHARE, 'sh', '-c', NETWORK_UP], {
    stdio: 'ignore',
  })
  if (probe.status === 0) {
    return true
  }
  if (!inContainer()) {
    console.error(
      `isolated-network: running without a private network namespace (${whyNot()}); Docker's interface changes can fail browser requests with ERR_NETWORK_CHANGED.`,
    )
  }
  return false
}

/** dev/run's runner and CI run in containers, where falling back is expected. */
function inContainer() {
  return existsSync('/.dockerenv') || existsSync('/run/.containerenv')
}

/** The likely reason the probe failed, for a host where it should work. */
function whyNot() {
  const unshare = spawnSync(
    'unshare',
    ['--user', '--map-current-user', 'true'],
    {
      encoding: 'utf8',
    },
  )
  if (unshare.error) {
    return 'no unshare command (util-linux)'
  }
  if (/unrecognized option|invalid option/.test(unshare.stderr)) {
    return 'this unshare has no --map-current-user (util-linux 2.38 or newer has it)'
  }
  if (unshare.status !== 0) {
    return restrictedByAppArmor()
      ? 'AppArmor restricts unprivileged user namespaces (kernel.apparmor_restrict_unprivileged_userns=1)'
      : `user namespaces are not allowed: ${unshare.stderr.trim() || 'unshare failed'}`
  }
  if (spawnSync('ip', ['-V'], { stdio: 'ignore' }).error) {
    return 'no ip command (iproute2)'
  }
  return 'the namespace could not bring its network up'
}

function restrictedByAppArmor() {
  const setting = '/proc/sys/kernel/apparmor_restrict_unprivileged_userns'
  return existsSync(setting) && readFileSync(setting, 'utf8').trim() === '1'
}

function run(command, args) {
  const child = spawn(command, args, { stdio: 'inherit' })
  child.on('error', (error) => {
    console.error(error.message)
    process.exit(1)
  })
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => child.kill(signal))
  }
  child.on('exit', (code, signal) => {
    process.exit(signal ? 128 + constants.signals[signal] : (code ?? 1))
  })
}

const [command, ...args] = process.argv.slice(2)
if (!command) {
  console.error('usage: node scripts/isolated-network.mjs <command> [args…]')
  process.exit(2)
}
if (canIsolate()) {
  run('unshare', [
    ...UNSHARE,
    'sh',
    '-c',
    `${NETWORK_UP} && exec "$@"`,
    'sh',
    command,
    ...args,
  ])
} else {
  run(command, args)
}
