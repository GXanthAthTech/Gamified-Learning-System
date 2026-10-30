export type Queryable = {
  query: (text: string, params?: any[]) => Promise<any>;
};

// Calculate level from total experience using progression curve
function levelFromExperience(experiencePoints: number): number {
  return Math.floor((Math.sqrt(8 * experiencePoints + 1) - 1) / 2);
}

const LEVEL_MILESTONES: Array<[number, string]> = [
  [2, 'LEVEL_2'],
  [5, 'LEVEL_5'],
  [10, 'LEVEL_10'],
  [20, 'LEVEL_20'],
  [30, 'LEVEL_30']
];

const ACTIVE_DAY_MILESTONES: Array<[number, string]> = [
  [1, 'ACTIVE_1'],
  [5, 'ACTIVE_5'],
  [10, 'ACTIVE_10'],
  [30, 'ACTIVE_30'],
  [100, 'ACTIVE_100']
];

const STREAK_MILESTONES: Array<[number, string]> = [
  [3, 'STREAK_3'],
  [7, 'STREAK_7'],
  [14, 'STREAK_14'],
  [30, 'STREAK_30'],
  [100, 'STREAK_100']
];

const FRIEND_MILESTONES: Array<[number, string]> = [
  [1, 'FRIENDS_1'],
  [3, 'FRIENDS_3'],
  [5, 'FRIENDS_5'],
  [10, 'FRIENDS_10'],
  [25, 'FRIENDS_25']
];

const COMPETITION_WIN_MILESTONES: Array<[number, string]> = [
  [1, 'COMP_WIN_1'],
  [3, 'COMP_WIN_3'],
  [5, 'COMP_WIN_5'],
  [10, 'COMP_WIN_10'],
  [25, 'COMP_WIN_25']
];

// Find achievement milestones reached by current value
function codesReached(value: number, milestones: Array<[number, string]>): string[] {
  return milestones.filter(([threshold]) => value >= threshold).map(([, code]) => code);
}

// Count completed competitions where student placed first
async function countCompetitionWins(db: Queryable, userId: number): Promise<number> {
  const result = await db.query(
    `WITH totals AS (
       SELECT c.id AS competition_id,
              COUNT(cq.id)::int AS total_quizzes
       FROM competitions c
       LEFT JOIN competition_quizzes cq ON cq.competition_id = c.id
       WHERE c.available_until < CURRENT_TIMESTAMP
       GROUP BY c.id
     ), scores AS (
       SELECT cr.competition_id,
              cr.user_id,
              u.display_name,
              cr.completed_at,
              COUNT(ca.id)::int AS quizzes_completed,
              COALESCE(SUM(ca.score), 0)::int AS score,
              COALESCE(SUM(ca.duration_seconds), 0)::int AS total_duration_seconds
       FROM competition_registrations cr
       JOIN users u ON u.id = cr.user_id
       LEFT JOIN competition_quizzes cq ON cq.competition_id = cr.competition_id
       LEFT JOIN competition_attempts ca ON ca.competition_quiz_id = cq.id AND ca.user_id = cr.user_id
       JOIN competitions c ON c.id = cr.competition_id AND c.available_until < CURRENT_TIMESTAMP
       GROUP BY cr.competition_id, cr.user_id, u.display_name, cr.completed_at
     ), ranked AS (
       SELECT s.competition_id,
              s.user_id,
              (s.quizzes_completed = t.total_quizzes) AS complete,
              ROW_NUMBER() OVER (
                PARTITION BY s.competition_id
                ORDER BY s.score DESC,
                         (s.quizzes_completed = t.total_quizzes) DESC,
                         CASE WHEN s.quizzes_completed = t.total_quizzes THEN s.total_duration_seconds ELSE 2147483647 END ASC,
                         s.completed_at ASC NULLS LAST,
                         s.display_name ASC,
                         s.user_id ASC
              ) AS place
       FROM scores s
       JOIN totals t ON t.competition_id = s.competition_id
     )
     SELECT COUNT(*)::int AS wins
     FROM ranked
     WHERE user_id = $1 AND place = 1 AND complete = TRUE`,
    [userId]
  );
  return Number(result.rows[0]?.wins || 0);
}

// Award newly earned milestones without duplicating existing badges
export async function syncAutomaticAchievements(db: Queryable, userId: number): Promise<number> {
  const [userResult, activeDaysResult, friendsResult] = await Promise.all([
    db.query(
      `SELECT experience_points::float, longest_streak
       FROM users
       WHERE id = $1`,
      [userId]
    ),
    db.query(
      `SELECT COUNT(DISTINCT activity_date)::int AS active_days
       FROM (
         SELECT completed_at::date AS activity_date
         FROM lesson_attempts
         WHERE user_id = $1 AND is_disregarded = FALSE
         UNION
         SELECT completed_at::date AS activity_date
         FROM competition_attempts
         WHERE user_id = $1
       ) activity`,
      [userId]
    ),
    db.query(
      `SELECT COUNT(*)::int AS friend_count
       FROM friend_relationships
       WHERE status = 'accepted'
         AND (requester_user_id = $1 OR addressee_user_id = $1)`,
      [userId]
    )
  ]);

  if (!userResult.rows.length) return 0;

  const experiencePoints = Number(userResult.rows[0].experience_points || 0);
  const level = levelFromExperience(experiencePoints);
  const longestStreak = Number(userResult.rows[0].longest_streak || 0);
  const activeDays = Number(activeDaysResult.rows[0]?.active_days || 0);
  const friendCount = Number(friendsResult.rows[0]?.friend_count || 0);
  const competitionWins = await countCompetitionWins(db, userId);

  const codes = [
    ...codesReached(level, LEVEL_MILESTONES),
    ...codesReached(activeDays, ACTIVE_DAY_MILESTONES),
    ...codesReached(longestStreak, STREAK_MILESTONES),
    ...codesReached(friendCount, FRIEND_MILESTONES),
    ...codesReached(competitionWins, COMPETITION_WIN_MILESTONES)
  ];

  if (!codes.length) return 0;

  const inserted = await db.query(
    `INSERT INTO user_achievements (user_id, achievement_id)
     SELECT $1, id
     FROM achievements
     WHERE code = ANY($2::text[])
     ON CONFLICT (user_id, achievement_id) DO NOTHING
     RETURNING achievement_id`,
    [userId, codes]
  );

  return inserted.rowCount || 0;
}
