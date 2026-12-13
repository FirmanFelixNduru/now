// Local media cleanup via Supabase Storage API. Contract: docs/contracts/F8-1.md, section 3.
// Refuses non-local URLs and never prints keys, tokens, UIDs, or storage paths.
import { spawnSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';

const BATCH_SIZE = 100;
const MAX_BATCHES = 20;
const GRACE_RE = /^\d{1,6} (seconds?|minutes?|hours?|days?)$/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PATH_RE = /^[0-9a-f-]{36}\/[A-Za-z0-9_-]{1,64}\.(jpg|mp4|mov)$/;

try {
  process.loadEnvFile('.env');
} catch {
  // Allow environment variables supplied directly by the caller.
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

function parseArgs(argv) {
  let dryRun = false;
  let storyGrace = '1 hour';
  let orphanGrace = '24 hours';

  for (const arg of argv) {
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg.startsWith('--story-grace=')) {
      const value = arg.slice('--story-grace='.length).trim();
      if (!GRACE_RE.test(value)) fail('Invalid --story-grace interval.');
      storyGrace = value;
    } else if (arg.startsWith('--orphan-grace=')) {
      const value = arg.slice('--orphan-grace='.length).trim();
      if (!GRACE_RE.test(value)) fail('Invalid --orphan-grace interval.');
      orphanGrace = value;
    } else {
      fail('Unknown option.');
    }
  }
  return { dryRun, storyGrace, orphanGrace };
}

function requireLocalUrl() {
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
  if (!url) fail('EXPO_PUBLIC_SUPABASE_URL is required.');
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    fail('Invalid EXPO_PUBLIC_SUPABASE_URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    fail('Invalid protocol in EXPO_PUBLIC_SUPABASE_URL.');
  }
  if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
    fail(`Refusing to clean up a non-local URL (${parsed.hostname}).`);
  }
  return url;
}

function readLocalServiceKey() {
  const direct = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (direct) return direct.trim();

  const res = spawnSync('npx supabase status -o env', {
    shell: true,
    encoding: 'utf8',
    env: { ...process.env, DO_NOT_TRACK: '1' },
  });
  if (res.status !== 0 || !res.stdout) {
    fail('Could not read local Supabase status. Is local Supabase running?');
  }
  let secretKey = '';
  let serviceRoleKey = '';
  for (const line of res.stdout.split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!match) continue;
    const raw = match[2].trim().replace(/^"(.*)"$/, '$1');
    if (match[1] === 'SECRET_KEY' && raw) secretKey = raw;
    if (match[1] === 'SERVICE_ROLE_KEY' && raw) serviceRoleKey = raw;
  }
  const key = secretKey || serviceRoleKey;
  if (!key) fail('Local service key not found in Supabase status.');
  return key;
}

function psqlJson(sql) {
  const res = spawnSync(
    'docker',
    [
      'exec',
      '-i',
      'supabase_db_now',
      'psql',
      '-X',
      '-U',
      'postgres',
      '-d',
      'postgres',
      '-v',
      'ON_ERROR_STOP=1',
      '-qAt',
    ],
    { input: sql, encoding: 'utf8' },
  );
  if (res.status !== 0) {
    fail('Local Postgres query failed.');
  }
  const text = (res.stdout || '').trim();
  if (!text) return [];
  try {
    return JSON.parse(text);
  } catch {
    fail('Unexpected JSON response from local Postgres.');
  }
}

function psqlInt(sql) {
  const res = spawnSync(
    'docker',
    [
      'exec',
      '-i',
      'supabase_db_now',
      'psql',
      '-X',
      '-U',
      'postgres',
      '-d',
      'postgres',
      '-v',
      'ON_ERROR_STOP=1',
      '-qAt',
    ],
    { input: sql, encoding: 'utf8' },
  );
  if (res.status !== 0) {
    fail('Local Postgres update failed.');
  }
  const value = Number.parseInt((res.stdout || '').trim(), 10);
  return Number.isFinite(value) ? value : 0;
}

async function removePaths(admin, bucket, paths) {
  if (paths.length === 0) return { ok: true, count: 0, requested: 0 };
  const valid = paths.filter((p) => typeof p === 'string' && PATH_RE.test(p));
  if (valid.length === 0) return { ok: true, count: 0, requested: 0 };
  const { data, error } = await admin.storage.from(bucket).remove(valid);
  if (error) return { ok: false, count: 0, requested: valid.length };
  const removed = Array.isArray(data) ? data.length : 0;
  return { ok: true, count: removed, requested: valid.length };
}

