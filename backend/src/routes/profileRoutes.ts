import { Response, Router } from 'express';
import { pool } from '../db';
import { authenticate, AuthenticatedRequest } from '../middleware/authenticate';
import { syncAutomaticAchievements } from '../achievementUtils';

const router = Router();
const allowedAvatars = new Set(['avatar-1', 'avatar-2', 'avatar-3', 'avatar-4']);

// Calculate displayed user level
function levelFromExperience(experiencePoints: number): number {
  return Math.floor((Math.sqrt(8 * experiencePoints + 1) - 1) / 2);
}

// Choose profile border corresponding to user level
function borderForLevel(level: number): string {
  if (level >= 10) return 'diamond';
  if (level >= 5) return 'gold';
  if (level >= 3) return 'silver';
  return 'bronze';
}

// Prepare public-facing profile information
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

// Load stored profile and progression information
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



// Prepare friend entry for frontend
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

type FriendRequestMode = 'ask' | 'auto_accept' | 'auto_block';
type ThemePreference = 'light' | 'dark';

// Convert stored settings into API format
function mapPreferences(row: any) {
  return {
    theme: (row?.theme === 'dark' ? 'dark' : 'light') as ThemePreference,
    muteCompetitionNotifications: Boolean(row?.mute_competition_notifications),
    muteTeacherNotifications: Boolean(row?.mute_teacher_notifications),
    friendRequestMode: (['ask', 'auto_accept', 'auto_block'].includes(row?.friend_request_mode)
      ? row.friend_request_mode
      : 'ask') as FriendRequestMode
  };
}

