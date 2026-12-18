import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoTrip } from '../src/data/demoTrip';
import { computeNextDirtySectionsAfterSync } from '../src/lib/ios';
import { sanitizeTripForSharing } from '../src/lib/sanitizeTrip';
import { mergeTripsSmart } from '../src/lib/tripMerge';
import { classifyTripSyncDirection } from '../src/lib/workspaceSync';
import type { Trip } from '../src/types/trip';

function cloneTrip(base: Trip, patch?: Partial<Trip>): Trip {
  return {
    ...structuredClone(base),
    isDemo: false,
    ...patch,
  };
}

test('classifyTripSyncDirection: partial failure with identical content resolves to noop', () => {
  const base = cloneTrip(createDemoTrip(), { updatedAt: '2026-12-18T10:00:00.000Z' });
  const local = cloneTrip(base, { updatedAt: '2026-12-18T11:00:00.000Z' });
  const remote = cloneTrip(base, { updatedAt: '2026-12-18T11:05:00.000Z' });

  const decisionDirty = classifyTripSyncDirection({
    localTrip: local,
    remoteTrip: remote,
    baseTs: base.updatedAt,
    localDirtySections: ['itinerary'],
  });
  assert.equal(decisionDirty, 'noop');

  const decisionClean = classifyTripSyncDirection({
    localTrip: local,
    remoteTrip: remote,
    baseTs: base.updatedAt,
  });
  assert.equal(decisionClean, 'noop');
});

test('classifyTripSyncDirection: remote SHA change without updatedAt bump triggers pull or conflict', () => {
  const base = cloneTrip(createDemoTrip(), { updatedAt: '2026-12-18T10:00:00.000Z' });
  const local = cloneTrip(base);
  const remoteEdited = cloneTrip(base, { subtitle: 'Remote edit without updatedAt bump' });

  const pullDecision = classifyTripSyncDirection({
    localTrip: local,
    remoteTrip: remoteEdited,
    baseTs: base.updatedAt,
    remoteShaChanged: true,
  });
  assert.equal(pullDecision, 'pull');

  const localEdited = cloneTrip(base, { title: 'Local edit' });
  const conflictDecision = classifyTripSyncDirection({
    localTrip: localEdited,
    remoteTrip: remoteEdited,
    baseTs: base.updatedAt,
    localDirtySections: ['meta'],
    remoteShaChanged: true,
  });
  assert.equal(conflictDecision, 'conflict');
});

test('classifyTripSyncDirection: dirty local edit with skewed clock still pushes when remote unchanged', () => {
  const base = cloneTrip(createDemoTrip(), { updatedAt: '2026-12-18T10:00:00.000Z' });
  const localSkewed = cloneTrip(base, {
    title: 'Offline edit on skewed clock',
    updatedAt: '2026-12-18T09:50:00.000Z',
  });
  const remoteUnchanged = cloneTrip(base);

  const decision = classifyTripSyncDirection({
    localTrip: localSkewed,
    remoteTrip: remoteUnchanged,
    baseTs: base.updatedAt,
    localDirtySections: ['meta'],
    remoteShaChanged: false,
  });
  assert.equal(decision, 'push');
});

test('mergeTripsSmart: merges disjoint itinerary and checklist edits without data loss', () => {
  const base = cloneTrip(createDemoTrip(), { updatedAt: '2026-12-18T10:00:00.000Z' });
  const local = cloneTrip(base, { updatedAt: '2026-12-18T11:00:00.000Z' });
  const remote = cloneTrip(base, { updatedAt: '2026-12-18T11:05:00.000Z' });

  // Local checks off first activity; remote checks off first packing item
  local.days[0].activities[0].completed = true;
  remote.checklists.packing[0].items[0].checked = true;

  const merged = mergeTripsSmart(local, remote, ['itinerary'], base);
  assert.equal(merged.mergedTrip.days[0].activities[0].completed, true);
  assert.equal(merged.mergedTrip.checklists.packing[0].items[0].checked, true);
});

test('computeNextDirtySectionsAfterSync: preserves mid-sync edits while clearing synced sections', () => {
  const next = computeNextDirtySectionsAfterSync({
    latestDirtySections: {
      'trip-a': ['itinerary'],
      'trip-b': ['checklists', 'journal'],
    },
    startDirtySections: {
      'trip-a': ['itinerary'],
      'trip-b': ['checklists'],
    },
    syncedTripIds: new Set(['trip-a', 'trip-b']),
    syncedFinalUpdatedAt: {
      'trip-a': '2026-12-18T11:00:00.000Z',
      'trip-b': '2026-12-18T11:00:00.000Z',
    },
    latestUpdatedAt: {
      'trip-a': '2026-12-18T11:00:00.000Z',
      'trip-b': '2026-12-18T11:01:00.000Z', // edited mid-sync
    },
  });

  assert.equal(next['trip-a'], undefined);
  assert.deepEqual(next['trip-b'], ['checklists', 'journal']);
});

test('sanitizeTripForSharing: strips paidBy and scrubs secrets from phraseCards', () => {
  const trip = cloneTrip(createDemoTrip());
  trip.expenses[0].paidBy = 'Alice Zhang';
  trip.guide.phraseCards[0].context = 'Contact alice@example.com or Alice Zhang';

  const { sanitizedTrip } = sanitizeTripForSharing(trip, {
    stripCodesAndIdentity: true,
    stripFinanceAndJournal: false,
    stripVoucherBlobsAndPolicy: true,
    resetChecks: true,
  });

  assert.equal(sanitizedTrip.expenses[0].paidBy, undefined);
  assert.ok(!sanitizedTrip.guide.phraseCards[0].context?.includes('alice@example.com'));
  assert.ok(!sanitizedTrip.guide.phraseCards[0].context?.includes('Alice Zhang'));
});
