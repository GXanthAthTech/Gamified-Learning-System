import { Response, Router } from 'express';
import { pool } from '../db';
import { authenticate, AuthenticatedRequest } from '../middleware/authenticate';

const router = Router();
router.use(authenticate);

function levelFromExperience(points: number): number {
  return Math.floor((Math.sqrt(8 * points + 1) - 1) / 2);
}

async function requireTeacher(req: AuthenticatedRequest, res: Response): Promise<boolean> {
  const result = await pool.query('SELECT account_type FROM users WHERE id = $1', [req.user!.id]);
  if (result.rows[0]?.account_type !== 'teacher') {
    res.status(403).json({ message: 'Teacher access is required.' });
    return false;
  }
  return true;
}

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

router.get('/leaderboard', async (req: AuthenticatedRequest, res: Response) => {
  if (!(await requireTeacher(req, res))) return;
  try {
    const metric = String(req.query.metric || 'level');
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
       ORDER BY ${order[metric] || order.level}, u.display_name ASC`,
    );
    return res.json({ students: result.rows.map(mapStudent), metric });
  } catch (error) {
    console.error('Leaderboard error:', error);
    return res.status(500).json({ message: 'Leaderboard could not be loaded.' });
  }
});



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

export default router;
