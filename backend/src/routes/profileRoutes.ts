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
    totalXp: experiencePoints,
    experiencePoints,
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

function mapFriend(row: any) {
  const experiencePoints = Number(row.experience_points || 0);
  return {
    displayName: row.display_name,
    friendCode: String(row.friend_code),
    avatarKey: row.avatar_key,
    avatarBorder: borderForLevel(levelFromExperience(experiencePoints)),
    level: levelFromExperience(experiencePoints),
    currentStreak: Number(row.current_streak_value || 0)
  };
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

router.get('/me/friends', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const result = await pool.query(
      `SELECT u.display_name, u.friend_code, u.avatar_key, u.experience_points,
              CASE WHEN u.last_lesson_date IS NULL OR u.last_lesson_date < CURRENT_DATE - 1 THEN 0 ELSE u.current_streak END AS current_streak_value
       FROM friendships f
       JOIN users u ON u.id = CASE WHEN f.requester_user_id = $1 THEN f.addressee_user_id ELSE f.requester_user_id END
       WHERE (f.requester_user_id = $1 OR f.addressee_user_id = $1) AND f.status = 'accepted'
       ORDER BY LOWER(u.display_name), u.friend_code`,
      [req.user!.id]
    );
    return res.json({ friends: result.rows.map(mapFriend) });
  } catch (error) {
    console.error('Friend list error:', error);
    return res.status(500).json({ message: 'Friends could not be loaded.' });
  }
});

router.get('/me/friend-requests', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const [incoming, outgoing] = await Promise.all([
      pool.query(
        `SELECT f.id, f.created_at, u.display_name, u.friend_code, u.avatar_key, u.experience_points,
                CASE WHEN u.last_lesson_date IS NULL OR u.last_lesson_date < CURRENT_DATE - 1 THEN 0 ELSE u.current_streak END AS current_streak_value
         FROM friendships f JOIN users u ON u.id = f.requester_user_id
         WHERE f.addressee_user_id = $1 AND f.status = 'pending'
         ORDER BY f.created_at DESC`, [req.user!.id]),
      pool.query(
        `SELECT f.id, f.created_at, u.display_name, u.friend_code, u.avatar_key, u.experience_points,
                CASE WHEN u.last_lesson_date IS NULL OR u.last_lesson_date < CURRENT_DATE - 1 THEN 0 ELSE u.current_streak END AS current_streak_value
         FROM friendships f JOIN users u ON u.id = f.addressee_user_id
         WHERE f.requester_user_id = $1 AND f.status = 'pending'
         ORDER BY f.created_at DESC`, [req.user!.id])
    ]);
    const withRequest = (row: any) => ({ ...mapFriend(row), requestId: Number(row.id), createdAt: row.created_at });
    return res.json({ incoming: incoming.rows.map(withRequest), outgoing: outgoing.rows.map(withRequest) });
  } catch (error) {
    console.error('Friend request list error:', error);
    return res.status(500).json({ message: 'Friend requests could not be loaded.' });
  }
});

