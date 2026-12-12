// F4-1 criterion 14: profile search goes through RPC parameters, never a PostgREST filter string.
// console., service_role, sb_secret and hex colours are scanned over all of app/ and src/ by
// __tests__/safety/forbidden.test.ts.
declare const __dirname: string;
const { readFileSync, readdirSync } = jest.requireActual<{
  readFileSync: (path: string, encoding: 'utf8') => string;
  readdirSync: (path: string) => string[];
}>('fs');

const root = `${__dirname}/../..`;
const files = [
  ...readdirSync(`${root}/src/features/search`).map((name) => `src/features/search/${name}`),
  'app/(app)/(tabs)/search.tsx',
  'app/(app)/user/[username].tsx',
];

it.each(['.or(', '.ilike(', '.like('])('search code never calls %s', (call) => {
  expect(files.length).toBeGreaterThanOrEqual(7);
  expect(files.filter((file) => readFileSync(`${root}/${file}`, 'utf8').includes(call))).toEqual([]);
});
