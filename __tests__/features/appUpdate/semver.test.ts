import {
  compareSemVer,
  isNewerReleaseTag,
  parseReleaseTag,
  parseSemVer,
} from '../../../src/features/appUpdate/semver';

describe('appUpdate semver', () => {
  it('parses valid SemVer strings and v-prefixed release tags', () => {
    expect(parseSemVer('1.0.0')).toEqual({
      major: '1',
      minor: '0',
      patch: '0',
      preRelease: [],
    });
    expect(parseReleaseTag('v2.10.3-beta.1')).toEqual({
      major: '2',
      minor: '10',
      patch: '3',
      preRelease: ['beta', '1'],
    });
    expect(parseReleaseTag('1.0.0')).toBeNull();
    expect(parseSemVer('01.0.0')).toBeNull();
    expect(parseSemVer('1.0')).toBeNull();
    expect(parseSemVer('1.0.0-01')).toBeNull();
  });

  it('compares arbitrarily large version numbers without integer overflow', () => {
    const a = parseSemVer('99999999999999999999.0.0');
    const b = parseSemVer('100000000000000000000.0.0');
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(compareSemVer(a!, b!)).toBe(-1);
    expect(compareSemVer(b!, a!)).toBe(1);
    expect(compareSemVer(a!, a!)).toBe(0);
  });

  it('handles pre-release precedence per SemVer 2.0.0', () => {
    const alpha = parseSemVer('1.0.1-alpha.1')!;
    const alphaBeta = parseSemVer('1.0.1-alpha.beta')!;
    const beta = parseSemVer('1.0.1-beta.2')!;
    const stable = parseSemVer('1.0.1')!;

    expect(compareSemVer(alpha, alphaBeta)).toBe(-1);
    expect(compareSemVer(alphaBeta, beta)).toBe(-1);
    expect(compareSemVer(beta, stable)).toBe(-1);
  });

  it('rejects equal versions, downgrades, and invalid tags', () => {
    expect(isNewerReleaseTag('1.0.0', 'v1.0.1')).toBe(true);
    expect(isNewerReleaseTag('1.0.0', 'v1.0.0')).toBe(false);
    expect(isNewerReleaseTag('1.2.0', 'v1.1.9')).toBe(false);
    expect(isNewerReleaseTag('1.0.0', '1.0.1')).toBe(false);
    expect(isNewerReleaseTag('1.0.0', 'v1.0.x')).toBe(false);
  });
});
