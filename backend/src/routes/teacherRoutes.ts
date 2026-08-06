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
       LEFT JOIN lesson_attempts la ON la.user_id = u.id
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
       LEFT JOIN lesson_attempts la ON la.user_id = u.id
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
