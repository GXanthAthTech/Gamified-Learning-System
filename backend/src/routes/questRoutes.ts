import { createHash, randomInt } from 'crypto';
import { Response, Router } from 'express';
import { PoolClient } from 'pg';
import { pool } from '../db';
import { authenticate, AuthenticatedRequest } from '../middleware/authenticate';

const router = Router();
router.use(authenticate);

type QuestCadence = 'daily' | 'weekly' | 'permanent';
type PowerUpType = 'retry' | 'shield' | 'xp_125' | 'xp_150' | 'xp_200';

type QuestTemplateRow = {
  id: number;
  code: string;
  cadence: QuestCadence;
  title: string;
  description: string;
  metric: string;
  target_value: number;
  threshold_value: number | null;
  reward_xp: number;
  sort_order: number;
};

type QuestStats = {
  attempts: number;
  passes: number;
  score70: number;
  score80: number;
  score90: number;
  perfect: number;
  distinctLessons: number;
  guidedAttempts: number;
  timedAttempts: number;
  fastPasses300: number;
  fastPasses600: number;
  firstTryPasses: number;
  improvements: number;
  totalScore: number;
  longestStreak: number;
};

type PeriodInfo = {
  today: string;
  weekStart: string;
  dailyReset: string;
  weeklyReset: string;
};

type PowerUpReward = {
  type: PowerUpType;
  label: string;
  quantity: number;
};

const POWER_UPS: Array<{ type: PowerUpType; label: string; inventoryColumn: string }> = [
  { type: 'retry', label: 'Retry', inventoryColumn: 'retry_count' },
  { type: 'shield', label: 'Shield', inventoryColumn: 'shield_count' },
  { type: 'xp_125', label: '1.25x XP Multiplier', inventoryColumn: 'xp_125_count' },
  { type: 'xp_150', label: '1.5x XP Multiplier', inventoryColumn: 'xp_150_count' },
  { type: 'xp_200', label: '2x XP Multiplier', inventoryColumn: 'xp_200_count' }
];

// Calculate level from total experience using progression curve
function levelFromExperience(experiencePoints: number): number {
  return Math.floor((Math.sqrt(8 * experiencePoints + 1) - 1) / 2);
}

// Calculate experience required to reach specified level
function experienceForLevel(level: number): number {
  return (level * (level + 1)) / 2;
}

// Build level progress and experience remaining for next level
function progressionFromExperience(experiencePoints: number) {
  const level = levelFromExperience(experiencePoints);
  const levelStartExperience = experienceForLevel(level);
  const nextLevelExperience = experienceForLevel(level + 1);

  return {
    experiencePoints,
    level,
    experienceIntoLevel: experiencePoints - levelStartExperience,
    experienceToNextLevel: nextLevelExperience - experiencePoints,
    experienceRequiredForNextLevel: level + 1
  };
}

// Choose weekly quest reward
function weeklyPowerUpReward(code: string, periodKey: string): PowerUpReward {
  const digest = createHash('sha256').update(`${code}:${periodKey}`).digest();
  const selected = POWER_UPS[digest[0] % POWER_UPS.length];
  return { type: selected.type, label: selected.label, quantity: 2 };
}

// Select reward for completed daily quests
function randomDailyPowerUp(): PowerUpReward {
  const selected = POWER_UPS[randomInt(POWER_UPS.length)];
  return { type: selected.type, label: selected.label, quantity: 1 };
}

// Create missing inventory records before awarding rewards
async function ensurePowerUpInventory(client: PoolClient, userId: number): Promise<void> {
  await client.query(
    `INSERT INTO user_powerup_inventory (user_id)
     VALUES ($1)
     ON CONFLICT (user_id) DO NOTHING`,
    [userId]
  );
}

// Add quest reward to inventory
async function grantPowerUp(
  client: PoolClient,
  userId: number,
  reward: PowerUpReward
): Promise<void> {
  const config = POWER_UPS.find((item) => item.type === reward.type);
  if (!config) throw new Error(`Unsupported power-up type: ${reward.type}`);

  await ensurePowerUpInventory(client, userId);
  await client.query(
    `UPDATE user_powerup_inventory
     SET ${config.inventoryColumn} = ${config.inventoryColumn} + $1,
         updated_at = CURRENT_TIMESTAMP
     WHERE user_id = $2`,
    [reward.quantity, userId]
  );
}

