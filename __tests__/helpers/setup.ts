// Runs before every test file (package.json jest.setupFiles): no test talks to a real server.
import { AppState } from 'react-native';

// Expo's automatic mock makes currentState a function; screens need the native string state.
Object.defineProperty(AppState, 'currentState', { configurable: true, writable: true, value: 'active' });

jest.mock('../../src/lib/supabase', () => require('./fakeSupabase'));
// The first render in a file loads every screen module; with a cold Jest cache that passes the 5 s default.
jest.setTimeout(30_000);
