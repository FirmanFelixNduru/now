// Starts local Supabase with every published port bound to 127.0.0.1 only.
// Never use `supabase start` directly: Docker would publish Studio (no login) and Postgres
// (default password) on 0.0.0.0, visible to everyone on the same Wi-Fi.
import { spawnSync } from 'node:child_process';

const NETWORK = 'now_local';
const BINDING = 'com.docker.network.bridge.host_binding_ipv4';
const env = { ...process.env, DO_NOT_TRACK: '1' };

const docker = (...args) => spawnSync('docker', args, { encoding: 'utf8' });
const supabase = (command) =>
  spawnSync(`npx supabase ${command}`, { shell: true, encoding: 'utf8', env });
const fail = (message) => {
  console.error(message);
  process.exit(1);
};

const inspect = () => docker('network', 'inspect', NETWORK, '--format', `{{index .Options "${BINDING}"}}`);
if (inspect().status !== 0) docker('network', 'create', '-o', `${BINDING}=127.0.0.1`, NETWORK);
if (inspect().stdout?.trim() !== '127.0.0.1') {
  fail(`Docker network "${NETWORK}" is missing or not bound to 127.0.0.1. Is Docker running?`);
}

// stdout holds the local secret keys, so it is not printed.
const start = supabase(`start --network-id ${NETWORK}`);

const containers = () => {
  const ps = docker('ps', '--filter', 'name=supabase_', '--format', '{{.Names}}\t{{.Ports}}');
  if (ps.status !== 0) return null;
  return ps.stdout.split('\n').filter((line) => line.split('\t')[0].endsWith('_now'));
};

// Stops the stack and proves it: "stopped" is never reported on the CLI exit code alone.
const stopAndFail = (reason) => {
  supabase('stop');
  const left = containers();
  if (left === null || left.length > 0) {
    const names = left?.map((line) => line.split('\t')[0]).join(' ') ?? 'unknown';
    fail(`${reason}\nWARNING: Supabase may STILL BE RUNNING (${names}). Stop these containers now.`);
  }
  fail(`${reason}\nSupabase stopped.`);
};

const published = (containers() ?? [])
  .flatMap((line) => line.split('\t')[1].split(', ').filter((port) => port.includes('->')));
// Loopback only: IPv4 127.0.0.1 and IPv6 [::1]. 0.0.0.0 and [::] mean every interface.
const exposed = published.filter((port) => !/^(127\.0\.0\.1|\[::1\]):/.test(port));

if (exposed.length > 0) {
  stopAndFail(`Ports reachable from outside this PC: ${exposed.join(', ')}`);
}
if (start.status !== 0) fail(start.stderr || 'supabase start failed.');
if (published.length === 0) {
  stopAndFail('No published ports found, binding could not be verified.');
}

// The CLI seeds Realtime with public channels enabled and exposes no private-only setting.
const privateRealtime = docker(
  'exec', 'supabase_db_now', 'psql', '-X', '-U', 'supabase_admin', '-d', 'postgres',
  '-v', 'ON_ERROR_STOP=1', '-qAtc',
  "update _realtime.tenants set private_only = true where external_id = 'realtime-dev' returning private_only",
);
if (privateRealtime.status !== 0 || privateRealtime.stdout?.trim() !== 't') {
  stopAndFail('Private-only Realtime could not be configured.');
}

console.log(`Supabase is running, bound to localhost only:\n${published.join('\n')}`);
