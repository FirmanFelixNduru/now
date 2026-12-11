import { cardGradients, colors, pressedOpacity, radius, space, typography } from '../src/theme';

// WCAG 2.x relative luminance and contrast ratio.
function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string) {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

it('computes known contrast ratios', () => {
  expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
  expect(contrast('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 5);
  // The rejected mockup value must fail, so the check below is meaningful.
  expect(contrast('#FFFFFF', '#A56C48')).toBeLessThan(4.5);
});

describe.each(Object.entries(cardGradients))('card gradient %s', (_name, g) => {
  it.each([
    ['text', 'from'],
    ['text', 'to'],
    ['textMuted', 'from'],
    ['textMuted', 'to'],
  ] as const)('%s on %s is at least 4.5:1', (fg, bg) => {
    expect(contrast(g[fg], g[bg])).toBeGreaterThanOrEqual(4.5);
  });
});

describe('base colour contrast', () => {
  it.each([
    ['text', 'background', 4.5],
    ['text', 'surface', 4.5],
    ['textMuted', 'background', 4.5],
    ['textMuted', 'surface', 4.5],
    ['onPrimary', 'primary', 4.5],
    ['borderStrong', 'background', 3],
    ['borderStrong', 'surface', 3],
  ] as const)('%s on %s is at least %s:1', (fg, bg, min) => {
    expect(contrast(colors[fg], colors[bg])).toBeGreaterThanOrEqual(min);
  });
});

describe('token values', () => {
  it('has exactly the seven card gradients from the contract', () => {
    const dark = { text: '#0A0A0A', textMuted: '#1F1F1F' };
    const light = { text: '#FFFFFF', textMuted: '#FFFFFF' };
    expect(cardGradients).toStrictEqual({
      instructorFeatured: { angle: 149, from: '#FDBA74', to: '#F97316', ...dark },
      instructor: { angle: 153, from: '#FDBA74', to: '#F97316', ...dark },
      terracotta: { angle: 150, from: '#A06844', to: '#85512F', ...light },
      mauve: { angle: 150, from: '#A65D7C', to: '#8A4663', ...light },
      teal: { angle: 150, from: '#47806F', to: '#33665A', ...light },
      mustard: { angle: 150, from: '#8C6D1F', to: '#715614', ...light },
      brick: { angle: 150, from: '#A8503F', to: '#8A3D30', ...light },
    });
  });

  it('has the base colours from the contract', () => {
    expect(colors).toStrictEqual({
      background: '#FFFFFF',
      surface: '#F5F5F5',
      border: '#E5E5E5',
      borderStrong: '#8A8A8A',
      text: '#0A0A0A',
      textMuted: '#666666',
      primary: '#0A0A0A',
      onPrimary: '#FFFFFF',
    });
  });

  it('keeps every space value a multiple of 4', () => {
    expect(space).toStrictEqual({ xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, xxxl: 32, huge: 48 });
    Object.values(space).forEach((value) => expect(value % 4).toBe(0));
  });

  it('has the radius, typography and pressed opacity from the contract', () => {
    expect(radius).toStrictEqual({ sm: 12, md: 16, lg: 24, full: 999 });
    expect(pressedOpacity).toBe(0.7);
    const entry = (fontSize: number, lineHeight: number, fontWeight: string) => ({
      fontSize,
      lineHeight,
      fontWeight,
    });
    expect(typography).toStrictEqual({
      wordmark: { ...entry(64, 64, '800'), letterSpacing: -2.5 },
      greeting: { ...entry(44, 46, '800'), letterSpacing: -1.5 },
      featuredName: { ...entry(52, 52, '800'), letterSpacing: -2 },
      display: { ...entry(28, 34, '800'), letterSpacing: -0.5 },
      title: entry(22, 28, '700'),
      heading: entry(18, 24, '700'),
      sectionTitle: entry(15, 20, '700'),
      body: entry(16, 22, '400'),
      label: entry(14, 20, '600'),
      caption: entry(13, 18, '400'),
      small: entry(12, 16, '600'),
    });
  });
});
