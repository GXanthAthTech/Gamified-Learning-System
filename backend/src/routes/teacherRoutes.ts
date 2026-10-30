import { Response, Router } from 'express';
import { pool } from '../db';
import { authenticate, AuthenticatedRequest } from '../middleware/authenticate';

const router = Router();
router.use(authenticate);

// Calculate level for teacher-facing statistics
function levelFromExperience(points: number): number {
  return Math.floor((Math.sqrt(8 * points + 1) - 1) / 2);
}

// Reject requests from accounts without teacher permissions
async function requireTeacher(req: AuthenticatedRequest, res: Response): Promise<boolean> {
  const result = await pool.query('SELECT account_type FROM users WHERE id = $1', [req.user!.id]);
  if (result.rows[0]?.account_type !== 'teacher') {
    res.status(403).json({ message: 'Teacher access is required.' });
    return false;
  }
  return true;
}



type AnalyticsRangeKey = 'day' | 'week' | 'month';

type AnalyticsBucket = {
  label: string;
  start: string;
  end: string;
  xpEarned: number;
  level: number;
  quizAttempts: number;
  lessonsCompleted: number;
  lessonsEnrolled: number;
  competitionEntries: number;
  competitionQuizzes: number;
  gamificationQuests: number;
  gamificationPowerups: number;
  gamificationCompetitions: number;
  gamificationAchievements: number;
  gamificationSocial: number;
  gamificationDifficulty: number;
  gamificationStreak: number;
  averageScore: number | null;
  studyMinutes: number;
  _scoreTotal: number;
  _scoreCount: number;
};

// Choose duration and number of chart buckets
function resolveAnalyticsRange(value: unknown): { key: AnalyticsRangeKey; bucketCount: number; durationMs: number } {
  const key = String(value || 'week').toLowerCase() as AnalyticsRangeKey;
  if (key === 'day') return { key, bucketCount: 8, durationMs: 24 * 60 * 60 * 1000 };
  if (key === 'month') return { key, bucketCount: 30, durationMs: 30 * 24 * 60 * 60 * 1000 };
  return { key: 'week', bucketCount: 7, durationMs: 7 * 24 * 60 * 60 * 1000 };
}

// Format chart date label for selected range
function formatBucketLabel(date: Date, range: AnalyticsRangeKey): string {
  if (range === 'day') {
    return date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' });
  }
  return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' });
}

// Initialize empty time buckets for student analytics
function buildAnalyticsBuckets(range: { key: AnalyticsRangeKey; bucketCount: number; durationMs: number }, now: Date): { start: Date; buckets: AnalyticsBucket[] } {
  const start = new Date(now.getTime() - range.durationMs);
  const width = range.durationMs / range.bucketCount;
  const buckets = Array.from({ length: range.bucketCount }, (_, index) => {
    const bucketStart = new Date(start.getTime() + index * width);
    const bucketEnd = new Date(start.getTime() + (index + 1) * width);
    return {
      label: formatBucketLabel(bucketStart, range.key),
      start: bucketStart.toISOString(),
      end: bucketEnd.toISOString(),
      xpEarned: 0,
      level: 0,
      quizAttempts: 0,
      lessonsCompleted: 0,
      lessonsEnrolled: 0,
      competitionEntries: 0,
      competitionQuizzes: 0,
      gamificationQuests: 0,
      gamificationPowerups: 0,
      gamificationCompetitions: 0,
      gamificationAchievements: 0,
      gamificationSocial: 0,
      gamificationDifficulty: 0,
      gamificationStreak: 0,
      averageScore: null,
      studyMinutes: 0,
      _scoreTotal: 0,
      _scoreCount: 0
    } satisfies AnalyticsBucket;
  });
  return { start, buckets };
}

// Match activity timestamp to chart bucket
function bucketForTimestamp(timestamp: unknown, start: Date, range: { bucketCount: number; durationMs: number }): number | null {
  if (!timestamp) return null;
  const value = new Date(timestamp as string).getTime();
  if (!Number.isFinite(value)) return null;
  const offset = value - start.getTime();
  if (offset < 0 || offset > range.durationMs) return null;
  return Math.min(range.bucketCount - 1, Math.floor(offset / (range.durationMs / range.bucketCount)));
}

// Escape values for safe CSV export
function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '""';
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

// Prepare student record for teacher-facing listings
function mapStudent(row: any) {
  const totalXp = Number(row.experience_points || 0);
  const currentStreak = !row.last_lesson_date || new Date(row.last_lesson_date) < new Date(new Date().setHours(0, 0, 0, 0) - 86400000)
    ? 0
    : Number(row.current_streak || 0);
  return {
    id: Number(row.id),
    displayName: row.display_name,
    friendCode: String(row.friend_code),
    avatarKey: row.avatar_key,
    level: levelFromExperience(totalXp),
    totalXp,
    currentStreak,
    longestStreak: Number(row.longest_streak || 0),
    completedLessons: Number(row.completed_lessons || 0)
  };
}

