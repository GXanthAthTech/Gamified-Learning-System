import { Response, Router } from 'express';
import { pool } from '../db';
import { authenticate, AuthenticatedRequest } from '../middleware/authenticate';

const router = Router();
router.use(authenticate);

router.get('/daily-friends', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const pointsResult = await pool.query(
      `WITH friend_ids AS (
         SELECT CASE WHEN requester_user_id = $1 THEN addressee_user_id ELSE requester_user_id END AS user_id
         FROM friend_relationships
         WHERE status = 'accepted' AND (requester_user_id = $1 OR addressee_user_id = $1)
         UNION SELECT $1
       ), daily_points AS (
         SELECT la.user_id, SUM(la.score)::int AS points_earned, COUNT(*)::int AS attempts
         FROM lesson_attempts la
         JOIN friend_ids f ON f.user_id = la.user_id
         WHERE la.is_disregarded = FALSE
           AND la.completed_at >= CURRENT_DATE AND la.completed_at < CURRENT_DATE + INTERVAL '1 day'
         GROUP BY la.user_id
       )
       SELECT u.display_name, u.friend_code, u.avatar_key, COALESCE(dp.points_earned, 0)::int AS points_earned,
              COALESCE(dp.attempts, 0)::int AS attempts, (u.id = $1) AS is_current_user
       FROM daily_points dp JOIN users u ON u.id = dp.user_id
       ORDER BY dp.points_earned DESC, dp.attempts ASC, LOWER(u.display_name) ASC
       LIMIT 50`,
      [req.user!.id]
    );

    const timesResult = await pool.query(
      `WITH friend_ids AS (
         SELECT CASE WHEN requester_user_id = $1 THEN addressee_user_id ELSE requester_user_id END AS user_id
         FROM friend_relationships
         WHERE status = 'accepted' AND (requester_user_id = $1 OR addressee_user_id = $1)
         UNION SELECT $1
       ), best_clears AS (
         SELECT DISTINCT ON (la.user_id, la.lesson_id)
                la.user_id, la.lesson_id, la.duration_seconds, la.percentage, la.completed_at
         FROM lesson_attempts la
         JOIN friend_ids f ON f.user_id = la.user_id
         WHERE la.is_disregarded = FALSE
           AND la.completed_at >= CURRENT_DATE AND la.completed_at < CURRENT_DATE + INTERVAL '1 day'
           AND la.percentage >= 40 AND la.duration_seconds IS NOT NULL
         ORDER BY la.user_id, la.lesson_id, la.duration_seconds ASC, la.completed_at ASC
       )
       SELECT u.display_name, u.friend_code, u.avatar_key, l.id AS lesson_id, l.title AS lesson_title,
              bc.duration_seconds, bc.percentage::float, bc.completed_at, (u.id = $1) AS is_current_user
       FROM best_clears bc
       JOIN users u ON u.id = bc.user_id
       JOIN lessons l ON l.id = bc.lesson_id
       ORDER BY bc.duration_seconds ASC, bc.percentage DESC, bc.completed_at ASC
       LIMIT 50`,
      [req.user!.id]
    );

    return res.json({
      date: new Date().toISOString().slice(0, 10),
      points: pointsResult.rows.map((row: any) => ({
        displayName: row.display_name,
        friendCode: String(row.friend_code),
        avatarKey: row.avatar_key,
        pointsEarned: Number(row.points_earned),
        attempts: Number(row.attempts),
        isCurrentUser: Boolean(row.is_current_user)
      })),
      fastestClears: timesResult.rows.map((row: any) => ({
        displayName: row.display_name,
        friendCode: String(row.friend_code),
        avatarKey: row.avatar_key,
        lessonId: Number(row.lesson_id),
        lessonTitle: row.lesson_title,
        durationSeconds: Number(row.duration_seconds),
        percentage: Number(row.percentage),
        completedAt: row.completed_at,
        isCurrentUser: Boolean(row.is_current_user)
      }))
    });
  } catch (error) {
    console.error('Daily friend leaderboard error:', error);
    return res.status(500).json({ message: 'Daily friend leaderboards could not be loaded.' });
  }
});

export default router;
