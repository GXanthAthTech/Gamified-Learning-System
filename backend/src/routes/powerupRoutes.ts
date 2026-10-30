import { Response, Router } from 'express';
import { PoolClient } from 'pg';
import { pool } from '../db';
import { authenticate, AuthenticatedRequest } from '../middleware/authenticate';
import {
  ensurePowerupRows,
  getAccountType,
  POWERUP_CONFIG,
  PowerUpType
} from '../powerupUtils';

const router = Router();
router.use(authenticate);

const multiplierTypes: PowerUpType[] = ['xp_125', 'xp_150', 'xp_200'];

// Calculate day gap used for streak updates
function dayDifference(earlier: string, later: string): number {
  const [ey, em, ed] = earlier.split('-').map(Number);
  const [ly, lm, ld] = later.split('-').map(Number);
  return Math.round((Date.UTC(ly, lm - 1, ld) - Date.UTC(ey, em - 1, ed)) / 86400000);
}

// Recalculate streak after retroactive attempt changes
async function recomputeStreak(client: PoolClient, userId: number): Promise<void> {
  const daysResult = await client.query(
    `SELECT DISTINCT completed_at::date::text AS day
     FROM lesson_attempts
     WHERE user_id = $1 AND is_disregarded = FALSE
     ORDER BY day ASC`,
    [userId]
  );
  const currentDateResult = await client.query('SELECT CURRENT_DATE::text AS today');
  const today = currentDateResult.rows[0].today as string;
  const days = daysResult.rows.map((row) => row.day as string);

  if (days.length === 0) {
    await client.query(
      'UPDATE users SET current_streak = 0, longest_streak = 0, last_lesson_date = NULL WHERE id = $1',
      [userId]
    );
    return;
  }

  let longest = 1;
  let running = 1;
  for (let index = 1; index < days.length; index += 1) {
    if (dayDifference(days[index - 1], days[index]) === 1) running += 1;
    else running = 1;
    longest = Math.max(longest, running);
  }

  let current = 0;
  const lastDay = days[days.length - 1];
  const distanceFromToday = dayDifference(lastDay, today);
  if (distanceFromToday === 0 || distanceFromToday === 1) {
    current = 1;
    for (let index = days.length - 1; index > 0; index -= 1) {
      if (dayDifference(days[index - 1], days[index]) !== 1) break;
      current += 1;
    }
  }

  await client.query(
    `UPDATE users
     SET current_streak = $1, longest_streak = $2, last_lesson_date = $3::date
     WHERE id = $4`,
    [current, longest, lastDay, userId]
  );
}

// Prepare available and active power-up counts
async function buildInventory(userId: number) {
  await ensurePowerupRows(pool, userId);
  const [accountType, inventoryResult, stateResult, retryResult] = await Promise.all([
    getAccountType(pool, userId),
    pool.query(
      `SELECT retry_count, shield_count, xp_125_count, xp_150_count, xp_200_count
       FROM user_powerup_inventory WHERE user_id = $1`,
      [userId]
    ),
    pool.query(
      `SELECT shield_active, active_multiplier::float, multiplier_lessons_remaining
       FROM user_powerup_state WHERE user_id = $1`,
      [userId]
    ),
    pool.query(
      `WITH latest_valid AS (
         SELECT DISTINCT ON (la.lesson_id)
           la.id, la.lesson_id, la.attempt_number, la.percentage::float, la.score,
           la.total_points, la.duration_seconds, la.completed_at, l.title
         FROM lesson_attempts la
         JOIN lessons l ON l.id = la.lesson_id
         WHERE la.user_id = $1 AND la.is_disregarded = FALSE
         ORDER BY la.lesson_id, la.completed_at DESC, la.id DESC
       )
       SELECT * FROM latest_valid
       WHERE percentage < 100
       ORDER BY completed_at DESC
       LIMIT 12`,
      [userId]
    )
  ]);

  const inventory = inventoryResult.rows[0];
  const state = stateResult.rows[0];
  const multiplier = state?.active_multiplier == null ? null : Number(state.active_multiplier);
  const activeType = multiplier === 1.25 ? 'xp_125' : multiplier === 1.5 ? 'xp_150' : multiplier === 2 ? 'xp_200' : null;

  return {
    isInfinite: accountType === 'teacher',
    inventory: {
      retry: Number(inventory?.retry_count ?? 3),
      shield: Number(inventory?.shield_count ?? 3),
      xp125: Number(inventory?.xp_125_count ?? 3),
      xp150: Number(inventory?.xp_150_count ?? 3),
      xp200: Number(inventory?.xp_200_count ?? 3)
    },
    shieldActive: Boolean(state?.shield_active),
    activeMultiplier: activeType ? {
      type: activeType,
      multiplier,
      lessonsRemaining: Number(state?.multiplier_lessons_remaining ?? 0)
    } : null,
    retryEligible: retryResult.rows.map((row) => ({
      attemptId: Number(row.id),
      lessonId: Number(row.lesson_id),
      lessonTitle: row.title,
      attemptNumber: Number(row.attempt_number),
      percentage: Number(row.percentage),
      score: Number(row.score),
      totalPoints: Number(row.total_points),
      durationSeconds: row.duration_seconds == null ? null : Number(row.duration_seconds),
      completedAt: row.completed_at
    }))
  };
}