// Search and sort student registry
router.get('/students', async (req: AuthenticatedRequest, res: Response) => {
  if (!(await requireTeacher(req, res))) return;
  try {
    const search = String(req.query.search || '').trim();
    const minLevel = Math.max(0, Number(req.query.minLevel || 0));
    const sort = String(req.query.sort || 'name');
    const direction = String(req.query.direction || 'asc') === 'desc' ? 'DESC' : 'ASC';
    const sortColumns: Record<string, string> = {
      name: 'u.display_name', level: 'level', points: 'u.experience_points', streak: 'current_streak_value', friendCode: 'u.friend_code', completedLessons: 'completed_lessons'
    };
    const sortColumn = sortColumns[sort] || sortColumns.name;
    const result = await pool.query(
      `SELECT u.id, u.display_name, u.friend_code, u.avatar_key, u.experience_points,
              u.current_streak, u.longest_streak, u.last_lesson_date,
              FLOOR((SQRT(8 * u.experience_points + 1) - 1) / 2)::int AS level,
              CASE WHEN u.last_lesson_date IS NULL OR u.last_lesson_date < CURRENT_DATE - 1 THEN 0 ELSE u.current_streak END AS current_streak_value,
              COUNT(DISTINCT la.lesson_id) FILTER (WHERE la.percentage >= 40)::int AS completed_lessons
       FROM users u
       LEFT JOIN lesson_attempts la ON la.user_id = u.id AND la.is_disregarded = FALSE
       WHERE u.account_type = 'student'
         AND ($1 = '' OR u.display_name ILIKE '%' || $1 || '%' OR u.friend_code::text LIKE '%' || $1 || '%')
         AND FLOOR((SQRT(8 * u.experience_points + 1) - 1) / 2) >= $2
       GROUP BY u.id
       ORDER BY ${sortColumn} ${direction}, u.display_name ASC`,
      [search, minLevel]
    );
    return res.json({ students: result.rows.map(mapStudent) });
  } catch (error) {
    console.error('Student registry error:', error);
    return res.status(500).json({ message: 'Students could not be loaded.' });
  }
});

type LeaderboardMetric = 'level' | 'points' | 'streak';
type MappedStudent = ReturnType<typeof mapStudent>;

// Rank students by requested progression metric
async function loadPrivateLeaderboard(metricValue: unknown): Promise<{ students: MappedStudent[]; metric: LeaderboardMetric }> {
  const requestedMetric = String(metricValue);
  const metric: LeaderboardMetric = requestedMetric === 'points' || requestedMetric === 'streak' ? requestedMetric : 'level';
  const order: Record<string, string> = {
    level: 'level DESC, u.experience_points DESC', points: 'u.experience_points DESC', streak: 'current_streak_value DESC, u.longest_streak DESC'
  };
  const result = await pool.query(
    `SELECT u.id, u.display_name, u.friend_code, u.avatar_key, u.experience_points,
            u.current_streak, u.longest_streak, u.last_lesson_date,
            FLOOR((SQRT(8 * u.experience_points + 1) - 1) / 2)::int AS level,
            CASE WHEN u.last_lesson_date IS NULL OR u.last_lesson_date < CURRENT_DATE - 1 THEN 0 ELSE u.current_streak END AS current_streak_value,
            COUNT(DISTINCT la.lesson_id) FILTER (WHERE la.percentage >= 40)::int AS completed_lessons
     FROM users u
     LEFT JOIN lesson_attempts la ON la.user_id = u.id AND la.is_disregarded = FALSE
     WHERE u.account_type = 'student'
     GROUP BY u.id
     ORDER BY ${order[metric]}, u.display_name ASC`,
  );
  return { students: result.rows.map(mapStudent) as MappedStudent[], metric };
}

// Rank students using selected progression metric
router.get('/leaderboard', async (req: AuthenticatedRequest, res: Response) => {
  if (!(await requireTeacher(req, res))) return;
  try {
    return res.json(await loadPrivateLeaderboard(req.query.metric));
  } catch (error) {
    console.error('Leaderboard error:', error);
    return res.status(500).json({ message: 'Leaderboard could not be loaded.' });
  }
});

