// Home data layer. Contract: docs/contracts/F2-1.md, section 4.1.
// Never log: the name is personal data.
import type { AccountLabelKind } from '../../components/ui/AccountLabels';
import { supabase } from '../../lib/supabase';
import { currentUserId } from '../auth/session';

export type Instructor = {
  id: string;
  name: string; // display name
  sport: string; // ready-to-show Indonesian label, e.g. 'Lari'
  certification: string;
  labels: AccountLabelKind[];
};
export type HomeError = 'network';

// Display order. The first entry is the big card.
const DUMMY_INSTRUCTORS: Instructor[] = [
  {
    id: 'dummy-1',
    name: 'Nizar Monza',
    sport: 'Lari',
    certification: 'Pelatih Lari Level 1',
    labels: ['coach'],
  },
  {
    id: 'dummy-2',
    name: 'Sari',
    sport: 'Yoga',
    certification: 'Instruktur Yoga 200 Jam',
    labels: ['coach'],
  },
  {
    id: 'dummy-3',
    name: 'Bima',
    sport: 'Gym',
    certification: 'Personal Trainer Level 2',
    labels: ['coach'],
  },
  {
    id: 'dummy-4',
    name: 'Maya',
    sport: 'Renang',
    certification: 'Pelatih Renang Level 1',
    labels: ['coach'],
  },
];

// The greeting uses the first word of the display name (owner decision).
export async function fetchMyFirstName(): Promise<{
  firstName: string | null;
  error: HomeError | null;
}> {
  const id = currentUserId();
  if (id === null) return { firstName: null, error: 'network' };

  const { data, error } = await supabase
    .from('profiles')
    .select('display_name')
    .eq('id', id)
    .single();
  // The client has no generated types, so the shape is checked here.
  const name: unknown = data?.display_name;
  const firstName = typeof name === 'string' ? name.trim().split(/\s+/)[0] : '';
  if (error || !firstName) return { firstName: null, error: 'network' };
  return { firstName, error: null };
}

// shortcut: dummy instructors, replace with a query on coach-labelled profiles in F3-4.
export function fetchInstructors(): Promise<{
  instructors: Instructor[];
  error: HomeError | null;
}> {
  return Promise.resolve({ instructors: DUMMY_INSTRUCTORS, error: null });
}

// shortcut: dummy count from FINAL 1; F2-2 replaces it with the notification data layer.
export function unreadNotificationCount(): number {
  return 3;
}