// Return power-up inventory and active effects
router.get('/', async (req: AuthenticatedRequest, res: Response) => {
  try {
    return res.json(await buildInventory(req.user!.id));
  } catch (error) {
    console.error('Power-up inventory error:', error);
    return res.status(500).json({ message: 'Power-up inventory could not be loaded.' });
  }
});

// Activate shield for next eligible quiz outcome
router.post('/shield/activate', async (req: AuthenticatedRequest, res: Response) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const userId = req.user!.id;
    await ensurePowerupRows(client, userId);
    const accountType = await getAccountType(client, userId);
    const state = await client.query('SELECT shield_active FROM user_powerup_state WHERE user_id = $1 FOR UPDATE', [userId]);
    if (state.rows[0]?.shield_active) {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: 'A Shield is already armed.' });
    }

    if (accountType !== 'teacher') {
      const consumed = await client.query(
        `UPDATE user_powerup_inventory
         SET shield_count = shield_count - 1, updated_at = CURRENT_TIMESTAMP
         WHERE user_id = $1 AND shield_count > 0
         RETURNING shield_count`,
        [userId]
      );
      if (!consumed.rows.length) {
        await client.query('ROLLBACK');
        return res.status(409).json({ message: 'You do not have any Shields left.' });
      }
    }

    await client.query('UPDATE user_powerup_state SET shield_active = TRUE, updated_at = CURRENT_TIMESTAMP WHERE user_id = $1', [userId]);
    await client.query('COMMIT');
    return res.json({ message: 'Shield armed. Your next non-perfect lesson result will be disregarded.', inventory: await buildInventory(userId) });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Activate Shield error:', error);
    return res.status(500).json({ message: 'Shield could not be activated.' });
  } finally {
    client.release();
  }
});

// Activate experience multiplier for next qualifying attempt
router.post('/multiplier/activate', async (req: AuthenticatedRequest, res: Response) => {
  const type = String(req.body?.type || '') as PowerUpType;
  if (!multiplierTypes.includes(type)) return res.status(400).json({ message: 'Choose a valid XP multiplier.' });

  const config = POWERUP_CONFIG[type];
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const userId = req.user!.id;
    await ensurePowerupRows(client, userId);
    const accountType = await getAccountType(client, userId);
    const state = await client.query(
      'SELECT active_multiplier, multiplier_lessons_remaining FROM user_powerup_state WHERE user_id = $1 FOR UPDATE',
      [userId]
    );
    if (state.rows[0]?.active_multiplier != null && Number(state.rows[0].multiplier_lessons_remaining) > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: 'Finish your active XP multiplier before starting another one.' });
    }

    if (accountType !== 'teacher') {
      const column = config.inventoryColumn;
      const consumed = await client.query(
        `UPDATE user_powerup_inventory
         SET ${column} = ${column} - 1, updated_at = CURRENT_TIMESTAMP
         WHERE user_id = $1 AND ${column} > 0
         RETURNING ${column}`,
        [userId]
      );
      if (!consumed.rows.length) {
        await client.query('ROLLBACK');
        return res.status(409).json({ message: `You do not have any ${config.label} items left.` });
      }
    }

    await client.query(
      `UPDATE user_powerup_state
       SET active_multiplier = $1, multiplier_lessons_remaining = $2, updated_at = CURRENT_TIMESTAMP
       WHERE user_id = $3`,
      [config.multiplier, config.lessons, userId]
    );
    await client.query('COMMIT');
    return res.json({ message: `${config.label} activated for ${config.lessons} XP-earning lesson clears.`, inventory: await buildInventory(userId) });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Activate XP multiplier error:', error);
    return res.status(500).json({ message: 'XP multiplier could not be activated.' });
  } finally {
    client.release();
  }
});