// Load account preferences and default missing values
async function loadPreferences(userId: number) {
  await pool.query(
    `INSERT INTO user_preferences (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
    [userId]
  );
  const result = await pool.query(
    `SELECT theme, mute_competition_notifications, mute_teacher_notifications, friend_request_mode
     FROM user_preferences
     WHERE user_id = $1`,
    [userId]
  );
  return mapPreferences(result.rows[0]);
}

// Load personal notification and profile preferences
router.get('/me/settings', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const settings = await loadPreferences(req.user!.id);
    return res.json({ settings });
  } catch (error) {
    console.error('Settings load error:', error);
    return res.status(500).json({ message: 'Settings could not be loaded.' });
  }
});

// Validate and save account preferences
router.patch('/me/settings', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.user!.id;
    const current = await loadPreferences(userId);
    const theme = req.body?.theme ?? current.theme;
    const muteCompetitionNotifications = req.body?.muteCompetitionNotifications ?? current.muteCompetitionNotifications;
    const muteTeacherNotifications = req.body?.muteTeacherNotifications ?? current.muteTeacherNotifications;
    const friendRequestMode = req.body?.friendRequestMode ?? current.friendRequestMode;

    if (!['light', 'dark'].includes(theme)) {
      return res.status(400).json({ message: 'Theme must be light or dark.' });
    }
    if (typeof muteCompetitionNotifications !== 'boolean' || typeof muteTeacherNotifications !== 'boolean') {
      return res.status(400).json({ message: 'Notification preferences must be true or false.' });
    }
    if (!['ask', 'auto_accept', 'auto_block'].includes(friendRequestMode)) {
      return res.status(400).json({ message: 'Please select a valid friend request preference.' });
    }

    const result = await pool.query(
      `UPDATE user_preferences
       SET theme = $1,
           mute_competition_notifications = $2,
           mute_teacher_notifications = $3,
           friend_request_mode = $4,
           updated_at = CURRENT_TIMESTAMP
       WHERE user_id = $5
       RETURNING theme, mute_competition_notifications, mute_teacher_notifications, friend_request_mode`,
      [theme, muteCompetitionNotifications, muteTeacherNotifications, friendRequestMode, userId]
    );

    return res.json({ message: 'Settings saved.', settings: mapPreferences(result.rows[0]) });
  } catch (error) {
    console.error('Settings update error:', error);
    return res.status(500).json({ message: 'Settings could not be updated.' });
  }
});

// Return authenticated user profile
router.get('/me', async (req: AuthenticatedRequest, res: Response) => {
  try {
    await syncAutomaticAchievements(pool, req.user!.id);
    const profile = await loadProfile(req.user!.id);
    if (!profile) return res.status(404).json({ message: 'Profile not found.' });
    return res.json({ profile });
  } catch (error) {
    console.error('Profile load error:', error);
    return res.status(500).json({ message: 'Profile could not be loaded.' });
  }
});

// Update selected profile avatar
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

// List accepted friends
router.get('/me/friends', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const result = await pool.query(
      `SELECT u.display_name, u.friend_code, u.avatar_key, u.experience_points,
              CASE WHEN u.last_lesson_date IS NULL OR u.last_lesson_date < CURRENT_DATE - 1 THEN 0 ELSE u.current_streak END AS current_streak_value
       FROM friend_relationships f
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

// List pending friend requests
router.get('/me/friend-requests', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const [incoming, outgoing] = await Promise.all([
      pool.query(
        `SELECT f.id, f.created_at, u.display_name, u.friend_code, u.avatar_key, u.experience_points,
                CASE WHEN u.last_lesson_date IS NULL OR u.last_lesson_date < CURRENT_DATE - 1 THEN 0 ELSE u.current_streak END AS current_streak_value
         FROM friend_relationships f JOIN users u ON u.id = f.requester_user_id
         WHERE f.addressee_user_id = $1 AND f.status = 'pending'
         ORDER BY f.created_at DESC`, [req.user!.id]),
      pool.query(
        `SELECT f.id, f.created_at, u.display_name, u.friend_code, u.avatar_key, u.experience_points,
                CASE WHEN u.last_lesson_date IS NULL OR u.last_lesson_date < CURRENT_DATE - 1 THEN 0 ELSE u.current_streak END AS current_streak_value
         FROM friend_relationships f JOIN users u ON u.id = f.addressee_user_id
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

// Send friend request using friend code
router.post('/me/friend-requests', async (req: AuthenticatedRequest, res: Response) => {
  const requestId = Math.random().toString(36).slice(2, 9);
  const startedAt = Date.now();
  const viewerId = Number(req.user!.id);
  const friendCode = String(req.body?.friendCode || '').trim();

  console.info(`[FriendRequest:${requestId}] START`, {
    viewerId,
    friendCode,
    origin: req.headers.origin,
    host: req.headers.host,
    forwardedHost: req.headers['x-forwarded-host'],
    forwardedProto: req.headers['x-forwarded-proto'],
    contentType: req.headers['content-type']
  });

  try {
    if (!/^1\d{7}$/.test(friendCode)) {
      console.warn(`[FriendRequest:${requestId}] invalid friend code`, friendCode);
      return res.status(400).json({ message: 'Friend codes must contain eight digits and begin with 1.' });
    }

    console.info(`[FriendRequest:${requestId}] looking up target`, { friendCode });
    const target = await pool.query(
      `SELECT u.id, u.display_name, COALESCE(p.friend_request_mode, 'ask') AS friend_request_mode
       FROM users u
       LEFT JOIN user_preferences p ON p.user_id = u.id
       WHERE u.friend_code = $1
       LIMIT 1`,
      [friendCode]
    );
    console.info(`[FriendRequest:${requestId}] target lookup complete`, { rows: target.rows.length, elapsedMs: Date.now() - startedAt });

    if (!target.rows.length) return res.status(404).json({ message: 'No user was found with that friend code.' });
    const targetId = Number(target.rows[0].id);
    if (targetId === viewerId) return res.status(400).json({ message: 'You cannot add yourself as a friend.' });

    console.info(`[FriendRequest:${requestId}] checking existing relationship`, { viewerId, targetId });
    const existing = await pool.query(
      `SELECT id, requester_user_id, addressee_user_id, status FROM friend_relationships
       WHERE (requester_user_id = $1 AND addressee_user_id = $2)
          OR (requester_user_id = $2 AND addressee_user_id = $1)
       LIMIT 1`,
      [viewerId, targetId]
    );

    if (existing.rows.length) {
      const friendship = existing.rows[0];
      console.info(`[FriendRequest:${requestId}] existing relationship found`, {
        relationshipId: friendship.id,
        requesterUserId: friendship.requester_user_id,
        addresseeUserId: friendship.addressee_user_id,
        status: friendship.status
      });
      if (friendship.status === 'accepted') return res.status(409).json({ message: 'You are already friends.' });
      if (Number(friendship.requester_user_id) === viewerId) return res.status(409).json({ message: 'A friend request has already been sent.' });

      await pool.query(`UPDATE friend_relationships SET status = 'accepted', updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [friendship.id]);
      await Promise.all([syncAutomaticAchievements(pool, viewerId), syncAutomaticAchievements(pool, targetId)]);
      console.info(`[FriendRequest:${requestId}] reciprocal request auto-accepted`, { elapsedMs: Date.now() - startedAt });
      return res.json({ message: `You and ${target.rows[0].display_name} are now friends.`, friendshipStatus: 'friends' });
    }

    const targetMode = String(target.rows[0].friend_request_mode || 'ask') as FriendRequestMode;
    if (targetMode === 'auto_block') {
      console.info(`[FriendRequest:${requestId}] blocked by recipient preference`, { viewerId, targetId });
      return res.status(403).json({ message: `${target.rows[0].display_name} is not accepting friend requests.` });
    }

    const initialStatus = targetMode === 'auto_accept' ? 'accepted' : 'pending';
    console.info(`[FriendRequest:${requestId}] inserting relationship`, { viewerId, targetId, initialStatus });
    const inserted = await pool.query(
      `INSERT INTO friend_relationships (requester_user_id, addressee_user_id, status)
       VALUES ($1, $2, $3)
       RETURNING id, status, created_at`,
      [viewerId, targetId, initialStatus]
    );

    if (initialStatus === 'accepted') {
      await Promise.all([syncAutomaticAchievements(pool, viewerId), syncAutomaticAchievements(pool, targetId)]);
    }

    console.info(`[FriendRequest:${requestId}] SUCCESS`, {
      relationshipId: inserted.rows[0]?.id,
      status: inserted.rows[0]?.status,
      elapsedMs: Date.now() - startedAt
    });
    return res.status(201).json({
      message: initialStatus === 'accepted'
        ? `You and ${target.rows[0].display_name} are now friends.`
        : `Friend request sent to ${target.rows[0].display_name}.`,
      friendshipStatus: initialStatus === 'accepted' ? 'friends' : 'outgoing'
    });
  } catch (error: any) {
    console.error(`[FriendRequest:${requestId}] FAILED`, {
      elapsedMs: Date.now() - startedAt,
      viewerId,
      friendCode,
      name: error?.name,
      message: error?.message,
      code: error?.code,
      detail: error?.detail,
      constraint: error?.constraint,
      table: error?.table,
      column: error?.column,
      stack: error?.stack
    });
    return res.status(500).json({
      message: 'Friend request could not be sent.',
      debugId: requestId,
      databaseCode: error?.code || undefined
    });
  }
});

// Accept pending request and establish friendship
router.post('/me/friend-requests/:requestId/accept', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const result = await pool.query(
      `UPDATE friend_relationships SET status = 'accepted', updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND addressee_user_id = $2 AND status = 'pending'
       RETURNING id, requester_user_id, addressee_user_id`,
      [Number(req.params.requestId), req.user!.id]
    );
    if (!result.rows.length) return res.status(404).json({ message: 'Friend request not found.' });
    await Promise.all([
      syncAutomaticAchievements(pool, Number(result.rows[0].requester_user_id)),
      syncAutomaticAchievements(pool, Number(result.rows[0].addressee_user_id))
    ]);
    return res.json({ message: 'Friend request accepted.' });
  } catch (error) {
    console.error('Accept friend request error:', error);
    return res.status(500).json({ message: 'Friend request could not be accepted.' });
  }
});