router.post('/me/friend-requests', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const friendCode = String(req.body?.friendCode || '').trim();
    if (!/^1\d{7}$/.test(friendCode)) return res.status(400).json({ message: 'Friend codes must contain eight digits and begin with 1.' });
    const target = await pool.query('SELECT id, display_name FROM users WHERE friend_code = $1', [friendCode]);
    if (!target.rows.length) return res.status(404).json({ message: 'No user was found with that friend code.' });
    const targetId = Number(target.rows[0].id);
    if (targetId === req.user!.id) return res.status(400).json({ message: 'You cannot add yourself as a friend.' });

    const existing = await pool.query(
      `SELECT id, requester_user_id, addressee_user_id, status FROM friendships
       WHERE LEAST(requester_user_id, addressee_user_id) = LEAST($1, $2)
         AND GREATEST(requester_user_id, addressee_user_id) = GREATEST($1, $2)`,
      [req.user!.id, targetId]
    );
    if (existing.rows.length) {
      const friendship = existing.rows[0];
      if (friendship.status === 'accepted') return res.status(409).json({ message: 'You are already friends.' });
      if (Number(friendship.requester_user_id) === req.user!.id) return res.status(409).json({ message: 'A friend request has already been sent.' });
      await pool.query(`UPDATE friendships SET status = 'accepted', updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [friendship.id]);
      return res.json({ message: `You and ${target.rows[0].display_name} are now friends.` });
    }

    await pool.query(
      `INSERT INTO friendships (requester_user_id, addressee_user_id) VALUES ($1, $2)`,
      [req.user!.id, targetId]
    );
    return res.status(201).json({ message: `Friend request sent to ${target.rows[0].display_name}.` });
  } catch (error) {
    console.error('Send friend request error:', error);
    return res.status(500).json({ message: 'Friend request could not be sent.' });
  }
});

router.post('/me/friend-requests/:requestId/accept', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const result = await pool.query(
      `UPDATE friendships SET status = 'accepted', updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND addressee_user_id = $2 AND status = 'pending' RETURNING id`,
      [Number(req.params.requestId), req.user!.id]
    );
    if (!result.rows.length) return res.status(404).json({ message: 'Friend request not found.' });
    return res.json({ message: 'Friend request accepted.' });
  } catch (error) {
    console.error('Accept friend request error:', error);
    return res.status(500).json({ message: 'Friend request could not be accepted.' });
  }
});

router.delete('/me/friend-requests/:requestId', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const result = await pool.query(
      `DELETE FROM friendships WHERE id = $1 AND status = 'pending'
       AND (requester_user_id = $2 OR addressee_user_id = $2) RETURNING id`,
      [Number(req.params.requestId), req.user!.id]
    );
    if (!result.rows.length) return res.status(404).json({ message: 'Friend request not found.' });
    return res.json({ message: 'Friend request removed.' });
  } catch (error) {
    console.error('Remove friend request error:', error);
    return res.status(500).json({ message: 'Friend request could not be removed.' });
  }
});

router.delete('/me/friends/:friendCode', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const target = await pool.query('SELECT id FROM users WHERE friend_code = $1', [req.params.friendCode]);
    if (!target.rows.length) return res.status(404).json({ message: 'Friend not found.' });
    const result = await pool.query(
      `DELETE FROM friendships WHERE status = 'accepted'
       AND ((requester_user_id = $1 AND addressee_user_id = $2) OR (requester_user_id = $2 AND addressee_user_id = $1)) RETURNING id`,
      [req.user!.id, target.rows[0].id]
    );
    if (!result.rows.length) return res.status(404).json({ message: 'Friend not found.' });
    return res.json({ message: 'Friend removed.' });
  } catch (error) {
    console.error('Remove friend error:', error);
    return res.status(500).json({ message: 'Friend could not be removed.' });
  }
});

router.get('/:friendCode', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const friendCode = req.params.friendCode.trim();
    if (!/^1\d{7}$/.test(friendCode)) return res.status(400).json({ message: 'Friend codes must contain eight digits and begin with 1.' });

    const userResult = await pool.query('SELECT id FROM users WHERE friend_code = $1', [friendCode]);
    if (userResult.rows.length === 0) return res.status(404).json({ message: 'No user was found with that friend code.' });
    const targetId = Number(userResult.rows[0].id);
    const profile = await loadProfile(targetId);
    if (!profile) return res.status(404).json({ message: 'Profile not found.' });

    let friendshipStatus: 'self' | 'none' | 'outgoing' | 'incoming' | 'friends' = targetId === req.user!.id ? 'self' : 'none';
    if (targetId !== req.user!.id) {
      try {
        const friendshipQuery = pool.query(
          `SELECT requester_user_id, status FROM friendships
           WHERE LEAST(requester_user_id, addressee_user_id) = LEAST($1, $2)
             AND GREATEST(requester_user_id, addressee_user_id) = GREATEST($1, $2)
           LIMIT 1`,
          [req.user!.id, targetId]
        );
        const friendship = await Promise.race([
          friendshipQuery,
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Friendship lookup timed out')), 3000))
        ]);
        if (friendship.rows.length) {
          friendshipStatus = friendship.rows[0].status === 'accepted'
            ? 'friends'
            : Number(friendship.rows[0].requester_user_id) === req.user!.id ? 'outgoing' : 'incoming';
        }
      } catch (friendshipError) {
        // Friendship metadata must never prevent a public profile from loading.
        console.error('Friendship status lookup error:', friendshipError);
      }
    }
    return res.json({ profile, friendshipStatus });
  } catch (error) {
    console.error('Public profile load error:', error);
    return res.status(500).json({ message: 'Public profile could not be loaded.' });
  }
});

export default router;