// Export teacher leaderboard as CSV
router.get('/leaderboard/export.csv', async (req: AuthenticatedRequest, res: Response) => {
  if (!(await requireTeacher(req, res))) return;
  try {
    const data = await loadPrivateLeaderboard(req.query.metric);
    const metricLabel = data.metric === 'points' ? 'XP' : data.metric === 'streak' ? 'Current Streak' : 'Level';
    const metricValue = (student: ReturnType<typeof mapStudent>) => data.metric === 'points'
      ? student.totalXp
      : data.metric === 'streak'
        ? student.currentStreak
        : student.level;

    const rows = [
      ['Rank', 'Display Name', 'Friend Code', 'Level', 'Total XP', 'Current Streak', 'Longest Streak', 'Completed Lessons', 'Selected Metric', 'Metric Value'].map(csvCell).join(','),
      ...data.students.map((student, index) => [
        index + 1,
        student.displayName,
        student.friendCode,
        student.level,
        student.totalXp,
        student.currentStreak,
        student.longestStreak,
        student.completedLessons,
        metricLabel,
        metricValue(student)
      ].map(csvCell).join(','))
    ];

    const csv = '\uFEFF' + rows.join('\r\n') + '\r\n';
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="private-leaderboard-${data.metric}.csv"`);
    return res.send(csv);
  } catch (error) {
    console.error('Leaderboard export error:', error);
    return res.status(500).json({ message: 'Leaderboard export could not be generated.' });
  }
});



// Summarize student assessments and lesson progress
router.get('/students/:friendCode/tracking', async (req: AuthenticatedRequest, res: Response) => {
  if (!(await requireTeacher(req, res))) return;

  try {
    const studentResult = await pool.query(
      `SELECT id, display_name, friend_code, experience_points, current_streak,
              longest_streak, last_lesson_date
       FROM users
       WHERE friend_code = $1 AND account_type = 'student'`,
      [req.params.friendCode]
    );

    if (!studentResult.rows.length) {
      return res.status(404).json({ message: 'Student not found.' });
    }

    const student = studentResult.rows[0];
    const studentId = Number(student.id);

    const summaryResult = await pool.query(
      `WITH assigned AS (
         SELECT DISTINCT lesson_id
         FROM student_lesson_assignments
         WHERE student_user_id = $1
       ), attempts AS (
         SELECT * FROM lesson_attempts WHERE user_id = $1 AND is_disregarded = FALSE
       ), attempted_lessons AS (
         SELECT DISTINCT lesson_id FROM attempts
       ), passed_lessons AS (
         SELECT DISTINCT lesson_id FROM attempts WHERE percentage >= 40
       )
       SELECT
         (SELECT COUNT(*)::int FROM assigned) AS assigned_lessons,
         (SELECT COUNT(*)::int FROM attempted_lessons) AS attempted_lessons,
         (SELECT COUNT(*)::int FROM passed_lessons) AS completed_lessons,
         (SELECT COUNT(*)::int FROM attempts) AS total_attempts,
         COALESCE((SELECT ROUND(AVG(percentage), 1)::float FROM attempts), 0) AS average_score,
         COALESCE((SELECT ROUND(100.0 * COUNT(*) FILTER (WHERE percentage >= 40) / NULLIF(COUNT(*), 0), 1)::float FROM attempts), 0) AS pass_rate,
         (SELECT MAX(completed_at) FROM attempts) AS last_activity`,
      [studentId]
    );

    const lessonsResult = await pool.query(
      `WITH relevant_lessons AS (
         SELECT l.id, l.title, l.max_attempts,
                CASE WHEN sla.student_user_id IS NOT NULL THEN TRUE ELSE FALSE END AS assigned
         FROM lessons l
         LEFT JOIN student_lesson_assignments sla
           ON sla.lesson_id = l.id AND sla.student_user_id = $1
         WHERE sla.student_user_id = $1
            OR EXISTS (SELECT 1 FROM lesson_attempts la WHERE la.lesson_id = l.id AND la.user_id = $1 AND la.is_disregarded = FALSE)
       )
       SELECT rl.id, rl.title, rl.max_attempts, rl.assigned,
              COUNT(la.id)::int AS attempts,
              MAX(la.percentage)::float AS best_percentage,
              ROUND(AVG(la.percentage), 1)::float AS average_percentage,
              MAX(la.score)::int AS best_score,
              MAX(la.total_points)::int AS total_points,
              BOOL_OR(la.percentage >= 40) AS passed,
              MAX(la.completed_at) AS last_attempt_at
       FROM relevant_lessons rl
       LEFT JOIN lesson_attempts la ON la.lesson_id = rl.id AND la.user_id = $1 AND la.is_disregarded = FALSE
       GROUP BY rl.id, rl.title, rl.max_attempts, rl.assigned
       ORDER BY MAX(la.completed_at) DESC NULLS LAST, rl.title ASC`,
      [studentId]
    );

    const attemptsResult = await pool.query(
      `SELECT la.id, la.lesson_id, l.title AS lesson_title, la.attempt_number,
              la.score, la.total_points, la.percentage::float, la.grade,
              la.completed_at
       FROM lesson_attempts la
       JOIN lessons l ON l.id = la.lesson_id
       WHERE la.user_id = $1 AND la.is_disregarded = FALSE
       ORDER BY la.completed_at DESC, la.id DESC`,
      [studentId]
    );

    const summary = summaryResult.rows[0];
    const totalXp = Number(student.experience_points || 0);
    const currentStreak = !student.last_lesson_date || new Date(student.last_lesson_date) < new Date(new Date().setHours(0, 0, 0, 0) - 86400000)
      ? 0
      : Number(student.current_streak || 0);

    return res.json({
      tracking: {
        student: {
          displayName: student.display_name,
          friendCode: String(student.friend_code),
          level: levelFromExperience(totalXp),
          totalXp,
          currentStreak,
          longestStreak: Number(student.longest_streak || 0)
        },
        summary: {
          assignedLessons: Number(summary.assigned_lessons || 0),
          attemptedLessons: Number(summary.attempted_lessons || 0),
          completedLessons: Number(summary.completed_lessons || 0),
          totalAttempts: Number(summary.total_attempts || 0),
          averageScore: Number(summary.average_score || 0),
          passRate: Number(summary.pass_rate || 0),
          lastActivity: summary.last_activity
        },
        lessons: lessonsResult.rows.map((row: any) => ({
          id: Number(row.id),
          title: row.title,
          assigned: Boolean(row.assigned),
          maxAttempts: Number(row.max_attempts),
          attempts: Number(row.attempts || 0),
          bestPercentage: row.best_percentage == null ? null : Number(row.best_percentage),
          averagePercentage: row.average_percentage == null ? null : Number(row.average_percentage),
          bestScore: row.best_score == null ? null : Number(row.best_score),
          totalPoints: row.total_points == null ? null : Number(row.total_points),
          passed: Boolean(row.passed),
          lastAttemptAt: row.last_attempt_at
        })),
        attempts: attemptsResult.rows.map((row: any) => ({
          id: Number(row.id),
          lessonId: Number(row.lesson_id),
          lessonTitle: row.lesson_title,
          attemptNumber: Number(row.attempt_number),
          score: Number(row.score),
          totalPoints: Number(row.total_points),
          percentage: Number(row.percentage),
          grade: row.grade,
          completedAt: row.completed_at
        }))
      }
    });
  } catch (error) {
    console.error('Student tracking error:', error);
    return res.status(500).json({ message: 'Student tracking data could not be loaded.' });
  }
});

// List lessons assigned or available to selected student
router.get('/students/:friendCode/lessons', async (req: AuthenticatedRequest, res: Response) => {
  if (!(await requireTeacher(req, res))) return;
  try {
    const student = await pool.query("SELECT id FROM users WHERE friend_code = $1 AND account_type = 'student'", [req.params.friendCode]);
    if (!student.rows.length) return res.status(404).json({ message: 'Student not found.' });
    const result = await pool.query(
      `SELECT l.id, l.title, l.description, l.estimated_minutes, l.status,
              (sla.student_user_id IS NOT NULL) AS assigned
       FROM lessons l
       LEFT JOIN student_lesson_assignments sla ON sla.lesson_id = l.id AND sla.student_user_id = $2
       WHERE l.owner_user_id = $1 AND l.status = 'active'
       ORDER BY l.title`, [req.user!.id, student.rows[0].id]
    );
    return res.json({ lessons: result.rows.map(r => ({ id: r.id, title: r.title, description: r.description, estimatedMinutes: r.estimated_minutes, assigned: r.assigned })) });
  } catch (error) {
    console.error('Student lesson assignment list error:', error);
    return res.status(500).json({ message: 'Student lessons could not be loaded.' });
  }
});

// Assign selected lesson to student
router.put('/students/:friendCode/lessons/:lessonId', async (req: AuthenticatedRequest, res: Response) => {
  if (!(await requireTeacher(req, res))) return;
  try {
    const student = await pool.query("SELECT id FROM users WHERE friend_code = $1 AND account_type = 'student'", [req.params.friendCode]);
    if (!student.rows.length) return res.status(404).json({ message: 'Student not found.' });
    const lesson = await pool.query("SELECT id FROM lessons WHERE id = $1 AND owner_user_id = $2 AND status = 'active'", [Number(req.params.lessonId), req.user!.id]);
    if (!lesson.rows.length) return res.status(404).json({ message: 'Lesson not found.' });
    await pool.query(
      `INSERT INTO student_lesson_assignments (student_user_id, lesson_id, assigned_by_user_id)
       VALUES ($1, $2, $3) ON CONFLICT (student_user_id, lesson_id) DO NOTHING`,
      [student.rows[0].id, lesson.rows[0].id, req.user!.id]
    );
    return res.json({ message: 'Lesson assigned.' });
  } catch (error) {
    console.error('Assign lesson error:', error);
    return res.status(500).json({ message: 'Lesson could not be assigned.' });
  }
});

// Remove student lesson assignment
router.delete('/students/:friendCode/lessons/:lessonId', async (req: AuthenticatedRequest, res: Response) => {
  if (!(await requireTeacher(req, res))) return;
  try {
    const student = await pool.query("SELECT id FROM users WHERE friend_code = $1 AND account_type = 'student'", [req.params.friendCode]);
    if (!student.rows.length) return res.status(404).json({ message: 'Student not found.' });
    await pool.query(
      `DELETE FROM student_lesson_assignments sla USING lessons l
       WHERE sla.lesson_id = l.id AND sla.student_user_id = $1 AND sla.lesson_id = $2 AND l.owner_user_id = $3`,
      [student.rows[0].id, Number(req.params.lessonId), req.user!.id]
    );
    return res.json({ message: 'Lesson removed.' });
  } catch (error) {
    console.error('Remove lesson error:', error);
    return res.status(500).json({ message: 'Lesson could not be removed.' });
  }
});


// Aggregate student activity into configurable chart ranges
router.get('/students/:friendCode/analytics', async (req: AuthenticatedRequest, res: Response) => {
  if (!(await requireTeacher(req, res))) return;

  try {
    const range = resolveAnalyticsRange(req.query.range);
    const now = new Date();
    const { start, buckets } = buildAnalyticsBuckets(range, now);
    const friendCode = String(req.params.friendCode || '').trim();

    const studentResult = await pool.query(
      `SELECT id, display_name, friend_code, experience_points, current_streak,
              longest_streak, last_lesson_date, created_at
       FROM users
       WHERE friend_code = $1 AND account_type = 'student'`,
      [friendCode]
    );
    if (!studentResult.rows.length) return res.status(404).json({ message: 'Student not found.' });

    const student = studentResult.rows[0];
    const studentId = Number(student.id);

    const [
      attemptsResult,
      firstPassResult,
      xpEventsResult,
      assignmentEventsResult,
      difficultyEventsResult,
      competitionRegistrationsResult,
      competitionAttemptsResult,
      questEngagementResult,
      powerupEngagementResult,
      achievementEngagementResult,
      socialEngagementResult,
      currentEnrollmentResult,
      allTimeResult
    ] = await Promise.all([
      pool.query(
        `SELECT la.id, la.lesson_id, la.attempt_number, la.percentage::float,
                la.duration_seconds, la.completed_at,
                (SELECT MAX(prev.percentage)::float
                   FROM lesson_attempts prev
                  WHERE prev.user_id = la.user_id
                    AND prev.lesson_id = la.lesson_id
                    AND prev.is_disregarded = FALSE
                    AND (prev.completed_at < la.completed_at OR (prev.completed_at = la.completed_at AND prev.id < la.id))) AS previous_best
         FROM lesson_attempts la
         WHERE la.user_id = $1 AND la.is_disregarded = FALSE AND la.completed_at >= $2
         ORDER BY la.completed_at ASC, la.id ASC`,
        [studentId, start]
      ),
      pool.query(
        `SELECT lesson_id, MIN(completed_at) AS completed_at
         FROM lesson_attempts
         WHERE user_id = $1 AND is_disregarded = FALSE AND percentage >= 40
         GROUP BY lesson_id
         HAVING MIN(completed_at) >= $2`,
        [studentId, start]
      ),
      pool.query(
        `SELECT event_at, xp FROM (
           SELECT completed_at AS event_at, experience_awarded::float AS xp
           FROM lesson_attempts
           WHERE user_id = $1 AND is_disregarded = FALSE AND experience_awarded > 0 AND completed_at >= $2
           UNION ALL
           SELECT claimed_at AS event_at, xp_awarded::float AS xp
           FROM user_quest_claims
           WHERE user_id = $1 AND claimed_at >= $2
         ) events
         ORDER BY event_at`,
        [studentId, start]
      ),
      pool.query(
        `SELECT assigned_at AS event_at, 1::int AS lesson_count
         FROM student_lesson_assignments
         WHERE student_user_id = $1 AND assigned_at >= $2
         ORDER BY assigned_at`,
        [studentId, start]
      ),
      pool.query(
        `SELECT ude.enrolled_at AS event_at, ude.track_code, dt.name,
                COUNT(dlt.id)::int AS lesson_count
         FROM user_difficulty_enrollments ude
         JOIN difficulty_tracks dt ON dt.code = ude.track_code
         LEFT JOIN difficulty_lesson_templates dlt ON dlt.track_code = ude.track_code AND dlt.active = TRUE
         WHERE ude.user_id = $1 AND ude.enrolled_at >= $2
         GROUP BY ude.enrolled_at, ude.track_code, dt.name
         ORDER BY ude.enrolled_at`,
        [studentId, start]
      ),
      pool.query(
        `SELECT cr.competition_id, cr.joined_at, cr.started_at, cr.completed_at, c.title
         FROM competition_registrations cr
         JOIN competitions c ON c.id = cr.competition_id
         WHERE cr.user_id = $1 AND cr.joined_at >= $2
         ORDER BY cr.joined_at`,
        [studentId, start]
      ),
      pool.query(
        `SELECT ca.id, ca.completed_at, ca.percentage::float, ca.duration_seconds,
                c.id AS competition_id, c.title AS competition_title, cq.title AS quiz_title
         FROM competition_attempts ca
         JOIN competition_quizzes cq ON cq.id = ca.competition_quiz_id
         JOIN competitions c ON c.id = cq.competition_id
         WHERE ca.user_id = $1 AND ca.completed_at >= $2
         ORDER BY ca.completed_at`,
        [studentId, start]
      ),
      pool.query(
        `SELECT claimed_at AS event_at
         FROM user_quest_claims
         WHERE user_id = $1 AND claimed_at >= $2
         ORDER BY claimed_at`,
        [studentId, start]
      ),
      pool.query(
        `SELECT COALESCE(disregarded_at, completed_at) AS event_at,
                ((CASE WHEN disregarded_reason IN ('shield', 'retry') THEN 1 ELSE 0 END) +
                 (CASE WHEN xp_multiplier > 1 THEN 1 ELSE 0 END))::int AS engagement_count
         FROM lesson_attempts
         WHERE user_id = $1
           AND COALESCE(disregarded_at, completed_at) >= $2
           AND (disregarded_reason IN ('shield', 'retry') OR xp_multiplier > 1)
         ORDER BY COALESCE(disregarded_at, completed_at)`,
        [studentId, start]
      ),
      pool.query(
        `SELECT awarded_at AS event_at
         FROM user_achievements
         WHERE user_id = $1 AND awarded_at >= $2
         ORDER BY awarded_at`,
        [studentId, start]
      ),
      pool.query(
        `SELECT updated_at AS event_at
         FROM friend_relationships
         WHERE status = 'accepted'
           AND (requester_user_id = $1 OR addressee_user_id = $1)
           AND updated_at >= $2
         ORDER BY updated_at`,
        [studentId, start]
      ),
      pool.query(
        `SELECT COUNT(DISTINCT lesson_id)::int AS enrolled_lessons
         FROM (
           SELECT sla.lesson_id
           FROM student_lesson_assignments sla
           JOIN lessons l ON l.id = sla.lesson_id
           WHERE sla.student_user_id = $1 AND l.status = 'active'
           UNION
           SELECT l.id AS lesson_id
           FROM lessons l
           WHERE l.owner_user_id = $1 AND l.status = 'active' AND l.difficulty_track_code IS NOT NULL
         ) enrolled`,
        [studentId]
      ),
      pool.query(
        `SELECT
           COUNT(*) FILTER (WHERE la.is_disregarded = FALSE)::int AS total_attempts,
           COUNT(DISTINCT la.lesson_id) FILTER (WHERE la.is_disregarded = FALSE)::int AS lessons_attempted,
           COUNT(DISTINCT la.lesson_id) FILTER (WHERE la.is_disregarded = FALSE AND la.percentage >= 40)::int AS lessons_completed,
           (SELECT COUNT(*)::int FROM competition_registrations cr WHERE cr.user_id = $1) AS competitions_participated,
           (SELECT COUNT(*)::int FROM competition_registrations cr WHERE cr.user_id = $1 AND cr.completed_at IS NOT NULL) AS competitions_completed
         FROM lesson_attempts la
         WHERE la.user_id = $1`,
        [studentId]
      )
    ]);

    const attempts = attemptsResult.rows;
    const competitionAttempts = competitionAttemptsResult.rows;
    const activeDays = new Set<string>();
    let scoreTotal = 0;
    let scoreCount = 0;
    let passes = 0;
    let firstAttempts = 0;
    let firstAttemptPasses = 0;
    let perfectScores = 0;
    let improvements = 0;
    let recordedSeconds = 0;

    for (const attempt of attempts) {
      const percentage = Number(attempt.percentage || 0);
      scoreTotal += percentage;
      scoreCount += 1;
      if (percentage >= 40) passes += 1;
      if (Number(attempt.attempt_number) === 1) {
        firstAttempts += 1;
        if (percentage >= 40) firstAttemptPasses += 1;
      }
      if (percentage >= 100) perfectScores += 1;
      if (attempt.previous_best !== null && percentage > Number(attempt.previous_best)) improvements += 1;
      recordedSeconds += Number(attempt.duration_seconds || 0);
      if (attempt.completed_at) activeDays.add(new Date(attempt.completed_at).toISOString().slice(0, 10));

      const index = bucketForTimestamp(attempt.completed_at, start, range);
      if (index !== null) {
        buckets[index].quizAttempts += 1;
        buckets[index]._scoreTotal += percentage;
        buckets[index]._scoreCount += 1;
        buckets[index].studyMinutes += Number(attempt.duration_seconds || 0) / 60;
        buckets[index].gamificationStreak = 1;
      }
    }

    for (const event of firstPassResult.rows) {
      const index = bucketForTimestamp(event.completed_at, start, range);
      if (index !== null) buckets[index].lessonsCompleted += 1;
    }

    for (const event of assignmentEventsResult.rows) {
      const index = bucketForTimestamp(event.event_at, start, range);
      if (index !== null) buckets[index].lessonsEnrolled += Number(event.lesson_count || 1);
    }
    for (const event of difficultyEventsResult.rows) {
      const index = bucketForTimestamp(event.event_at, start, range);
      if (index !== null) {
        buckets[index].lessonsEnrolled += Number(event.lesson_count || 0);
        buckets[index].gamificationDifficulty += 1;
      }
    }
    for (const event of competitionRegistrationsResult.rows) {
      const index = bucketForTimestamp(event.joined_at, start, range);
      if (index !== null) {
        buckets[index].competitionEntries += 1;
        buckets[index].gamificationCompetitions += 1;
      }
    }
    for (const event of competitionAttempts) {
      recordedSeconds += Number(event.duration_seconds || 0);
      if (event.completed_at) activeDays.add(new Date(event.completed_at).toISOString().slice(0, 10));
      const index = bucketForTimestamp(event.completed_at, start, range);
      if (index !== null) {
        buckets[index].competitionQuizzes += 1;
        buckets[index].gamificationCompetitions += 1;
        buckets[index].studyMinutes += Number(event.duration_seconds || 0) / 60;
      }
    }
    for (const event of questEngagementResult.rows) {
      const index = bucketForTimestamp(event.event_at, start, range);
      if (index !== null) buckets[index].gamificationQuests += 1;
    }
    for (const event of powerupEngagementResult.rows) {
      const index = bucketForTimestamp(event.event_at, start, range);
      if (index !== null) buckets[index].gamificationPowerups += Math.max(1, Number(event.engagement_count || 1));
    }
    for (const event of achievementEngagementResult.rows) {
      const index = bucketForTimestamp(event.event_at, start, range);
      if (index !== null) buckets[index].gamificationAchievements += 1;
    }
    for (const event of socialEngagementResult.rows) {
      const index = bucketForTimestamp(event.event_at, start, range);
      if (index !== null) buckets[index].gamificationSocial += 1;
    }
    for (const event of xpEventsResult.rows) {
      const index = bucketForTimestamp(event.event_at, start, range);
      if (index !== null) buckets[index].xpEarned += Number(event.xp || 0);
    }

    const totalXp = Number(student.experience_points || 0);
    const periodXp = buckets.reduce((sum, bucket) => sum + bucket.xpEarned, 0);
    let runningXp = Math.max(0, totalXp - periodXp);
    for (const bucket of buckets) {
      runningXp += bucket.xpEarned;
      bucket.level = levelFromExperience(runningXp);
      bucket.averageScore = bucket._scoreCount ? Math.round((bucket._scoreTotal / bucket._scoreCount) * 10) / 10 : null;
      bucket.studyMinutes = Math.round(bucket.studyMinutes * 10) / 10;
      bucket.xpEarned = Math.round(bucket.xpEarned * 100) / 100;
    }

    const currentStreak = !student.last_lesson_date || new Date(student.last_lesson_date) < new Date(new Date().setHours(0, 0, 0, 0) - 86400000)
      ? 0
      : Number(student.current_streak || 0);
    const allTime = allTimeResult.rows[0] || {};
    const gamificationKeys = [
      'gamificationQuests',
      'gamificationPowerups',
      'gamificationCompetitions',
      'gamificationAchievements',
      'gamificationSocial',
      'gamificationDifficulty',
      'gamificationStreak'
    ] as const;
    const gamificationEngagements = buckets.reduce(
      (total, bucket) => total + gamificationKeys.reduce((bucketTotal, key) => bucketTotal + Number(bucket[key] || 0), 0),
      0
    );
    const gamificationElementsUsed = gamificationKeys.filter((key) => buckets.some((bucket) => Number(bucket[key] || 0) > 0)).length;

    return res.json({
      analytics: {
        range: range.key,
        rangeStart: start.toISOString(),
        rangeEnd: now.toISOString(),
        student: {
          displayName: student.display_name,
          friendCode: String(student.friend_code),
          level: levelFromExperience(totalXp),
          totalXp,
          currentStreak,
          longestStreak: Number(student.longest_streak || 0)
        },
        summary: {
          xpEarned: Math.round(periodXp * 100) / 100,
          quizAttempts: attempts.length,
          averageScore: scoreCount ? Math.round((scoreTotal / scoreCount) * 10) / 10 : 0,
          passRate: scoreCount ? Math.round((passes / scoreCount) * 1000) / 10 : 0,
          firstAttemptPassRate: firstAttempts ? Math.round((firstAttemptPasses / firstAttempts) * 1000) / 10 : 0,
          perfectScores,
          improvements,
          activeDays: activeDays.size,
          studyMinutes: Math.round((recordedSeconds / 60) * 10) / 10,
          lessonsEnrolled: Number(currentEnrollmentResult.rows[0]?.enrolled_lessons || 0),
          lessonsCompleted: Number(allTime.lessons_completed || 0),
          lessonsCompletedInRange: firstPassResult.rows.length,
          lessonsAttempted: Number(allTime.lessons_attempted || 0),
          totalAttempts: Number(allTime.total_attempts || 0),
          competitionsParticipated: Number(allTime.competitions_participated || 0),
          competitionsCompleted: Number(allTime.competitions_completed || 0),
          competitionsJoinedInRange: competitionRegistrationsResult.rows.length,
          competitionQuizzesInRange: competitionAttempts.length,
          gamificationEngagements,
          gamificationElementsUsed
        },
        buckets: buckets.map(({ _scoreTotal, _scoreCount, ...bucket }) => bucket)
      }
    });
  } catch (error) {
    console.error('Student analytics error:', error);
    return res.status(500).json({ message: 'Student analytics could not be loaded.' });
  }
});

// Export student analytics and activity data as CSV
router.get('/students/:friendCode/export.csv', async (req: AuthenticatedRequest, res: Response) => {
  if (!(await requireTeacher(req, res))) return;

  try {
    const friendCode = String(req.params.friendCode || '').trim();
    const studentResult = await pool.query(
      `SELECT id, display_name, friend_code, account_type, experience_points,
              current_streak, longest_streak, last_lesson_date, created_at
       FROM users
       WHERE friend_code = $1 AND account_type = 'student'`,
      [friendCode]
    );
    if (!studentResult.rows.length) return res.status(404).json({ message: 'Student not found.' });

    const student = studentResult.rows[0];
    const studentId = Number(student.id);
    const [attempts, assignments, difficulty, registrations, competitionAttempts, questClaims, achievements, powerups] = await Promise.all([
      pool.query(
        `SELECT la.*, l.title AS lesson_title
         FROM lesson_attempts la
         JOIN lessons l ON l.id = la.lesson_id
         WHERE la.user_id = $1
         ORDER BY la.completed_at, la.id`,
        [studentId]
      ),
      pool.query(
        `SELECT sla.lesson_id, sla.assigned_at, l.title, u.display_name AS assigned_by
         FROM student_lesson_assignments sla
         JOIN lessons l ON l.id = sla.lesson_id
         LEFT JOIN users u ON u.id = sla.assigned_by_user_id
         WHERE sla.student_user_id = $1
         ORDER BY sla.assigned_at`,
        [studentId]
      ),
      pool.query(
        `SELECT ude.track_code, dt.name, ude.enrolled_at,
                COUNT(dlt.id)::int AS lesson_count
         FROM user_difficulty_enrollments ude
         JOIN difficulty_tracks dt ON dt.code = ude.track_code
         LEFT JOIN difficulty_lesson_templates dlt ON dlt.track_code = ude.track_code AND dlt.active = TRUE
         WHERE ude.user_id = $1
         GROUP BY ude.track_code, dt.name, ude.enrolled_at
         ORDER BY ude.enrolled_at`,
        [studentId]
      ),
      pool.query(
        `SELECT cr.*, c.title
         FROM competition_registrations cr
         JOIN competitions c ON c.id = cr.competition_id
         WHERE cr.user_id = $1
         ORDER BY cr.joined_at`,
        [studentId]
      ),
      pool.query(
        `SELECT ca.*, c.title AS competition_title, cq.title AS quiz_title
         FROM competition_attempts ca
         JOIN competition_quizzes cq ON cq.id = ca.competition_quiz_id
         JOIN competitions c ON c.id = cq.competition_id
         WHERE ca.user_id = $1
         ORDER BY ca.completed_at`,
        [studentId]
      ),
      pool.query(
        `SELECT uqc.*, qt.title, qt.cadence, qt.code
         FROM user_quest_claims uqc
         JOIN quest_templates qt ON qt.id = uqc.quest_template_id
         WHERE uqc.user_id = $1
         ORDER BY uqc.claimed_at`,
        [studentId]
      ),
      pool.query(
        `SELECT a.code, a.name, a.description, ua.awarded_at
         FROM user_achievements ua
         JOIN achievements a ON a.id = ua.achievement_id
         WHERE ua.user_id = $1
         ORDER BY ua.awarded_at`,
        [studentId]
      ),
      pool.query(
        `SELECT i.retry_count, i.shield_count, i.xp_125_count, i.xp_150_count, i.xp_200_count,
                s.shield_active, s.active_multiplier, s.multiplier_lessons_remaining, i.updated_at
         FROM user_powerup_inventory i
         JOIN user_powerup_state s ON s.user_id = i.user_id
         WHERE i.user_id = $1`,
        [studentId]
      )
    ]);

    const rows: unknown[][] = [];
    const totalXp = Number(student.experience_points || 0);
    rows.push([
      'profile', student.id, student.created_at, student.display_name, 'student', '', '', '', '', '', '', '',
      levelFromExperience(totalXp), totalXp, student.current_streak, student.longest_streak,
      { friendCode: String(student.friend_code), lastLessonDate: student.last_lesson_date }
    ]);

    for (const row of assignments.rows) rows.push(['lesson_assignment', row.lesson_id, row.assigned_at, row.title, 'assigned', '', '', '', '', '', '', '', '', '', '', '', { assignedBy: row.assigned_by }]);
    for (const row of difficulty.rows) rows.push(['difficulty_enrollment', row.track_code, row.enrolled_at, row.name, 'enrolled', '', '', '', '', '', '', '', '', '', '', '', { lessonCount: Number(row.lesson_count || 0) }]);
    for (const row of attempts.rows) {
      rows.push([
        'lesson_attempt', row.id, row.completed_at, row.lesson_title, row.is_disregarded ? 'disregarded' : 'counted',
        row.score, row.total_points, row.percentage, row.grade, row.duration_seconds, row.experience_awarded,
        row.attempt_number, '', '', '', '',
        { lessonId: row.lesson_id, disregardedReason: row.disregarded_reason, xpMultiplier: row.xp_multiplier, answers: row.answers }
      ]);
    }
    for (const row of registrations.rows) {
      rows.push(['competition_registration', row.competition_id, row.joined_at, row.title, row.completed_at ? 'completed' : row.started_at ? 'started' : 'registered', '', '', '', '', '', '', '', '', '', '', '', { startedAt: row.started_at, completedAt: row.completed_at }]);
    }
    for (const row of competitionAttempts.rows) {
      rows.push(['competition_attempt', row.id, row.completed_at, `${row.competition_title} — ${row.quiz_title}`, 'counted', row.score, row.total_points, row.percentage, row.grade, row.duration_seconds, 0, 1, '', '', '', '', { competitionQuizId: row.competition_quiz_id, answers: row.answers }]);
    }
    for (const row of questClaims.rows) rows.push(['quest_claim', row.id, row.claimed_at, row.title, row.cadence, '', '', '', '', '', row.xp_awarded, '', '', '', '', '', { code: row.code, periodKey: row.period_key }]);
    for (const row of achievements.rows) rows.push(['achievement', row.code, row.awarded_at, row.name, 'awarded', '', '', '', '', '', '', '', '', '', '', '', { description: row.description }]);
    if (powerups.rows[0]) {
      const row = powerups.rows[0];
      rows.push(['powerup_inventory', student.id, row.updated_at, 'Current power-up inventory', 'snapshot', '', '', '', '', '', '', '', '', '', '', '', {
        retries: row.retry_count, shields: row.shield_count, xp125: row.xp_125_count, xp150: row.xp_150_count, xp200: row.xp_200_count,
        shieldActive: row.shield_active, activeMultiplier: row.active_multiplier, multiplierLessonsRemaining: row.multiplier_lessons_remaining
      }]);
    }

    const header = [
      'record_type', 'record_id', 'timestamp', 'title', 'status', 'score', 'total_points', 'percentage', 'grade',
      'duration_seconds', 'xp_awarded', 'attempt_number', 'level', 'total_xp', 'current_streak', 'longest_streak', 'details'
    ];
    const csv = [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="student-${friendCode}-learning-data.csv"`);
    return res.send(`\uFEFF${csv}`);
  } catch (error) {
    console.error('Student CSV export error:', error);
    return res.status(500).json({ message: 'Student data could not be exported.' });
  }
});

export default router;
