// Runs before every test file (package.json jest.setupFiles): no test talks to a real server.
jest.mock('../../src/lib/supabase', () => require('./fakeSupabase'));
