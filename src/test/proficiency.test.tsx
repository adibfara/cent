import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { db } from '../core/db/database';
import { computeProficiencyAnalytics } from '../core/curriculum/proficiencyAnalytics';
import { addDaysToKey, toLocalDateKey } from '../core/streak/streakEngine';
import type { ClipAnalysisRecord } from '../core/types/entities';
import { HomeScreen } from '../features/home/HomeScreen';

function makeAnalysis(
  id: string,
  clipId: string,
  overallScore: number,
  createdAt: number,
): ClipAnalysisRecord {
  return {
    id,
    clipId,
    transcript: 'test transcript',
    modelId: 'test-model',
    overallScore,
    rubric: {
      vowels: 16,
      consonantsAndNonRhoticity: 16,
      stressAndWeakForms: 16,
      linkingAndRhythm: 16,
      intonation: 16,
    } as unknown as ClipAnalysisRecord['rubric'],
    verdict: 'ok',
    tips: [],
    createdAt,
  };
}

function localTimestamp(dateKey: string): number {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0).getTime();
}

beforeEach(async () => {
  cleanup();
  window.localStorage.clear();
  await db.delete();
  await db.open();
});

afterEach(() => {
  cleanup();
});

describe('British Proficiency analytics', () => {
  it('averages per-card scores then averages cards for each day across the last 30 days', () => {
    const today = toLocalDateKey();
    const yesterday = addDaysToKey(today, -1);
    const oldDay = addDaysToKey(today, -29);
    const tooOld = addDaysToKey(today, -30);

    const analyses: ClipAnalysisRecord[] = [
      // Today: card A attempts 80/100 -> avg 90; card B 60 -> day avg 75.
      makeAnalysis('a1', 'card-a', 80, localTimestamp(today)),
      makeAnalysis('a2', 'card-a', 100, localTimestamp(today) + 1000),
      makeAnalysis('b1', 'card-b', 60, localTimestamp(today) + 2000),
      // Yesterday: single card 50.
      makeAnalysis('c1', 'card-c', 50, localTimestamp(yesterday)),
      // Oldest day in window: 70.
      makeAnalysis('d1', 'card-d', 70, localTimestamp(oldDay)),
      // Outside window.
      makeAnalysis('e1', 'card-e', 10, localTimestamp(tooOld)),
    ];

    const result = computeProficiencyAnalytics(analyses, today);

    expect(result.series).toHaveLength(30);
    expect(result.series[0].dateKey).toBe(oldDay);
    expect(result.series[29].dateKey).toBe(today);

    const todayPoint = result.series[29];
    expect(todayPoint.score).toBe(75);
    expect(todayPoint.cardCount).toBe(2);
    expect(todayPoint.analysisCount).toBe(3);

    const yesterdayPoint = result.series[28];
    expect(yesterdayPoint.score).toBe(50);

    // No scored days are null (not zero).
    expect(result.series[1].score).toBeNull();

    // 30d avg = average of scored daily averages: (70 + 50 + 75) / 3 = 65.
    expect(result.monthAvgScore).toBe(65);
    expect(result.todayScore).toBe(75);
    expect(result.yesterdayScore).toBe(50);
  });

  it('renders British Proficiency above Practice Duration on Home', async () => {
    const today = toLocalDateKey();
    const score = 84;
    const analysis = makeAnalysis('ui-1', 'card-ui', score, localTimestamp(today));
    await db.clipAnalyses.put(analysis);

    render(
      <MemoryRouter>
        <HomeScreen />
      </MemoryRouter>,
    );

    const proficiency = await screen.findByText('British Proficiency');
    const duration = await screen.findByText('Practice Duration');

    expect(
      proficiency.compareDocumentPosition(duration) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.getByRole('img', {
        name: /Daily British Proficiency average score bar chart/i,
      }),
    ).toBeInTheDocument();
  });
});
