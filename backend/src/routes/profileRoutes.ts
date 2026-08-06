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

function mapProfile(row: any, achievements: any[]) {
  const experiencePoints = Number(row.experience_points || 0);
  const level = levelFromExperience(experiencePoints);
  const currentStreak = !row.last_lesson_date || new Date(row.last_lesson_date) < new Date(new Date().setHours(0, 0, 0, 0) - 86400000)
    ? 0
    : Number(row.current_streak || 0);

  return {
    displayName: row.display_name,
    friendCode: String(row.friend_code),
    avatarKey: row.avatar_key,
    accountType: row.account_type,
    level,
    experiencePoints,
    totalXp: experiencePoints,
    currentStreak,
    longestStreak: Number(row.longest_streak || 0),
    avatarBorder: borderForLevel(level),
    badges: achievements.map((achievement) => ({
      code: achievement.code,
      name: achievement.name,
      description: achievement.description,
      badgeKey: achievement.badge_key,
      awardedAt: achievement.awarded_at
    }))
  };
}

async function loadProfile(userId: number) {
  const [userResult, achievementResult] = await Promise.all([
    pool.query(
      `SELECT display_name, friend_code, avatar_key, account_type, experience_points,
              current_streak, longest_streak, last_lesson_date
       FROM users
       WHERE id = $1`,
      [userId]
    ),
    pool.query(
      `SELECT a.code, a.name, a.description, a.badge_key, ua.awarded_at
       FROM user_achievements ua
       JOIN achievements a ON a.id = ua.achievement_id
       WHERE ua.user_id = $1
       ORDER BY ua.awarded_at DESC`,
      [userId]
    )
  ]);

  if (userResult.rows.length === 0) return null;
  return mapProfile(userResult.rows[0], achievementResult.rows);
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

    const [profile, viewerResult] = await Promise.all([
      loadProfile(userResult.rows[0].id),
      pool.query('SELECT account_type FROM users WHERE id = $1', [req.user!.id])
    ]);
    return res.json({ profile, viewerAccountType: viewerResult.rows[0]?.account_type || 'student' });
  } catch (error) {
    console.error('Public profile load error:', error);
    return res.status(500).json({ message: 'Public profile could not be loaded.' });
  }
});

export default router;