// Determine current quest period and reset boundary
async function getPeriodInfo(client: PoolClient | typeof pool = pool): Promise<PeriodInfo> {
  const result = await client.query(`
    SELECT
      CURRENT_DATE::text AS today,
      date_trunc('week', CURRENT_DATE)::date::text AS week_start,
      (CURRENT_DATE + INTERVAL '1 day')::date::text AS daily_reset,
      (date_trunc('week', CURRENT_DATE) + INTERVAL '7 day')::date::text AS weekly_reset
  `);

  return {
    today: result.rows[0].today,
    weekStart: result.rows[0].week_start,
    dailyReset: result.rows[0].daily_reset,
    weeklyReset: result.rows[0].weekly_reset
  };
}

// Load active quest definitions
async function loadTemplates(
  cadence: QuestCadence,
  periodSeed: string,
  limit: number | null,
  client: PoolClient | typeof pool = pool
): Promise<QuestTemplateRow[]> {
  const result = await client.query(
    `SELECT id, code, cadence, title, description, metric, target_value, threshold_value, reward_xp, sort_order
     FROM quest_templates
     WHERE cadence = $1 AND active = TRUE
     ORDER BY
       CASE WHEN $3::int IS NULL THEN sort_order ELSE 0 END,
       CASE WHEN $3::int IS NULL THEN id ELSE NULL END,
       CASE WHEN $3::int IS NOT NULL THEN md5(code || $2) ELSE NULL END
     ${limit === null ? '' : 'LIMIT $3'}`,
    limit === null ? [cadence, periodSeed, null] : [cadence, periodSeed, limit]
  );
  return result.rows;
}

// Collect activity totals used to evaluate quest progress
async function loadStats(
  userId: number,
  startDate: string | null,
  endDate: string | null,
  client: PoolClient | typeof pool = pool
): Promise<QuestStats> {
  const result = await client.query(
    `WITH attempt_details AS (
       SELECT
         la.lesson_id,
         la.attempt_number,
         la.score,
         la.percentage::float AS percentage,
         la.duration_seconds,
         l.lesson_type,
         l.time_limit_minutes,
         (
           SELECT MAX(previous.percentage)::float
           FROM lesson_attempts previous
           WHERE previous.user_id = la.user_id
             AND previous.lesson_id = la.lesson_id
             AND previous.is_disregarded = FALSE
             AND previous.completed_at < la.completed_at
         ) AS previous_best
       FROM lesson_attempts la
       JOIN lessons l ON l.id = la.lesson_id
       WHERE la.user_id = $1
         AND la.is_disregarded = FALSE
         AND ($2::date IS NULL OR la.completed_at >= $2::date)
         AND ($3::date IS NULL OR la.completed_at < $3::date)
     )
     SELECT
       COUNT(*)::int AS attempts,
       COUNT(*) FILTER (WHERE percentage >= 40)::int AS passes,
       COUNT(*) FILTER (WHERE percentage >= 70)::int AS score_70,
       COUNT(*) FILTER (WHERE percentage >= 80)::int AS score_80,
       COUNT(*) FILTER (WHERE percentage >= 90)::int AS score_90,
       COUNT(*) FILTER (WHERE percentage = 100)::int AS perfect,
       COUNT(DISTINCT lesson_id)::int AS distinct_lessons,
       COUNT(*) FILTER (WHERE lesson_type = 'guided')::int AS guided_attempts,
       COUNT(*) FILTER (WHERE time_limit_minutes IS NOT NULL)::int AS timed_attempts,
       COUNT(*) FILTER (WHERE percentage >= 40 AND duration_seconds IS NOT NULL AND duration_seconds <= 300)::int AS fast_passes_300,
       COUNT(*) FILTER (WHERE percentage >= 40 AND duration_seconds IS NOT NULL AND duration_seconds <= 600)::int AS fast_passes_600,
       COUNT(*) FILTER (WHERE percentage >= 40 AND attempt_number = 1)::int AS first_try_passes,
       COUNT(*) FILTER (WHERE previous_best IS NOT NULL AND percentage > previous_best)::int AS improvements,
       COALESCE(SUM(score), 0)::int AS total_score
     FROM attempt_details`,
    [userId, startDate, endDate]
  );

  const streakResult = await client.query(
    'SELECT longest_streak FROM users WHERE id = $1',
    [userId]
  );

  const row = result.rows[0];
  return {
    attempts: Number(row.attempts),
    passes: Number(row.passes),
    score70: Number(row.score_70),
    score80: Number(row.score_80),
    score90: Number(row.score_90),
    perfect: Number(row.perfect),
    distinctLessons: Number(row.distinct_lessons),
    guidedAttempts: Number(row.guided_attempts),
    timedAttempts: Number(row.timed_attempts),
    fastPasses300: Number(row.fast_passes_300),
    fastPasses600: Number(row.fast_passes_600),
    firstTryPasses: Number(row.first_try_passes),
    improvements: Number(row.improvements),
    totalScore: Number(row.total_score),
    longestStreak: Number(streakResult.rows[0]?.longest_streak ?? 0)
  };
}

