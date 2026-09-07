import { Response, Router } from 'express';
import { pool } from '../db';
import { authenticate, AuthenticatedRequest } from '../middleware/authenticate';

const router = Router();
const allowedAvatars = new Set(['avatar-1', 'avatar-2', 'avatar-3', 'avatar-4']);

function levelFromExperience(experiencePoints: number): number {
  return Math.floor((Math.sqrt(8 * experiencePoints + 1) - 1) / 2);
}

function borderForLevel(level: number): string {
  if (level >= 10) return 'diamond';
  if (level >= 5) return 'gold';
  if (level >= 3) return 'silver';
  return 'bronze';
}

function mapProfile(row: any) {
  const totalXp = Number(row.experience_points || 0);
  const level = levelFromExperience(totalXp);
  const currentStreak = !row.last_lesson_date || new Date(row.last_lesson_date) < new Date(new Date().setHours(0, 0, 0, 0) - 86400000)
    ? 0
    : Number(row.current_streak || 0);

  return {
    displayName: row.display_name,
    friendCode: String(row.friend_code),
    avatarKey: row.avatar_key,
    accountType: row.account_type,
    level,
    totalXp,
    currentStreak,
    longestStreak: Number(row.longest_streak || 0),
    avatarBorder: borderForLevel(level),
    badges: Array.isArray(row.badges) ? row.badges : []
  };
}

async function loadProfile(userId: number) {
  const result = await pool.query(
    `SELECT u.display_name, u.friend_code, u.avatar_key, u.account_type,
            u.experience_points, u.current_streak, u.longest_streak, u.last_lesson_date,
            COALESCE(
              json_agg(
                json_build_object(
                  'code', a.code,
                  'name', a.name,
                  'description', a.description,
                  'badgeKey', a.badge_key,
                  'awardedAt', ua.awarded_at
                ) ORDER BY ua.awarded_at DESC
              ) FILTER (WHERE a.id IS NOT NULL),
              '[]'::json
            ) AS badges
     FROM users u
     LEFT JOIN user_achievements ua ON ua.user_id = u.id
     LEFT JOIN achievements a ON a.id = ua.achievement_id
     WHERE u.id = $1
     GROUP BY u.id`,
    [userId]
  );

  if (result.rows.length === 0) return null;
  return mapProfile(result.rows[0]);
}

router.use(authenticate);

router.get('/me', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const profile = await loadProfile(req.user!.id);
    if (!profile) return res.status(404).json({ message: 'Profile not found.' });
    return res.json({ profile });
  } catch (error) {
    console.error('Profile load error:', error);
    return res.status(500).json({ message: 'Profile could not be loaded.' });
  }
});

router.patch('/me/avatar', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const avatarKey = String(req.body?.avatarKey || '');
    if (!allowedAvatars.has(avatarKey)) {
      return res.status(400).json({ message: 'Please select a valid avatar.' });
    }

    await pool.query('UPDATE users SET avatar_key = $1 WHERE id = $2', [avatarKey, req.user!.id]);
    const profile = await loadProfile(req.user!.id);
    return res.json({ message: 'Avatar updated.', profile });
  } catch (error) {
    console.error('Avatar update error:', error);
    return res.status(500).json({ message: 'Avatar could not be updated.' });
  }
});

router.get('/:friendCode', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const friendCode = req.params.friendCode.trim();
    if (!/^1\d{7}$/.test(friendCode)) {
      return res.status(400).json({ message: 'Friend codes must contain eight digits and begin with 1.' });
    }

    const userResult = await pool.query('SELECT id FROM users WHERE friend_code = $1', [friendCode]);
    if (userResult.rows.length === 0) return res.status(404).json({ message: 'No user was found with that friend code.' });

    const profile = await loadProfile(userResult.rows[0].id);
    if (!profile) return res.status(404).json({ message: 'Profile not found.' });
    return res.json({ profile });
  } catch (error) {
    console.error('Public profile load error:', error);
    return res.status(500).json({ message: 'Public profile could not be loaded.' });
  }
});

export default router;
