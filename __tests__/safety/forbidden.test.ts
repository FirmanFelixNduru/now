// F3-4 criterion 19: client code does not log, use a server key, hardcode a colour or write labels.
// The project has no Node type definitions, so declare only what the scan needs.
declare const __dirname: string;
const fs = jest.requireActual<{
  readdirSync: (path: string) => string[];
  statSync: (path: string) => { isDirectory: () => boolean };
  readFileSync: (path: string, encoding: 'utf8') => string;
}>('fs');

const root = `${__dirname}/../..`;
const files = (dir: string): string[] =>
  fs.readdirSync(`${root}/${dir}`).flatMap((name) => {
    const path = `${dir}/${name}`;
    if (fs.statSync(`${root}/${path}`).isDirectory()) return files(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
const sources = [...files('app'), ...files('src')];
// src/theme is where the colours are defined.
const outsideTheme = sources.filter((file) => !file.startsWith('src/theme/'));
const matching = (list: string[], pattern: RegExp) =>
  list.filter((file) => pattern.test(fs.readFileSync(`${root}/${file}`, 'utf8')));

it('scans the client code', () => {
  expect(sources.length).toBeGreaterThan(20);
});

it.each([
  ['console.', sources, /console\./],
  ['service_role', sources, /service_role/],
  ['sb_secret', sources, /sb_secret/],
  ['a hex colour outside src/theme', outsideTheme, /['"`]#[0-9a-f]{3,8}['"`]/i],
  [
    'a write to account_labels',
    sources,
    /from\(\s*['"`]account_labels['"`]\s*\)\s*\.\s*(insert|update|delete|upsert)/,
  ],
])('has no %s', (_name, list, pattern) => {
  expect(matching(list, pattern)).toEqual([]);
});