// Calculate completion progress for selected quest
function progressForQuest(template: QuestTemplateRow, stats: QuestStats): number {
  switch (template.metric) {
    case 'attempts': return stats.attempts;
    case 'passes': return stats.passes;
    case 'high_score':
      if ((template.threshold_value ?? 0) >= 90) return stats.score90;
      if ((template.threshold_value ?? 0) >= 80) return stats.score80;
      return stats.score70;
    case 'perfect': return stats.perfect;
    case 'distinct_lessons': return stats.distinctLessons;
    case 'guided_attempts': return stats.guidedAttempts;
    case 'timed_attempts': return stats.timedAttempts;
    case 'fast_passes':
      return (template.threshold_value ?? 300) <= 300 ? stats.fastPasses300 : stats.fastPasses600;
    case 'first_try_passes': return stats.firstTryPasses;
    case 'improvements': return stats.improvements;
    case 'total_score': return stats.totalScore;
    case 'longest_streak': return stats.longestStreak;
    default: return 0;
  }
}

// Build identifier used to track periodic quest progress
function periodKeyFor(cadence: QuestCadence, periods: PeriodInfo): string {
  if (cadence === 'daily') return `day:${periods.today}`;
  if (cadence === 'weekly') return `week:${periods.weekStart}`;
  return 'permanent';
}

// Prepare quest status and claim availability
function mapQuest(
  template: QuestTemplateRow,
  stats: QuestStats,
  claimed: Set<string>,
  periods: PeriodInfo
) {
  const progress = progressForQuest(template, stats);
  const periodKey = periodKeyFor(template.cadence, periods);
  return {
    code: template.code,
    cadence: template.cadence,
    title: template.title,
    description: template.description,
    progress,
    target: template.target_value,
    completed: progress >= template.target_value,
    claimed: claimed.has(`${template.id}:${periodKey}`),
    rewardXp: template.reward_xp,
    // Daily power-ups are now awarded once for completing the full daily set
    // Weekly quests retain their existing two-item power-up reward
    rewardPowerUp: template.cadence === 'weekly'
      ? weeklyPowerUpReward(template.code, periodKey)
      : null
  };
}

// Combine quest definitions and activity into current board
async function buildBoard(userId: number, client: PoolClient | typeof pool = pool) {
  const periods = await getPeriodInfo(client);
  const [dailyTemplates, weeklyTemplates, permanentTemplates] = await Promise.all([
    loadTemplates('daily', periods.today, 3, client),
    loadTemplates('weekly', periods.weekStart, 5, client),
    loadTemplates('permanent', 'permanent', null, client)
  ]);

  const [dailyStats, weeklyStats, permanentStats] = await Promise.all([
    loadStats(userId, periods.today, periods.dailyReset, client),
    loadStats(userId, periods.weekStart, periods.weeklyReset, client),
    loadStats(userId, null, null, client)
  ]);

  const claimsResult = await client.query(
    `SELECT quest_template_id, period_key
     FROM user_quest_claims
     WHERE user_id = $1
       AND period_key = ANY($2::text[])`,
    [userId, [`day:${periods.today}`, `week:${periods.weekStart}`, 'permanent']]
  );
  const claimed = new Set<string>(
    claimsResult.rows.map((row) => `${row.quest_template_id}:${row.period_key}`)
  );

  const dailyBonusResult = await client.query(
    `SELECT powerup_type
     FROM user_daily_quest_bonuses
     WHERE user_id = $1 AND period_key = $2`,
    [userId, `day:${periods.today}`]
  );

  return {
    date: periods.today,
    weekStart: periods.weekStart,
    dailyReset: periods.dailyReset,
    weeklyReset: periods.weeklyReset,
    dailySetBonusAwarded: dailyBonusResult.rows.length > 0,
    daily: dailyTemplates.map((template) => mapQuest(template, dailyStats, claimed, periods)),
    weekly: weeklyTemplates.map((template) => mapQuest(template, weeklyStats, claimed, periods)),
    permanent: permanentTemplates.map((template) => mapQuest(template, permanentStats, claimed, periods))
  };
}

// Load current daily and weekly quest progress
router.get('/', async (req: AuthenticatedRequest, res: Response) => {
  try {
    return res.json(await buildBoard(req.user!.id));
  } catch (error) {
    console.error('Quest board error:', error);
    return res.status(500).json({ message: 'Quest board could not be loaded.' });
  }
});

