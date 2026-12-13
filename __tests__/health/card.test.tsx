import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { Alert } from 'react-native';

import { HealthCard, HealthSettingsSection } from '../../src/features/health/HealthCard';
import * as health from '../../src/features/health/data';
import { wibDays } from '../../src/features/health/provider';

let mockSession = 1;
jest.mock('../../src/features/auth/session', () => ({ ...jest.requireActual('../../src/features/auth/session'), currentSessionVersion: () => mockSession }));
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('../../src/features/health/data', () => ({ useHealth: jest.fn(), connectHealth: jest.fn(), disconnectHealth: jest.fn(), refreshHealth: jest.fn(), syncHealth: jest.fn() }));
const state = (status: ReturnType<typeof health.useHealth>['status']) => jest.mocked(health.useHealth).mockReturnValue({ status, busy: false, rows: [] });
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
const dialog = () => jest.mocked(Alert.alert).mock.calls.at(-1)!;

beforeEach(() => {
  jest.clearAllMocks(); mockSession++;
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.mocked(health.connectHealth).mockResolvedValue(true);
  jest.mocked(health.disconnectHealth).mockResolvedValue(true);
  jest.mocked(health.syncHealth).mockResolvedValue(true);
  state('disconnected');
});
afterEach(() => jest.restoreAllMocks());

it('shows an invitation without numbers and prompts only after explaining consent and explicit confirmation', async () => {
  await render(<HealthCard />);
  expect(health.connectHealth).not.toHaveBeenCalled();
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(screen.queryByText('Langkah 7 hari terakhir')).toBeNull();
  expect(screen.queryByText(/Data contoh/)).toBeNull();
  await press('Hubungkan Health Connect');
  expect(dialog()[1]).toMatch(/langkah, kalori total, dan sesi olahraga/);
  expect(dialog()[1]).toMatch(/privat/);
  expect(health.connectHealth).not.toHaveBeenCalled();
  await act(async () => dialog()[2]!.find(b => b.text === 'Setuju dan lanjut')!.onPress!());
  expect(health.connectHealth).toHaveBeenCalledTimes(1);
});

it('opens the privacy policy from the consent explanation', async () => {
  await render(<HealthCard />);
  await press('Hubungkan Health Connect');
  await act(async () => dialog()[2]!.find(b => b.text === 'Kebijakan privasi')!.onPress!());
  expect(router.push).toHaveBeenCalledWith('/privacy');
  expect(health.connectHealth).not.toHaveBeenCalled();
});

it('discards confirmation callbacks from an earlier auth session', async () => {
  await render(<HealthCard />);
  await press('Hubungkan Health Connect');
  mockSession++;
  await act(async () => {
    dialog()[2]!.find(b => b.text === 'Setuju dan lanjut')!.onPress!();
    dialog()[2]!.find(b => b.text === 'Kebijakan privasi')!.onPress!();
  });
  expect(health.connectHealth).not.toHaveBeenCalled();
  expect(router.push).not.toHaveBeenCalled();
});

it.each([['Simpan ringkasan', false], ['Hapus ringkasan', true]] as const)('offers disconnect choice %s', async (label, erase) => {
  state('connected');
  await render(<HealthSettingsSection />);
  await press('Putuskan sambungan');
  expect(dialog()[1]).toMatch(/Izin sistem dikelola/);
  await act(async () => dialog()[2]!.find(b => b.text === label)!.onPress!());
  expect(health.disconnectHealth).toHaveBeenCalledWith(erase);
});

it('can erase saved summaries after disconnect, with a separate destructive confirmation', async () => {
  await render(<HealthSettingsSection />);
  await press('Hapus ringkasan kesehatan');
  expect(health.disconnectHealth).not.toHaveBeenCalled();
  expect(dialog()[1]).toMatch(/Data Health Connect di perangkat tetap ada|Data Health Connect di perangkat tetap|Data Health Connect di perangkat/);
  await act(async () => dialog()[2]!.find(b => b.text === 'Hapus ringkasan')!.onPress!());
  expect(health.disconnectHealth).toHaveBeenCalledWith(true);
});

it('renders only saved real values with missing days distinct from successful zeroes, and syncs on demand', async () => {
  const days = wibDays(Date.now());
  jest.mocked(health.useHealth).mockReturnValue({ status: 'connected', busy: false, days: days.map(({ day }) => day), rows: [{ day: days[6]!.day, steps: 1234, calories: 50, exercise_minutes: 0, exercise_sessions: 0 }] });
  const change = jest.fn();
  await render(<HealthCard onChange={change} />);
  expect(screen.getByLabelText(/Langkah 1.234, Kalori \(kkal\) 50, Olahraga \(menit\) 0, Sesi olahraga 0/)).toBeTruthy();
  expect(screen.getByLabelText(/belum ada/)).toBeTruthy();
  expect(health.syncHealth).not.toHaveBeenCalled();
  await press('Sinkronkan Health Connect');
  expect(health.syncHealth).toHaveBeenCalledTimes(1);
  expect(change).toHaveBeenCalledTimes(1);
});

it.each(['unsupported', 'unavailable', 'denied', 'pending', 'error'] as const)('does not expose health numbers in %s state', async status => {
  state(status);
  await render(<HealthCard />);
  expect(screen.queryByText('Langkah 7 hari terakhir')).toBeNull();
  expect(health.connectHealth).not.toHaveBeenCalled();
});

it.each(['error', 'unavailable', 'unsupported'] as const)('keeps both disconnect choices available when an active provider becomes %s', async status => {
  jest.mocked(health.useHealth).mockReturnValue({ status, busy: false, rows: [], canDisconnect: true });
  await render(<HealthSettingsSection />);
  await press('Putuskan sambungan');
  expect(dialog()[2]!.map(b => b.text)).toEqual(['Batal', 'Simpan ringkasan', 'Hapus ringkasan']);
});