// Reject or cancel pending friend request
router.delete('/me/friend-requests/:requestId', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const result = await pool.query(
      `DELETE FROM friend_relationships WHERE id = $1 AND status = 'pending'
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

// Remove existing friendship
router.delete('/me/friends/:friendCode', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const target = await pool.query('SELECT id FROM users WHERE friend_code = $1', [req.params.friendCode]);
    if (!target.rows.length) return res.status(404).json({ message: 'Friend not found.' });
    const result = await pool.query(
      `DELETE FROM friend_relationships WHERE status = 'accepted'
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

// Load public profile using friend code
router.get('/:friendCode', async (req: AuthenticatedRequest, res: Response) => {
  const requestId = Math.random().toString(36).slice(2, 9);
  const startedAt = Date.now();
  const friendCode = String(req.params.friendCode || '').trim();
  const viewerId = req.user?.id;

  console.info(`[ProfileSearch:${requestId}] START`, {
    friendCode,
    viewerId,
    origin: req.headers.origin,
    host: req.headers.host,
    forwardedHost: req.headers['x-forwarded-host'],
    forwardedProto: req.headers['x-forwarded-proto']
  });

  try {
    if (!/^1\d{7}$/.test(friendCode)) {
      console.warn(`[ProfileSearch:${requestId}] invalid friend code`, friendCode);
      return res.status(400).json({ message: 'Friend codes must contain eight digits and begin with 1.' });
    }

    console.info(`[ProfileSearch:${requestId}] querying target user`);
    const userResult = await pool.query(
      `SELECT id, display_name, friend_code, avatar_key, account_type, experience_points,
              current_streak, longest_streak, last_lesson_date
       FROM users
       WHERE friend_code = $1
       LIMIT 1`,
      [friendCode]
    );
    console.info(`[ProfileSearch:${requestId}] target query complete`, { rows: userResult.rows.length, elapsedMs: Date.now() - startedAt });

    if (userResult.rows.length === 0) {
      return res.status(404).json({ message: 'No user was found with that friend code.' });
    }

    const targetRow = userResult.rows[0];
    const targetId = Number(targetRow.id);

    try {
      await syncAutomaticAchievements(pool, targetId);
    } catch (achievementSyncError) {
      console.error(`[ProfileSearch:${requestId}] automatic achievement sync failed; continuing`, achievementSyncError);
    }

    // Achievements are non-essential profile decoration. If a migrated Railway DB
    // is missing/locking that table, return the profile without badges instead of hanging
    let achievements: any[] = [];
    try {
      console.info(`[ProfileSearch:${requestId}] querying achievements`, { targetId });
      const achievementResult = await pool.query(
        `SELECT a.code, a.name, a.description, a.badge_key, ua.awarded_at
         FROM user_achievements ua
         JOIN achievements a ON a.id = ua.achievement_id
         WHERE ua.user_id = $1
         ORDER BY ua.awarded_at DESC`,
        [targetId]
      );
      achievements = achievementResult.rows;
      console.info(`[ProfileSearch:${requestId}] achievements complete`, { count: achievements.length, elapsedMs: Date.now() - startedAt });
    } catch (achievementError) {
      console.error(`[ProfileSearch:${requestId}] achievements failed; continuing without badges`, achievementError);
    }

    const profile = mapProfile(targetRow, achievements);
    let friendshipStatus: 'self' | 'none' | 'outgoing' | 'incoming' | 'friends' = targetId === viewerId ? 'self' : 'none';

    if (targetId !== viewerId) {
      try {
        console.info(`[ProfileSearch:${requestId}] querying friendship`, { viewerId, targetId });
        const friendship = await pool.query(
          `SELECT requester_user_id, status
           FROM friend_relationships
           WHERE (requester_user_id = $1 AND addressee_user_id = $2)
              OR (requester_user_id = $2 AND addressee_user_id = $1)
           LIMIT 1`,
          [viewerId, targetId]
        );
        if (friendship.rows.length) {
          friendshipStatus = friendship.rows[0].status === 'accepted'
            ? 'friends'
            : Number(friendship.rows[0].requester_user_id) === viewerId ? 'outgoing' : 'incoming';
        }
        console.info(`[ProfileSearch:${requestId}] friendship complete`, { friendshipStatus, elapsedMs: Date.now() - startedAt });
      } catch (friendshipError) {
        // Important for partially migrated Railway databases: friendship metadata
        // must not prevent an otherwise valid public profile from loading
        console.error(`[ProfileSearch:${requestId}] friendship query failed; defaulting to none`, friendshipError);
        friendshipStatus = 'none';
      }
    }

    console.info(`[ProfileSearch:${requestId}] SUCCESS`, { targetId, friendshipStatus, elapsedMs: Date.now() - startedAt });
    return res.json({ profile, friendshipStatus });
  } catch (error: any) {
    console.error(`[ProfileSearch:${requestId}] FAILED`, {
      elapsedMs: Date.now() - startedAt,
      message: error?.message,
      code: error?.code,
      detail: error?.detail,
      stack: error?.stack
    });
    return res.status(500).json({
      message: 'Public profile could not be loaded.',
      debugId: requestId
    });
  }
});

export default router;