// Apply retry power-up to eligible lesson attempt
router.post('/retry', async (req: AuthenticatedRequest, res: Response) => {
  const attemptId = Number(req.body?.attemptId);
  if (!Number.isInteger(attemptId)) return res.status(400).json({ message: 'Choose a valid lesson attempt to retry.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const userId = req.user!.id;
    await ensurePowerupRows(client, userId);
    const accountType = await getAccountType(client, userId);
    await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);

    const attemptResult = await client.query(
      `SELECT la.id, la.lesson_id, la.percentage::float, la.attempt_number, l.title
       FROM lesson_attempts la
       JOIN lessons l ON l.id = la.lesson_id
       WHERE la.id = $1 AND la.user_id = $2 AND la.is_disregarded = FALSE
       FOR UPDATE`,
      [attemptId, userId]
    );
    if (!attemptResult.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'That lesson attempt is no longer available to retry.' });
    }
    const attempt = attemptResult.rows[0];
    if (Number(attempt.percentage) >= 100) {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: 'Perfect lesson results do not need a Retry.' });
    }

    const latestResult = await client.query(
      `SELECT id
       FROM lesson_attempts
       WHERE user_id = $1 AND lesson_id = $2 AND is_disregarded = FALSE
       ORDER BY completed_at DESC, id DESC
       LIMIT 1`,
      [userId, attempt.lesson_id]
    );
    if (Number(latestResult.rows[0]?.id) !== attemptId) {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: 'Only the latest result for a lesson can be retried.' });
    }

    if (accountType !== 'teacher') {
      const consumed = await client.query(
        `UPDATE user_powerup_inventory
         SET retry_count = retry_count - 1, updated_at = CURRENT_TIMESTAMP
         WHERE user_id = $1 AND retry_count > 0
         RETURNING retry_count`,
        [userId]
      );
      if (!consumed.rows.length) {
        await client.query('ROLLBACK');
        return res.status(409).json({ message: 'You do not have any Retries left.' });
      }
    }

    // If this was the attempt that originally earned the lesson's one-time XP,
    // remove that award too so the discarded result truly stops counting
    if (Number(attempt.percentage) >= 40) {
      const firstPassResult = await client.query(
        `SELECT id
         FROM lesson_attempts
         WHERE user_id = $1 AND lesson_id = $2 AND is_disregarded = FALSE AND percentage >= 40
         ORDER BY completed_at ASC, id ASC
         LIMIT 1`,
        [userId, attempt.lesson_id]
      );
      if (Number(firstPassResult.rows[0]?.id) === attemptId) {
        const removedAward = await client.query(
          `DELETE FROM lesson_experience_awards
           WHERE user_id = $1 AND lesson_id = $2
           RETURNING experience_points::float`,
          [userId, attempt.lesson_id]
        );
        const xpToRemove = Number(removedAward.rows[0]?.experience_points ?? 0);
        if (xpToRemove > 0) {
          await client.query(
            'UPDATE users SET experience_points = GREATEST(0, experience_points - $1) WHERE id = $2',
            [xpToRemove, userId]
          );
        }
      }
    }

    await client.query(
      `UPDATE lesson_attempts
       SET is_disregarded = TRUE, disregarded_reason = 'retry', disregarded_at = CURRENT_TIMESTAMP
       WHERE id = $1`,
      [attemptId]
    );
    await recomputeStreak(client, userId);
    await client.query('COMMIT');

    return res.json({
      message: `${attempt.title} is ready to retry. The previous score, time and attempt use have been disregarded.`,
      lessonId: Number(attempt.lesson_id),
      inventory: await buildInventory(userId)
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Use Retry error:', error);
    return res.status(500).json({ message: 'Retry could not be used.' });
  } finally {
    client.release();
  }
});

export default router;