async function main() {
  const { dryRun, storyGrace, orphanGrace } = parseArgs(process.argv.slice(2));
  const url = requireLocalUrl();
  const serviceKey = dryRun ? null : readLocalServiceKey();
  const admin = serviceKey
    ? createClient(url, serviceKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      })
    : null;

  let queueCount = 0;
  let storyMediaCount = 0;
  let orphanMediaCount = 0;
  let orphanDmCount = 0;
  let failed = 0;

  if (dryRun) {
    const queueRows = psqlJson(
      `select coalesce(json_agg(t), '[]'::json) from private.list_storage_cleanup_queue(500) t;`,
    );
    const storyRows = psqlJson(
      `select coalesce(json_agg(t), '[]'::json) from private.list_expired_story_media(interval '${storyGrace}', 500) t;`,
    );
    const orphanRows = psqlJson(
      `select coalesce(json_agg(t), '[]'::json) from private.list_orphan_storage_objects(interval '${orphanGrace}', 500) t;`,
    );
    queueCount = queueRows.length;
    storyMediaCount = storyRows.length;
    for (const row of orphanRows) {
      if (row.bucket_id === 'media') orphanMediaCount += 1;
      else if (row.bucket_id === 'dm') orphanDmCount += 1;
    }
    console.log(
      `Cleanup done (dry-run=true): queue=${queueCount} story_media=${storyMediaCount} orphan_media=${orphanMediaCount} orphan_dm=${orphanDmCount} failed=${failed}`,
    );
    process.exit(0);
  }

  // Stage 1: private.storage_cleanup_queue (deleted accounts)
  for (let iter = 0; iter < MAX_BATCHES; iter += 1) {
    const rows = psqlJson(
      `select coalesce(json_agg(t), '[]'::json) from private.list_storage_cleanup_queue(${BATCH_SIZE}) t;`,
    );
    if (rows.length === 0) break;

    const byBucket = { media: [], dm: [] };
    const ids = [];
    for (const row of rows) {
      const id = Number(row.id);
      if (!Number.isSafeInteger(id) || id <= 0) continue;
      if (row.bucket_id === 'media' || row.bucket_id === 'dm') {
        if (typeof row.object_path === 'string' && PATH_RE.test(row.object_path)) {
          byBucket[row.bucket_id].push(row.object_path);
          ids.push(id);
        }
      }
    }

    let batchFailed = false;
    for (const bucket of ['media', 'dm']) {
      if (byBucket[bucket].length === 0) continue;
      const res = await removePaths(admin, bucket, byBucket[bucket]);
      if (!res.ok) {
        failed += byBucket[bucket].length;
        batchFailed = true;
      }
    }

    if (ids.length === 0) break;
    const completed = psqlInt(
      `select private.complete_storage_cleanup(array[${ids.join(',')}]::bigint[]);`,
    );
    queueCount += completed;
    if (batchFailed || completed === 0) {
      if (!batchFailed && completed < ids.length) failed += ids.length - completed;
      break;
    }
  }

  // Stage 2: expired story media (rows in public.stories are NEVER deleted)
  for (let iter = 0; iter < MAX_BATCHES; iter += 1) {
    const rows = psqlJson(
      `select coalesce(json_agg(t), '[]'::json) from private.list_expired_story_media(interval '${storyGrace}', ${BATCH_SIZE}) t;`,
    );
    if (rows.length === 0) break;

    const paths = [];
    const storyIds = [];
    for (const row of rows) {
      if (typeof row.story_id === 'string' && UUID_RE.test(row.story_id)) {
        storyIds.push(row.story_id);
      }
      if (typeof row.media_path === 'string' && PATH_RE.test(row.media_path)) {
        paths.push(row.media_path);
      }
      if (typeof row.thumb_path === 'string' && PATH_RE.test(row.thumb_path)) {
        paths.push(row.thumb_path);
      }
    }

    const uniquePaths = Array.from(new Set(paths));
    const removed = await removePaths(admin, 'media', uniquePaths);
    if (!removed.ok) {
      failed += storyIds.length;
      break;
    }

    if (storyIds.length === 0) break;
    const uuidList = storyIds.map((id) => `'${id}'::uuid`).join(',');
    const purged = psqlInt(`select private.mark_story_media_purged(array[${uuidList}]);`);
    storyMediaCount += purged;
    if (purged < storyIds.length) {
      failed += storyIds.length - purged;
      break;
    }
  }

  // Stage 3: orphan files in media & dm buckets
  for (let iter = 0; iter < MAX_BATCHES; iter += 1) {
    const rows = psqlJson(
      `select coalesce(json_agg(t), '[]'::json) from private.list_orphan_storage_objects(interval '${orphanGrace}', ${BATCH_SIZE}) t;`,
    );
    if (rows.length === 0) break;

    const byBucket = { media: [], dm: [] };
    for (const row of rows) {
      if (
        (row.bucket_id === 'media' || row.bucket_id === 'dm') &&
        typeof row.object_path === 'string' &&
        PATH_RE.test(row.object_path)
      ) {
        byBucket[row.bucket_id].push(row.object_path);
      }
    }

    let removedInBatch = 0;
    let batchFailed = false;
    for (const bucket of ['media', 'dm']) {
      const list = Array.from(new Set(byBucket[bucket]));
      if (list.length === 0) continue;
      const res = await removePaths(admin, bucket, list);
      if (!res.ok) {
        failed += list.length;
        batchFailed = true;
      } else {
        removedInBatch += res.count;
        if (bucket === 'media') orphanMediaCount += res.count;
        else orphanDmCount += res.count;
        if (res.count < res.requested) {
          failed += res.requested - res.count;
          batchFailed = true;
        }
      }
    }
    if (batchFailed || removedInBatch === 0) break;
  }

  console.log(
    `Cleanup done (dry-run=false): queue=${queueCount} story_media=${storyMediaCount} orphan_media=${orphanMediaCount} orphan_dm=${orphanDmCount} failed=${failed}`,
  );
  process.exit(failed === 0 ? 0 : 1);
}

main().catch(() => {
  console.error('Cleanup failed unexpectedly.');
  process.exit(1);
});
