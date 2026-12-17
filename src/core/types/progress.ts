export type SessionMode = 'express' | 'standard';

export interface DailyActivity {
  date: string; // YYYY-MM-DD local
  sessionsCompleted: number;
  sprintsCompleted: number;
  activeSeconds: number;
}

export interface UserProgress {
  id: 'singleton';
  sessionCounter: number;
  streakCount: number;
  lastActiveDate?: string; // YYYY-MM-DD local
}
