// Design tokens. Values are defined in docs/contracts/F0-2.md, section 2,
// changed by docs/contracts/F2-1.md section 2 and docs/contracts/F2-2.md section 5.
import type { TextStyle } from 'react-native';

// A future dark theme only needs a `dark` object with the same keys.
const light = {
  background: '#FFFFFF',
  surface: '#F5F5F5',
  border: '#E5E5E5',
  // Input edges need at least 3:1 against their surroundings (WCAG 1.4.11).
  borderStrong: '#8A8A8A',
  text: '#0A0A0A',
  textMuted: '#666666',
  primary: '#0A0A0A',
  onPrimary: '#FFFFFF',
};

export const colors = light;

type CardGradient = {
  angle: number;
  from: string;
  to: string;
  text: string;
  textMuted: string;
};

// Only for instructor cards (Beranda) and profile cards (Search).
export const cardGradients = {
  instructorFeatured: { angle: 149, from: '#FDBA74', to: '#F97316', text: '#0A0A0A', textMuted: '#1F1F1F' },
  instructor: { angle: 153, from: '#FDBA74', to: '#F97316', text: '#0A0A0A', textMuted: '#1F1F1F' },
  terracotta: { angle: 150, from: '#A06844', to: '#85512F', text: '#FFFFFF', textMuted: '#FFFFFF' },
  mauve: { angle: 150, from: '#A65D7C', to: '#8A4663', text: '#FFFFFF', textMuted: '#FFFFFF' },
  teal: { angle: 150, from: '#47806F', to: '#33665A', text: '#FFFFFF', textMuted: '#FFFFFF' },
  mustard: { angle: 150, from: '#8C6D1F', to: '#715614', text: '#FFFFFF', textMuted: '#FFFFFF' },
  brick: { angle: 150, from: '#A8503F', to: '#8A3D30', text: '#FFFFFF', textMuted: '#FFFFFF' },
} satisfies Record<string, CardGradient>;

export const space = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20, // horizontal screen padding
  xxl: 24,
  xxxl: 32,
  huge: 48,
};

export const radius = {
  sm: 12, // inputs, buttons
  md: 16, // cards
  lg: 24, // big instructor card on Beranda
  full: 999, // chips, pills, avatars
};

// System font. Colour is not part of a text style; take it from `colors`.
export const typography = {
  wordmark: { fontSize: 64, lineHeight: 64, fontWeight: '800', letterSpacing: -2.5 },
  greeting: { fontSize: 44, lineHeight: 46, fontWeight: '800', letterSpacing: -1.5 },
  featuredName: { fontSize: 52, lineHeight: 52, fontWeight: '800', letterSpacing: -2 },
  display: { fontSize: 28, lineHeight: 34, fontWeight: '800', letterSpacing: -0.5 },
  title: { fontSize: 22, lineHeight: 28, fontWeight: '700' },
  heading: { fontSize: 18, lineHeight: 24, fontWeight: '700' },
  sectionTitle: { fontSize: 15, lineHeight: 20, fontWeight: '700' },
  body: { fontSize: 16, lineHeight: 22, fontWeight: '400' },
  label: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
  caption: { fontSize: 13, lineHeight: 18, fontWeight: '400' },
  small: { fontSize: 12, lineHeight: 16, fontWeight: '600' },
} satisfies Record<string, TextStyle>;

export const pressedOpacity = 0.7;
