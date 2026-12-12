// Seeds the LOCAL database with a few demo accounts and community content, so the app has
// something to show. Idempotent and additive: it never deletes anything.
// Uses only the local URL and publishable key from .env, plus NOW_SEED_PASSWORD (also only in .env).
import { createClient } from '@supabase/supabase-js';

try {
  process.loadEnvFile('.env');
} catch {
  console.error('Missing .env. Copy .env.example and fill it in first.');
  process.exit(1);
}

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const password = process.env.NOW_SEED_PASSWORD;
if (!url || !key || !password) {
  console.error('Set EXPO_PUBLIC_SUPABASE_URL, EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY and NOW_SEED_PASSWORD in .env.');
  process.exit(1);
}
const host = new URL(url).hostname;
if (host !== '127.0.0.1' && host !== 'localhost') {
  console.error(`Refusing to seed a non-local URL (${host}).`);
  process.exit(1);
}

const USERS = [
  ['raka.run', 'Raka'],
  ['sari.yoga', 'Sari'],
  ['bima.lift', 'Bima'],
  ['maya.swim', 'Maya'],
];
const POSTS = {
  'raka.run': 'Program minggu ini untuk persiapan 10K: 3 kali lari santai, 1 kali interval. Jangan lupa istirahat.',
  'sari.yoga': 'Sesi yoga sore, fokus mobilitas pinggul.',
  'bima.lift': 'Latihan beban hari ini: squat 5x5, pelan tapi bersih.',
  'maya.swim': 'Renang 1 km tanpa putus. Pelan tapi pasti.',
};
const STORIES = {
  'raka.run': 'Latihan interval pagi ini bareng tim. Siap buat race bulan depan.',
  'sari.yoga': 'Pendinginan 10 menit, jangan dilewat.',
  'bima.lift': 'Hari kaki selesai. Besok istirahat.',
};
const REPLIES = [
  ['sari.yoga', 'raka.run', 'Siap, mulai Senin!'],
  ['maya.swim', 'raka.run', 'Interval berapa menit?'],
  ['bima.lift', 'sari.yoga', 'Mantap, pinggulku butuh ini.'],
];
const LIKES = [
  ['sari.yoga', 'raka.run'],
  ['bima.lift', 'raka.run'],
  ['maya.swim', 'raka.run'],
  ['raka.run', 'sari.yoga'],
];
const FOLLOWS = [
  ['sari.yoga', 'raka.run'],
  ['bima.lift', 'raka.run'],
  ['maya.swim', 'sari.yoga'],
];

const options = { auth: { persistSession: false, autoRefreshToken: false } };
const clients = {};
const ids = {};

for (const [username, displayName] of USERS) {
  const client = createClient(url, key, options);
  const email = `${username}@now.test`;
  let result = await client.auth.signInWithPassword({ email, password });
  if (result.error) {
    result = await client.auth.signUp({
      email,
      password,
      options: { data: { username, display_name: displayName } },
    });
  }
  if (result.error || !result.data.user || !result.data.session) {
    console.error(`FAIL account ${username}: ${result.error?.message ?? 'no session'}`);
    process.exit(1);
  }
  clients[username] = client;
  ids[username] = result.data.user.id;
  console.log(`ok   account ${username}`);
}

const check = (label, error) => {
  // 23505 = already there: the seed ran before.
  if (error && error.code !== '23505') {
    console.error(`FAIL ${label}: ${error.message}`);
    process.exit(1);
  }
};

const postIds = {};
for (const [username, text] of Object.entries(POSTS)) {
  const db = clients[username];
  const existing = await db.from('posts').select('id').eq('author_id', ids[username]).limit(1);
  check(`posts ${username}`, existing.error);
  if (existing.data?.length) {
    postIds[username] = existing.data[0].id;
    continue;
  }
  const created = await db.from('posts').insert({ text }).select('id').single();
  check(`posts ${username}`, created.error);
  postIds[username] = created.data.id;
}

for (const [username, text] of Object.entries(STORIES)) {
  const db = clients[username];
  const active = await db
    .from('stories')
    .select('id')
    .eq('author_id', ids[username])
    .gt('expires_at', new Date().toISOString())
    .limit(1);
  check(`stories ${username}`, active.error);
  if (!active.data?.length) check(`stories ${username}`, (await db.from('stories').insert({ text })).error);
}

for (const [from, to, text] of REPLIES) {
  const db = clients[from];
  const mine = await db.from('replies').select('id').eq('post_id', postIds[to]).eq('author_id', ids[from]).limit(1);
  check(`replies ${from}`, mine.error);
  if (!mine.data?.length) check(`replies ${from}`, (await db.from('replies').insert({ post_id: postIds[to], text })).error);
}
for (const [from, to] of LIKES) check(`likes ${from}`, (await clients[from].from('likes').insert({ post_id: postIds[to] })).error);
for (const [from, to] of FOLLOWS) check(`follows ${from}`, (await clients[from].from('follows').insert({ followee_id: ids[to] })).error);

console.log('Seed done.');
