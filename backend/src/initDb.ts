import bcrypt from 'bcryptjs';
import { pool } from './db';

async function columnExists(columnName: string): Promise<boolean> {
  const result = await pool.query(
    `
      SELECT 1
      FROM information_schema.columns
      WHERE table_name = 'users'
        AND column_name = $1;
    `,
    [columnName]
  );

  return result.rows.length > 0;
}

export async function initDb(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      display_name VARCHAR(100) NOT NULL,
      email VARCHAR(255) NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      accepted_eula BOOLEAN NOT NULL DEFAULT FALSE,
      experience_points NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (experience_points >= 0),
      current_streak INTEGER NOT NULL DEFAULT 0 CHECK (current_streak >= 0),
      longest_streak INTEGER NOT NULL DEFAULT 0 CHECK (longest_streak >= 0),
      last_lesson_date DATE,
      friend_code BIGINT UNIQUE,
      avatar_key VARCHAR(40) NOT NULL DEFAULT 'avatar-1',
      account_type VARCHAR(20) NOT NULL DEFAULT 'student' CHECK (account_type IN ('student', 'teacher')),
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS lessons (
      id SERIAL PRIMARY KEY,
      owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title VARCHAR(160) NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      estimated_minutes INTEGER NOT NULL CHECK (estimated_minutes > 0),
      max_attempts INTEGER NOT NULL DEFAULT 1 CHECK (max_attempts > 0),
      status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
      lesson_type VARCHAR(20) NOT NULL DEFAULT 'quiz' CHECK (lesson_type IN ('quiz', 'guided')),
      content TEXT NOT NULL DEFAULT '',
      time_limit_minutes INTEGER CHECK (time_limit_minutes IS NULL OR time_limit_minutes > 0),
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS lesson_questions (
      id SERIAL PRIMARY KEY,
      lesson_id INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
      position INTEGER NOT NULL CHECK (position >= 0),
      prompt TEXT NOT NULL,
      correct_answer_index INTEGER NOT NULL CHECK (correct_answer_index >= 0),
      points INTEGER NOT NULL DEFAULT 1 CHECK (points > 0),
      explanation TEXT,
      UNIQUE (lesson_id, position)
    );

    CREATE TABLE IF NOT EXISTS question_options (
      id SERIAL PRIMARY KEY,
      question_id INTEGER NOT NULL REFERENCES lesson_questions(id) ON DELETE CASCADE,
      position INTEGER NOT NULL CHECK (position >= 0),
      option_text TEXT NOT NULL,
      UNIQUE (question_id, position)
    );

    CREATE TABLE IF NOT EXISTS lesson_attempts (
      id SERIAL PRIMARY KEY,
      lesson_id INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      attempt_number INTEGER NOT NULL CHECK (attempt_number > 0),
      answers JSONB NOT NULL,
      score INTEGER NOT NULL CHECK (score >= 0),
      total_points INTEGER NOT NULL CHECK (total_points > 0),
      percentage NUMERIC(5,2) NOT NULL CHECK (percentage >= 0 AND percentage <= 100),
      grade VARCHAR(20) NOT NULL,
      completed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      duration_seconds INTEGER,
      is_disregarded BOOLEAN NOT NULL DEFAULT FALSE,
      disregarded_reason VARCHAR(20),
      experience_awarded NUMERIC(10,2) NOT NULL DEFAULT 0,
      xp_multiplier NUMERIC(3,2) NOT NULL DEFAULT 1
    );

    CREATE INDEX IF NOT EXISTS idx_lesson_attempts_user ON lesson_attempts(user_id);
    CREATE INDEX IF NOT EXISTS idx_lesson_attempts_lesson_user ON lesson_attempts(lesson_id, user_id);

    CREATE TABLE IF NOT EXISTS achievements (
      id SERIAL PRIMARY KEY,
      code VARCHAR(80) NOT NULL UNIQUE,
      name VARCHAR(120) NOT NULL,
      description TEXT NOT NULL,
      badge_key VARCHAR(120) NOT NULL UNIQUE,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS user_achievements (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      achievement_id INTEGER NOT NULL REFERENCES achievements(id) ON DELETE CASCADE,
      awarded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (user_id, achievement_id)
    );

    CREATE TABLE IF NOT EXISTS lesson_experience_awards (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      lesson_id INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
      experience_points NUMERIC(10,2) NOT NULL DEFAULT 1 CHECK (experience_points > 0),
      awarded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (user_id, lesson_id)
    );

    CREATE INDEX IF NOT EXISTS idx_user_achievements_user ON user_achievements(user_id);

    -- Use a dedicated canonical relationship table. This intentionally avoids
    -- depending on any partially-created legacy friendships table that may
    -- exist in an older Railway database.
    CREATE TABLE IF NOT EXISTS friend_relationships (
      id SERIAL PRIMARY KEY,
      requester_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      addressee_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted')),
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CHECK (requester_user_id <> addressee_user_id),
      UNIQUE (requester_user_id, addressee_user_id)
    );

    CREATE INDEX IF NOT EXISTS idx_friend_relationships_requester
      ON friend_relationships(requester_user_id);
    CREATE INDEX IF NOT EXISTS idx_friend_relationships_addressee
      ON friend_relationships(addressee_user_id);
    CREATE INDEX IF NOT EXISTS idx_friend_relationships_status
      ON friend_relationships(status);

  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS quest_templates (
      id SERIAL PRIMARY KEY,
      code VARCHAR(80) NOT NULL UNIQUE,
      cadence VARCHAR(20) NOT NULL CHECK (cadence IN ('daily', 'weekly', 'permanent')),
      title VARCHAR(120) NOT NULL,
      description TEXT NOT NULL,
      metric VARCHAR(40) NOT NULL,
      target_value INTEGER NOT NULL CHECK (target_value > 0),
      threshold_value INTEGER,
      reward_xp INTEGER NOT NULL DEFAULT 1 CHECK (reward_xp > 0),
      sort_order INTEGER NOT NULL DEFAULT 0,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS user_quest_claims (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      quest_template_id INTEGER NOT NULL REFERENCES quest_templates(id) ON DELETE CASCADE,
      period_key VARCHAR(30) NOT NULL,
      xp_awarded INTEGER NOT NULL CHECK (xp_awarded > 0),
      claimed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (user_id, quest_template_id, period_key)
    );

    CREATE INDEX IF NOT EXISTS idx_user_quest_claims_user
      ON user_quest_claims(user_id);
    CREATE INDEX IF NOT EXISTS idx_quest_templates_cadence
      ON quest_templates(cadence, active);

    CREATE TABLE IF NOT EXISTS user_powerup_inventory (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      retry_count INTEGER NOT NULL DEFAULT 3 CHECK (retry_count >= 0),
      shield_count INTEGER NOT NULL DEFAULT 3 CHECK (shield_count >= 0),
      xp_125_count INTEGER NOT NULL DEFAULT 3 CHECK (xp_125_count >= 0),
      xp_150_count INTEGER NOT NULL DEFAULT 3 CHECK (xp_150_count >= 0),
      xp_200_count INTEGER NOT NULL DEFAULT 3 CHECK (xp_200_count >= 0),
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS user_powerup_state (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      shield_active BOOLEAN NOT NULL DEFAULT FALSE,
      active_multiplier NUMERIC(3,2),
      multiplier_lessons_remaining INTEGER NOT NULL DEFAULT 0 CHECK (multiplier_lessons_remaining >= 0),
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CHECK (active_multiplier IS NULL OR active_multiplier IN (1.25, 1.50, 2.00))
    );
  `);

  await pool.query(`
    INSERT INTO user_powerup_inventory (user_id)
    SELECT id FROM users
    ON CONFLICT (user_id) DO NOTHING;

    INSERT INTO user_powerup_state (user_id)
    SELECT id FROM users
    ON CONFLICT (user_id) DO NOTHING;
  `);

  await pool.query(`
    INSERT INTO quest_templates
      (code, cadence, title, description, metric, target_value, threshold_value, reward_xp, sort_order)
    VALUES
      ('D_WARM_UP', 'daily', 'Warm-Up', 'Complete any lesson today.', 'attempts', 1, NULL, 1, 1),
      ('D_DOUBLE_SESSION', 'daily', 'Double Session', 'Complete two lesson attempts today.', 'attempts', 2, NULL, 1, 2),
      ('D_TRIPLE_PLAY', 'daily', 'Triple Play', 'Complete three lesson attempts today.', 'attempts', 3, NULL, 2, 3),
      ('D_GET_ON_BOARD', 'daily', 'Get on the Board', 'Pass one lesson today with at least 40%.', 'passes', 1, NULL, 1, 4),
      ('D_TWO_WINS', 'daily', 'Two Wins', 'Pass two lessons today.', 'passes', 2, NULL, 2, 5),
      ('D_STRONG_FINISH', 'daily', 'Strong Finish', 'Score at least 70% on one lesson today.', 'high_score', 1, 70, 1, 6),
      ('D_SHARP_SHOOTER', 'daily', 'Sharp Shooter', 'Score at least 80% on one lesson today.', 'high_score', 1, 80, 2, 7),
      ('D_NEAR_PERFECT', 'daily', 'Near Perfect', 'Score at least 90% on one lesson today.', 'high_score', 1, 90, 2, 8),
      ('D_FLAWLESS', 'daily', 'Flawless', 'Earn 100% on a lesson today.', 'perfect', 1, NULL, 3, 9),
      ('D_TOPIC_HOPPER', 'daily', 'Topic Hopper', 'Attempt two different lessons today.', 'distinct_lessons', 2, NULL, 2, 10),
      ('D_READ_THEN_RISE', 'daily', 'Read Then Rise', 'Complete a guided lesson quiz today.', 'guided_attempts', 1, NULL, 2, 11),
      ('D_BEAT_CLOCK', 'daily', 'Beat the Clock', 'Complete a timed lesson today.', 'timed_attempts', 1, NULL, 2, 12),
      ('D_QUICK_CLEAR', 'daily', 'Quick Clear', 'Pass a lesson in five minutes or less.', 'fast_passes', 1, 300, 2, 13),
      ('D_FAST_LEARNER', 'daily', 'Fast Learner', 'Pass two lessons in ten minutes or less each.', 'fast_passes', 2, 600, 3, 14),
      ('D_FIRST_TRY', 'daily', 'First Try', 'Pass a lesson on its first attempt.', 'first_try_passes', 1, NULL, 2, 15),
      ('D_LEVEL_UP', 'daily', 'Level Up', 'Beat a previous best score on any lesson.', 'improvements', 1, NULL, 3, 16),
      ('D_CONSISTENT', 'daily', 'Consistent Performer', 'Score at least 70% twice today.', 'high_score', 2, 70, 2, 17),
      ('D_DOUBLE_DISTINCTION', 'daily', 'Double Distinction', 'Score at least 80% twice today.', 'high_score', 2, 80, 3, 18),
      ('D_POINT_COLLECTOR', 'daily', 'Point Collector', 'Earn 5 raw quiz points today.', 'total_score', 5, NULL, 1, 19),
      ('D_POINT_HAUL', 'daily', 'Point Haul', 'Earn 10 raw quiz points today.', 'total_score', 10, NULL, 2, 20),

      ('W_THREE_SESSIONS', 'weekly', 'Three Sessions', 'Complete three lesson attempts this week.', 'attempts', 3, NULL, 3, 1),
      ('W_FIVE_SESSIONS', 'weekly', 'Five Sessions', 'Complete five lesson attempts this week.', 'attempts', 5, NULL, 3, 2),
      ('W_EIGHT_SESSIONS', 'weekly', 'Eight Sessions', 'Complete eight lesson attempts this week.', 'attempts', 8, NULL, 4, 3),
      ('W_TEN_SESSIONS', 'weekly', 'Ten Sessions', 'Complete ten lesson attempts this week.', 'attempts', 10, NULL, 5, 4),
      ('W_THREE_WINS', 'weekly', 'Three Wins', 'Pass three lessons this week.', 'passes', 3, NULL, 3, 5),
      ('W_FIVE_WINS', 'weekly', 'Five Wins', 'Pass five lessons this week.', 'passes', 5, NULL, 4, 6),
      ('W_EIGHT_WINS', 'weekly', 'Eight Wins', 'Pass eight lessons this week.', 'passes', 8, NULL, 5, 7),
      ('W_SOLID_WEEK', 'weekly', 'Solid Week', 'Score at least 70% three times this week.', 'high_score', 3, 70, 3, 8),
      ('W_HIGH_ACHIEVER', 'weekly', 'High Achiever', 'Score at least 80% three times this week.', 'high_score', 3, 80, 4, 9),
      ('W_EXPERT_RUN', 'weekly', 'Expert Run', 'Score at least 90% twice this week.', 'high_score', 2, 90, 5, 10),
      ('W_PERFECT_PAIR', 'weekly', 'Perfect Pair', 'Earn 100% on two lessons this week.', 'perfect', 2, NULL, 5, 11),
      ('W_EXPLORER_3', 'weekly', 'Explorer', 'Attempt three different lessons this week.', 'distinct_lessons', 3, NULL, 3, 12),
      ('W_EXPLORER_5', 'weekly', 'Wide Explorer', 'Attempt five different lessons this week.', 'distinct_lessons', 5, NULL, 5, 13),
      ('W_GUIDED_PATH', 'weekly', 'Guided Path', 'Complete two guided lesson quizzes this week.', 'guided_attempts', 2, NULL, 4, 14),
      ('W_TIMER_TRAINING', 'weekly', 'Timer Training', 'Complete two timed lessons this week.', 'timed_attempts', 2, NULL, 4, 15),
      ('W_SPEED_WEEK', 'weekly', 'Speed Week', 'Pass two lessons in five minutes or less each.', 'fast_passes', 2, 300, 5, 16),
      ('W_FIRST_TIME_CHARM', 'weekly', 'First-Time Charm', 'Pass three lessons on their first attempt.', 'first_try_passes', 3, NULL, 5, 17),
      ('W_COMEBACK', 'weekly', 'Comeback Week', 'Beat a previous best score twice this week.', 'improvements', 2, NULL, 5, 18),
      ('W_POINT_RUN_20', 'weekly', '20-Point Run', 'Earn 20 raw quiz points this week.', 'total_score', 20, NULL, 4, 19),
      ('W_POINT_RUN_30', 'weekly', '30-Point Run', 'Earn 30 raw quiz points this week.', 'total_score', 30, NULL, 5, 20),

      ('P_FIRST_STEP', 'permanent', 'First Step', 'Complete your first lesson attempt.', 'attempts', 1, NULL, 1, 1),
      ('P_GETTING_STARTED', 'permanent', 'Getting Started', 'Complete five lesson attempts.', 'attempts', 5, NULL, 2, 2),
      ('P_TEN_DOWN', 'permanent', 'Ten Down', 'Complete ten lesson attempts.', 'attempts', 10, NULL, 3, 3),
      ('P_DEDICATED', 'permanent', 'Dedicated Learner', 'Complete twenty-five lesson attempts.', 'attempts', 25, NULL, 6, 4),
      ('P_FIRST_PASS', 'permanent', 'First Victory', 'Pass your first lesson.', 'passes', 1, NULL, 1, 5),
      ('P_TEN_PASSES', 'permanent', 'Reliable Learner', 'Pass ten lessons.', 'passes', 10, NULL, 4, 6),
      ('P_EXPLORER_5', 'permanent', 'Curriculum Explorer', 'Attempt five different lessons.', 'distinct_lessons', 5, NULL, 3, 7),
      ('P_EXPLORER_10', 'permanent', 'Curriculum Adventurer', 'Attempt ten different lessons.', 'distinct_lessons', 10, NULL, 6, 8),
      ('P_PERFECT_5', 'permanent', 'Perfectionist', 'Earn 100% on five lesson attempts.', 'perfect', 5, NULL, 6, 9),
      ('P_IMPROVE_5', 'permanent', 'Always Improving', 'Beat a previous best score five times.', 'improvements', 5, NULL, 6, 10),
      ('P_STREAK_3', 'permanent', 'Three-Day Rhythm', 'Build a longest streak of at least three days.', 'longest_streak', 3, NULL, 3, 11),
      ('P_STREAK_7', 'permanent', 'Weekly Rhythm', 'Build a longest streak of at least seven days.', 'longest_streak', 7, NULL, 8, 12)
    ON CONFLICT (code) DO UPDATE SET
      cadence = EXCLUDED.cadence,
      title = EXCLUDED.title,
      description = EXCLUDED.description,
      metric = EXCLUDED.metric,
      target_value = EXCLUDED.target_value,
      threshold_value = EXCLUDED.threshold_value,
      reward_xp = EXCLUDED.reward_xp,
      sort_order = EXCLUDED.sort_order,
      active = TRUE;
  `);

  await pool.query(`
    ALTER TABLE users
    ADD COLUMN IF NOT EXISTS accepted_eula BOOLEAN NOT NULL DEFAULT FALSE;
  `);


  await pool.query(`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS experience_points INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS current_streak INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS longest_streak INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS last_lesson_date DATE;
  `);

  await pool.query(`
    CREATE SEQUENCE IF NOT EXISTS friend_code_sequence
      START WITH 10000000 MINVALUE 10000000 MAXVALUE 19999999;

    ALTER TABLE users ADD COLUMN IF NOT EXISTS friend_code BIGINT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_key VARCHAR(40) NOT NULL DEFAULT 'avatar-1';
    ALTER TABLE users ADD COLUMN IF NOT EXISTS account_type VARCHAR(20) NOT NULL DEFAULT 'student';

    UPDATE users
    SET friend_code = nextval('friend_code_sequence')
    WHERE friend_code IS NULL;

    SELECT setval(
      'friend_code_sequence',
      COALESCE((SELECT MAX(friend_code) FROM users), 10000000),
      EXISTS (SELECT 1 FROM users WHERE friend_code IS NOT NULL)
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_friend_code ON users(friend_code);
    ALTER TABLE users ALTER COLUMN friend_code SET DEFAULT nextval('friend_code_sequence');
    ALTER TABLE users ALTER COLUMN friend_code SET NOT NULL;
  `);

  await pool.query(`
    UPDATE users
    SET account_type = 'student'
    WHERE account_type NOT IN ('student', 'teacher') OR account_type IS NULL;

    ALTER TABLE users DROP CONSTRAINT IF EXISTS users_account_type_check;
    ALTER TABLE users ALTER COLUMN account_type SET DEFAULT 'student';
    ALTER TABLE users ALTER COLUMN account_type SET NOT NULL;
    ALTER TABLE users
      ADD CONSTRAINT users_account_type_check CHECK (account_type IN ('student', 'teacher'));
  `);

  await pool.query(`
    INSERT INTO achievements (code, name, description, badge_key)
    VALUES
      ('FIRST_LESSON', 'First Steps', 'Complete your first lesson.', 'first-steps'),
      ('FIRST_PASS', 'Pass Mark', 'Pass a lesson for the first time.', 'pass-mark'),
      ('STREAK_3', 'Three Day Streak', 'Complete a lesson on three consecutive days.', 'streak-3'),
      ('LEVEL_5', 'Level Five', 'Reach level 5.', 'level-5')
    ON CONFLICT (code) DO NOTHING;
  `);

  await pool.query(`
    ALTER TABLE lesson_attempts ADD COLUMN IF NOT EXISTS duration_seconds INTEGER;
    ALTER TABLE lesson_attempts ADD COLUMN IF NOT EXISTS is_disregarded BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE lesson_attempts ADD COLUMN IF NOT EXISTS disregarded_reason VARCHAR(20);
    ALTER TABLE lesson_attempts ADD COLUMN IF NOT EXISTS experience_awarded NUMERIC(10,2) NOT NULL DEFAULT 0;
    ALTER TABLE lesson_attempts ADD COLUMN IF NOT EXISTS xp_multiplier NUMERIC(3,2) NOT NULL DEFAULT 1;

    ALTER TABLE users
      ALTER COLUMN experience_points TYPE NUMERIC(10,2) USING experience_points::numeric;
    ALTER TABLE users ALTER COLUMN experience_points SET DEFAULT 0;

    ALTER TABLE lesson_experience_awards
      ALTER COLUMN experience_points TYPE NUMERIC(10,2) USING experience_points::numeric;
    ALTER TABLE lesson_experience_awards ALTER COLUMN experience_points SET DEFAULT 1;

    ALTER TABLE lesson_attempts
      DROP CONSTRAINT IF EXISTS lesson_attempts_lesson_id_user_id_attempt_number_key;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_lesson_attempts_valid_number
      ON lesson_attempts(lesson_id, user_id, attempt_number)
      WHERE is_disregarded = FALSE;
    CREATE INDEX IF NOT EXISTS idx_lesson_attempts_valid_user
      ON lesson_attempts(user_id, completed_at)
      WHERE is_disregarded = FALSE;
  `);

  await pool.query(`
    ALTER TABLE lessons
    ADD COLUMN IF NOT EXISTS max_attempts INTEGER NOT NULL DEFAULT 1;

    ALTER TABLE lessons
    ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'active';

    ALTER TABLE lessons
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP;

    ALTER TABLE lessons
    ADD COLUMN IF NOT EXISTS lesson_type VARCHAR(20) NOT NULL DEFAULT 'quiz';

    ALTER TABLE lessons
    ADD COLUMN IF NOT EXISTS content TEXT NOT NULL DEFAULT '';

    ALTER TABLE lessons
    ADD COLUMN IF NOT EXISTS time_limit_minutes INTEGER;
  `);

  await pool.query(`
    ALTER TABLE lessons DROP CONSTRAINT IF EXISTS lessons_status_check;
    UPDATE lessons SET status = 'active' WHERE status IN ('draft', 'published');
    ALTER TABLE lessons ALTER COLUMN status SET DEFAULT 'active';
    ALTER TABLE lessons
      ADD CONSTRAINT lessons_status_check CHECK (status IN ('active', 'archived'));
  `);

  await pool.query(`
    ALTER TABLE lessons DROP CONSTRAINT IF EXISTS lessons_lesson_type_check;
    UPDATE lessons SET lesson_type = 'quiz' WHERE lesson_type IS NULL OR lesson_type NOT IN ('quiz', 'guided');
    ALTER TABLE lessons ALTER COLUMN lesson_type SET DEFAULT 'quiz';
    ALTER TABLE lessons ALTER COLUMN lesson_type SET NOT NULL;
    ALTER TABLE lessons
      ADD CONSTRAINT lessons_lesson_type_check CHECK (lesson_type IN ('quiz', 'guided'));
  `);

  await pool.query(`
    ALTER TABLE lessons DROP CONSTRAINT IF EXISTS lessons_time_limit_minutes_check;
    ALTER TABLE lessons
      ADD CONSTRAINT lessons_time_limit_minutes_check CHECK (time_limit_minutes IS NULL OR time_limit_minutes > 0);
  `);

  const hasPasswordHashColumn = await columnExists('password_hash');

  if (!hasPasswordHashColumn) {
    await pool.query(`ALTER TABLE users ADD COLUMN password_hash TEXT;`);
  }

  const hasLegacyPasswordColumn = await columnExists('password');

  if (hasLegacyPasswordColumn) {
    const legacyUsers = await pool.query(`
      SELECT id, password
      FROM users
      WHERE password_hash IS NULL
        AND password IS NOT NULL;
    `);

    for (const user of legacyUsers.rows) {
      const passwordHash = await bcrypt.hash(user.password, 12);
      await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [passwordHash, user.id]);
    }

    await pool.query(`ALTER TABLE users DROP COLUMN password;`);
  }

  const missingHashes = await pool.query(`
    SELECT COUNT(*)::int AS count
    FROM users
    WHERE password_hash IS NULL;
  `);

  if (missingHashes.rows[0].count === 0) {
    await pool.query(`ALTER TABLE users ALTER COLUMN password_hash SET NOT NULL;`);
  }
}
