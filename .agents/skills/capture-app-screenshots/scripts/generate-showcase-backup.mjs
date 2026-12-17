// Generates a compact FullBackupPayload JSON aligned to the current local date
// for seeding SSB Studio via Vault -> Import / Export -> Bulk Import JSON.

const bossFight = process.argv.includes('--boss-fight');

const fmt = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const now = new Date();
const today = fmt(now);
const dailyActivity = [];

for (let i = 111; i >= 0; i--) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
  const key = fmt(d);
  if (i === 0) {
    dailyActivity.push({ date: key, activeSeconds: 900, guidedSessions: 0, focusedSessions: 1 });
  } else if (i < 12) {
    const target = i % 3 !== 0;
    dailyActivity.push({
      date: key,
      activeSeconds: target ? 1380 + ((i * 40) % 420) : 480 + ((i * 30) % 240),
      guidedSessions: target ? 1 : 0,
      focusedSessions: target ? 0 : 1,
    });
  } else if (i === 18 || i === 45) {
    dailyActivity.push({
      date: key,
      activeSeconds: 0,
      guidedSessions: 0,
      focusedSessions: 0,
      freezeApplied: true,
    });
  } else if ((i * 7 + 3) % 10 < 7) {
    const target = (i + 1) % 3 !== 0;
    dailyActivity.push({
      date: key,
      activeSeconds: target ? 1260 + ((i * 53) % 600) : 360 + ((i * 41) % 360),
      guidedSessions: target ? 1 : 0,
      focusedSessions: target ? 0 : 1,
    });
  }
}

const ratingEvents = [];
let tsOffset = 0;
const add = (feature, load, rating, daysAgo) => {
  tsOffset += 1;
  ratingEvents.push({
    feature,
    load,
    rating,
    source: 'drill',
    createdAt: Date.now() - daysAgo * 86400000 + tsOffset,
  });
};

// Phase 1: all green except one amber/red live cluster spot
['dark-l', 'aspiration', 'clusters', 'clipping'].forEach((f, fi) => {
  ['1-mech', '2-read', '3-recall', '4-live'].forEach((l, li) => {
    add(f, l, 'clean', 10 - li);
    add(f, l, fi === 2 && li === 3 ? 'shaky' : 'clean', 3 - (li % 2));
  });
});

// Phase 2: 50% phase readiness (trap-a & thought-cure pass; goose-front & schwa in progress)
['trap-a', 'goose-front', 'thought-cure', 'schwa'].forEach((f, fi) => {
  add(f, '1-mech', 'clean', 8);
  add(f, '2-read', 'clean', 7);
  add(f, '2-read', 'clean', 6);
  add(f, '3-recall', fi % 2 === 0 ? 'clean' : 'shaky', 5);
  add(f, '3-recall', 'clean', 2);
});

// Phase 2 4-live calibration
for (let i = 0; i < 4; i++) add('trap-a', '4-live', 'clean', 1);
add('trap-a', '4-live', 'shaky', 4);
add('trap-a', '4-live', 'shaky', 3);

add('thought-cure', '4-live', 'shaky', 4);
add('thought-cure', '4-live', 'clean', 2);
add('thought-cure', '4-live', 'clean', 1);
add('thought-cure', '4-live', 'clean', 1);

add('goose-front', '4-live', 'slipped', 4);
add('goose-front', '4-live', 'shaky', 1);
add('schwa', '4-live', 'shaky', 4);
add('schwa', '4-live', 'shaky', 1);

// Phase 3: early preview
add('weak-forms', '1-mech', 'shaky', 3);
add('weak-forms', '2-read', 'slipped', 2);
add('glottal-t', '1-mech', 'clean', 3);
add('glottal-t', '2-read', 'shaky', 1);

const payload = {
  version: 1,
  exportedAt: now.toISOString(),
  practiceItems: [],
  videoClips: [],
  loggedSlips: [],
  dailyActivity,
  ratingEvents,
  userProgress: {
    id: 'singleton',
    sessionCounter: bossFight ? 14 : 13,
    activePhase: 2,
    unlockedPhases: [1, 2],
    manualPhaseOverrides: [],
    streakCount: 12,
    streakFreezes: 2,
    lastActiveDate: today,
    lastFreezeCheckDate: today,
    dailyTargetMinutes: 20,
  },
};

console.log(JSON.stringify(payload));