// Validate completed quest and award rewards once
router.post('/:code/claim', async (req: AuthenticatedRequest, res: Response) => {
  const code = String(req.params.code || '').trim();
  if (!code) return res.status(400).json({ message: 'Quest code is required.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const userId = req.user!.id;
    const periods = await getPeriodInfo(client);
    const templateResult = await client.query(
      `SELECT id, code, cadence, title, description, metric, target_value, threshold_value, reward_xp, sort_order
       FROM quest_templates
       WHERE code = $1 AND active = TRUE
       FOR UPDATE`,
      [code]
    );

    if (templateResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Quest not found.' });
    }

    const template = templateResult.rows[0] as QuestTemplateRow;

    if (template.cadence === 'daily') {
      const active = await loadTemplates('daily', periods.today, 3, client);
      if (!active.some((quest) => quest.id === template.id)) {
        await client.query('ROLLBACK');
        return res.status(409).json({ message: 'That daily quest is no longer active.' });
      }
    }

    if (template.cadence === 'weekly') {
      const active = await loadTemplates('weekly', periods.weekStart, 5, client);
      if (!active.some((quest) => quest.id === template.id)) {
        await client.query('ROLLBACK');
        return res.status(409).json({ message: 'That weekly quest is no longer active.' });
      }
    }

    const startDate = template.cadence === 'daily'
      ? periods.today
      : template.cadence === 'weekly'
        ? periods.weekStart
        : null;
    const endDate = template.cadence === 'daily'
      ? periods.dailyReset
      : template.cadence === 'weekly'
        ? periods.weeklyReset
        : null;

    const stats = await loadStats(userId, startDate, endDate, client);
    const progress = progressForQuest(template, stats);
    if (progress < template.target_value) {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: 'Complete the quest before claiming its reward.' });
    }

    const periodKey = periodKeyFor(template.cadence, periods);
    const claimResult = await client.query(
      `INSERT INTO user_quest_claims (user_id, quest_template_id, period_key, xp_awarded)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, quest_template_id, period_key) DO NOTHING
       RETURNING id`,
      [userId, template.id, periodKey, template.reward_xp]
    );

    if (claimResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: 'This quest reward has already been claimed.' });
    }

    const userResult = await client.query(
      `UPDATE users
       SET experience_points = experience_points + $1
       WHERE id = $2
       RETURNING experience_points, account_type`,
      [template.reward_xp, userId]
    );

    const accountType = String(userResult.rows[0]?.account_type || 'student');
    let awardedPowerUp: PowerUpReward | null = null;
    let dailySetBonusAwarded = false;

    if (template.cadence === 'weekly') {
      awardedPowerUp = weeklyPowerUpReward(template.code, periodKey);
      if (accountType !== 'teacher') {
        await grantPowerUp(client, userId, awardedPowerUp);
      }
    }

    if (template.cadence === 'daily' && accountType !== 'teacher') {
      const activeDaily = await loadTemplates('daily', periods.today, 3, client);
      const allDailyCompleted = activeDaily.length === 3
        && activeDaily.every((dailyQuest) => progressForQuest(dailyQuest, stats) >= dailyQuest.target_value);

      if (allDailyCompleted) {
        const randomReward = randomDailyPowerUp();
        const bonusInsert = await client.query(
          `INSERT INTO user_daily_quest_bonuses (user_id, period_key, powerup_type)
           VALUES ($1, $2, $3)
           ON CONFLICT (user_id, period_key) DO NOTHING
           RETURNING id`,
          [userId, `day:${periods.today}`, randomReward.type]
        );

        if (bonusInsert.rows.length > 0) {
          await grantPowerUp(client, userId, randomReward);
          awardedPowerUp = randomReward;
          dailySetBonusAwarded = true;
        }
      }
    }

    await client.query('COMMIT');
    const experiencePoints = Number(userResult.rows[0].experience_points);

    const rewardParts = [`+${template.reward_xp} XP`];
    if (awardedPowerUp) {
      if (dailySetBonusAwarded) {
        rewardParts.push(`daily set bonus: +1 ${awardedPowerUp.label}`);
      } else if (template.cadence === 'weekly') {
        rewardParts.push(`+${awardedPowerUp.quantity} ${awardedPowerUp.label}`);
      }
    }

    return res.json({
      message: `Quest complete! ${rewardParts.join(' · ')}`,
      questCode: template.code,
      rewardXp: template.reward_xp,
      rewardPowerUp: awardedPowerUp,
      dailySetBonusAwarded,
      progression: progressionFromExperience(experiencePoints)
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Claim quest error:', error);
    return res.status(500).json({ message: 'Quest reward could not be claimed.' });
  } finally {
    client.release();
  }
});

export default router;
