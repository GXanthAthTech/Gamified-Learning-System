import bcrypt from 'bcryptjs';
import { pool } from './db';
import { syncAutomaticAchievements } from './achievementUtils';

// Check whether user column already exists for schema migration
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

// Create required tables and apply schema changes to existing databases
export async function initDb(): Promise<void> {
  // Create core user records and learning data tables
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

  // Create relational lesson, question, response and assignment tables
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
      disregarded_at TIMESTAMP,
      experience_awarded NUMERIC(10,2) NOT NULL DEFAULT 0,
      xp_multiplier NUMERIC(3,2) NOT NULL DEFAULT 1
    );

    CREATE INDEX IF NOT EXISTS idx_lesson_attempts_user ON lesson_attempts(user_id);
    CREATE INDEX IF NOT EXISTS idx_lesson_attempts_lesson_user ON lesson_attempts(lesson_id, user_id);

    CREATE TABLE IF NOT EXISTS student_lesson_assignments (
      student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      lesson_id INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
      assigned_by_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      assigned_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (student_user_id, lesson_id)
    );

    CREATE INDEX IF NOT EXISTS idx_student_lesson_assignments_student
      ON student_lesson_assignments(student_user_id, assigned_at);

    CREATE TABLE IF NOT EXISTS achievements (
      id SERIAL PRIMARY KEY,
      code VARCHAR(80) NOT NULL UNIQUE,
      name VARCHAR(120) NOT NULL,
      description TEXT NOT NULL,
      badge_key VARCHAR(120) NOT NULL UNIQUE,
      category VARCHAR(40) NOT NULL DEFAULT 'general',
      competition_selectable BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    ALTER TABLE achievements ADD COLUMN IF NOT EXISTS category VARCHAR(40) NOT NULL DEFAULT 'general';
    ALTER TABLE achievements ADD COLUMN IF NOT EXISTS competition_selectable BOOLEAN NOT NULL DEFAULT FALSE;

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

    CREATE TABLE IF NOT EXISTS user_preferences (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      theme VARCHAR(10) NOT NULL DEFAULT 'light' CHECK (theme IN ('light', 'dark')),
      mute_competition_notifications BOOLEAN NOT NULL DEFAULT FALSE,
      mute_teacher_notifications BOOLEAN NOT NULL DEFAULT FALSE,
      friend_request_mode VARCHAR(20) NOT NULL DEFAULT 'ask' CHECK (friend_request_mode IN ('ask', 'auto_accept', 'auto_block')),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

  `);

  // Initialize preferences for accounts created before settings support
  await pool.query(`
    INSERT INTO user_preferences (user_id)
    SELECT id FROM users
    ON CONFLICT (user_id) DO NOTHING;
  `);

  // Define quest templates and per-user reward claim records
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

    CREATE TABLE IF NOT EXISTS user_daily_quest_bonuses (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      period_key VARCHAR(30) NOT NULL,
      powerup_type VARCHAR(20) NOT NULL CHECK (powerup_type IN ('retry', 'shield', 'xp_125', 'xp_150', 'xp_200')),
      awarded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (user_id, period_key)
    );

    CREATE INDEX IF NOT EXISTS idx_user_daily_quest_bonuses_user
      ON user_daily_quest_bonuses(user_id, awarded_at DESC);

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

  // Create default item inventories for existing accounts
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

  // Add account fields introduced after initial schema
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

  // Assign stable public friend codes to accounts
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

  // Seed milestone badges and competition achievements
  await pool.query(`
    INSERT INTO achievements (code, name, description, badge_key, category, competition_selectable)
    VALUES
      ('FIRST_LESSON', 'First Steps', 'Complete your first lesson.', 'first-steps', 'learning', FALSE),
      ('FIRST_PASS', 'Pass Mark', 'Pass a lesson for the first time.', 'pass-mark', 'learning', FALSE),

      ('LEVEL_2', 'Rising Learner', 'Reach level 2.', 'level-2', 'level', FALSE),
      ('LEVEL_5', 'Level Five', 'Reach level 5.', 'level-5', 'level', FALSE),
      ('LEVEL_10', 'Double Digits', 'Reach level 10.', 'level-10', 'level', FALSE),
      ('LEVEL_20', 'Advanced Learner', 'Reach level 20.', 'level-20', 'level', FALSE),
      ('LEVEL_30', 'Learning Veteran', 'Reach level 30.', 'level-30', 'level', FALSE),

      ('ACTIVE_1', 'Active Learner', 'Complete learning activity on your first active day.', 'active-1', 'active_days', FALSE),
      ('ACTIVE_5', 'Five Active Days', 'Record learning activity on 5 different days.', 'active-5', 'active_days', FALSE),
      ('ACTIVE_10', 'Ten Active Days', 'Record learning activity on 10 different days.', 'active-10', 'active_days', FALSE),
      ('ACTIVE_30', 'Regular Learner', 'Record learning activity on 30 different days.', 'active-30', 'active_days', FALSE),
      ('ACTIVE_100', 'Century of Learning', 'Record learning activity on 100 different days.', 'active-100', 'active_days', FALSE),

      ('STREAK_3', 'Three Day Streak', 'Complete lessons on three consecutive days.', 'streak-3', 'streak', FALSE),
      ('STREAK_7', 'Week in Motion', 'Build a 7-day learning streak.', 'streak-7', 'streak', FALSE),
      ('STREAK_14', 'Fortnight Focus', 'Build a 14-day learning streak.', 'streak-14', 'streak', FALSE),
      ('STREAK_30', 'Monthly Momentum', 'Build a 30-day learning streak.', 'streak-30', 'streak', FALSE),
      ('STREAK_100', 'Unstoppable', 'Build a 100-day learning streak.', 'streak-100', 'streak', FALSE),

      ('FRIENDS_1', 'Study Buddy', 'Make your first friend.', 'friends-1', 'friends', FALSE),
      ('FRIENDS_3', 'Learning Circle', 'Have 3 accepted friends.', 'friends-3', 'friends', FALSE),
      ('FRIENDS_5', 'Friendly Five', 'Have 5 accepted friends.', 'friends-5', 'friends', FALSE),
      ('FRIENDS_10', 'Study Network', 'Have 10 accepted friends.', 'friends-10', 'friends', FALSE),
      ('FRIENDS_25', 'Community Builder', 'Have 25 accepted friends.', 'friends-25', 'friends', FALSE),

      ('COMP_WIN_1', 'First Competition Win', 'Finish first in a competition for the first time.', 'comp-win-1', 'competition_wins', FALSE),
      ('COMP_WIN_3', 'Triple Champion', 'Win 3 competitions.', 'comp-win-3', 'competition_wins', FALSE),
      ('COMP_WIN_5', 'Five-Time Winner', 'Win 5 competitions.', 'comp-win-5', 'competition_wins', FALSE),
      ('COMP_WIN_10', 'Competition Specialist', 'Win 10 competitions.', 'comp-win-10', 'competition_wins', FALSE),
      ('COMP_WIN_25', 'Competition Legend', 'Win 25 competitions.', 'comp-win-25', 'competition_wins', FALSE),

      ('COMP_BADGE_CHAMPION', 'Competition Champion', 'A special badge awarded by a teacher to the winner of a selected competition.', 'competition-champion', 'competition_award', TRUE),
      ('COMP_BADGE_QUIZ_MASTER', 'Quiz Master', 'A teacher-selected winner badge for outstanding quiz performance.', 'quiz-master', 'competition_award', TRUE),
      ('COMP_BADGE_SPEED_SCHOLAR', 'Speed Scholar', 'A teacher-selected winner badge recognising fast and accurate competition performance.', 'speed-scholar', 'competition_award', TRUE),
      ('COMP_BADGE_ACADEMIC_ACE', 'Academic Ace', 'A teacher-selected winner badge for exceptional competition achievement.', 'academic-ace', 'competition_award', TRUE),
      ('COMP_BADGE_CHALLENGE_VICTOR', 'Challenge Victor', 'A teacher-selected winner badge for conquering a competition challenge.', 'challenge-victor', 'competition_award', TRUE)
    ON CONFLICT (code) DO UPDATE SET
      name = EXCLUDED.name,
      description = EXCLUDED.description,
      badge_key = EXCLUDED.badge_key,
      category = EXCLUDED.category,
      competition_selectable = EXCLUDED.competition_selectable;
  `);

  // Add attempt timing, disregard and reward history columns
  await pool.query(`
    ALTER TABLE lesson_attempts ADD COLUMN IF NOT EXISTS duration_seconds INTEGER;
    ALTER TABLE lesson_attempts ADD COLUMN IF NOT EXISTS is_disregarded BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE lesson_attempts ADD COLUMN IF NOT EXISTS disregarded_reason VARCHAR(20);
    ALTER TABLE lesson_attempts ADD COLUMN IF NOT EXISTS disregarded_at TIMESTAMP;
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

  // Normalize existing lesson statuses before updating constraint
  await pool.query(`
    ALTER TABLE lessons DROP CONSTRAINT IF EXISTS lessons_status_check;
    UPDATE lessons SET status = 'active' WHERE status IN ('draft', 'published');
    ALTER TABLE lessons ALTER COLUMN status SET DEFAULT 'active';
    ALTER TABLE lessons
      ADD CONSTRAINT lessons_status_check CHECK (status IN ('active', 'archived'));
  `);

  // Restrict lesson types to supported variants
  await pool.query(`
    ALTER TABLE lessons DROP CONSTRAINT IF EXISTS lessons_lesson_type_check;
    UPDATE lessons SET lesson_type = 'quiz' WHERE lesson_type IS NULL OR lesson_type NOT IN ('quiz', 'guided');
    ALTER TABLE lessons ALTER COLUMN lesson_type SET DEFAULT 'quiz';
    ALTER TABLE lessons ALTER COLUMN lesson_type SET NOT NULL;
    ALTER TABLE lessons
      ADD CONSTRAINT lessons_lesson_type_check CHECK (lesson_type IN ('quiz', 'guided'));
  `);

  // Enforce valid time limits for timed lessons
  await pool.query(`
    ALTER TABLE lessons DROP CONSTRAINT IF EXISTS lessons_time_limit_minutes_check;
    ALTER TABLE lessons
      ADD CONSTRAINT lessons_time_limit_minutes_check CHECK (time_limit_minutes IS NULL OR time_limit_minutes > 0);
  `);

  // Extend assignment records for existing databases
  await pool.query(`
    ALTER TABLE student_lesson_assignments
      ADD COLUMN IF NOT EXISTS assigned_at TIMESTAMP;
    ALTER TABLE student_lesson_assignments
      ALTER COLUMN assigned_at SET DEFAULT CURRENT_TIMESTAMP;

    CREATE INDEX IF NOT EXISTS idx_student_lesson_assignments_student
      ON student_lesson_assignments(student_user_id, assigned_at);
  `);

  await pool.query(`
    ALTER TABLE lessons
      ADD COLUMN IF NOT EXISTS difficulty_track_code VARCHAR(20);
    ALTER TABLE lessons
      ADD COLUMN IF NOT EXISTS difficulty_template_code VARCHAR(80);

    CREATE UNIQUE INDEX IF NOT EXISTS idx_lessons_owner_difficulty_template
      ON lessons(owner_user_id, difficulty_template_code)
      WHERE difficulty_template_code IS NOT NULL;

    CREATE TABLE IF NOT EXISTS difficulty_tracks (
      code VARCHAR(20) PRIMARY KEY,
      name VARCHAR(80) NOT NULL,
      description TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      active BOOLEAN NOT NULL DEFAULT TRUE
    );

    CREATE TABLE IF NOT EXISTS difficulty_lesson_templates (
      id SERIAL PRIMARY KEY,
      track_code VARCHAR(20) NOT NULL REFERENCES difficulty_tracks(code) ON DELETE CASCADE,
      template_code VARCHAR(80) NOT NULL UNIQUE,
      title VARCHAR(160) NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      estimated_minutes INTEGER NOT NULL CHECK (estimated_minutes > 0),
      max_attempts INTEGER NOT NULL DEFAULT 3 CHECK (max_attempts > 0),
      lesson_type VARCHAR(20) NOT NULL DEFAULT 'quiz' CHECK (lesson_type IN ('quiz', 'guided')),
      content TEXT NOT NULL DEFAULT '',
      time_limit_minutes INTEGER,
      questions JSONB NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      CHECK (jsonb_typeof(questions) = 'array')
    );

    CREATE TABLE IF NOT EXISTS user_difficulty_enrollments (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      track_code VARCHAR(20) NOT NULL REFERENCES difficulty_tracks(code) ON DELETE CASCADE,
      enrolled_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (user_id, track_code)
    );

    CREATE INDEX IF NOT EXISTS idx_difficulty_templates_track
      ON difficulty_lesson_templates(track_code, sort_order);
    CREATE INDEX IF NOT EXISTS idx_user_difficulty_enrollments_user
      ON user_difficulty_enrollments(user_id);
  `);

  // Seed difficulty tracks and their display order
  await pool.query(`
    INSERT INTO difficulty_tracks (code, name, description, sort_order)
    VALUES
      ('easy', 'Easy', 'Foundation practice with short questions, familiar arithmetic and generous attempt limits.', 1),
      ('medium', 'Medium', 'Intermediate practice that combines concepts and requires more multi-step reasoning.', 2),
      ('hard', 'Hard', 'Advanced practice with denser algebra and problem solving for confident learners.', 3)
    ON CONFLICT (code) DO UPDATE SET
      name = EXCLUDED.name,
      description = EXCLUDED.description,
      sort_order = EXCLUDED.sort_order,
      active = TRUE;
  `);

  await pool.query(`
    INSERT INTO difficulty_lesson_templates
      (track_code, template_code, title, description, estimated_minutes, max_attempts, lesson_type, content, time_limit_minutes, questions, sort_order)
    VALUES
      (
        'easy', 'E_BASIC_ARITHMETIC', 'Basic Addition and Subtraction',
        'Practise straightforward addition and subtraction with whole numbers.', 8, 4, 'quiz', '', NULL,
        '[{"prompt":"What is 27 + 15?","options":["32","42","52","62"],"correctAnswer":1,"points":1,"explanation":"27 + 15 = 42."},{"prompt":"What is 64 - 29?","options":["25","35","45","55"],"correctAnswer":1,"points":1,"explanation":"64 - 29 = 35."},{"prompt":"What is 18 + 7 - 5?","options":["10","20","25","30"],"correctAnswer":1,"points":1,"explanation":"18 + 7 = 25, then 25 - 5 = 20."}]'::jsonb, 1
      ),
      (
        'easy', 'E_MULTIPLICATION', 'Multiplication Basics',
        'Build confidence with multiplication facts and simple products.', 8, 4, 'quiz', '', NULL,
        '[{"prompt":"What is 7 × 6?","options":["36","40","42","48"],"correctAnswer":2,"points":1,"explanation":"7 groups of 6 make 42."},{"prompt":"What is 9 × 4?","options":["27","32","36","45"],"correctAnswer":2,"points":1,"explanation":"9 × 4 = 36."},{"prompt":"What is 12 × 5?","options":["50","55","60","65"],"correctAnswer":2,"points":1,"explanation":"12 × 5 = 60."}]'::jsonb, 2
      ),
      (
        'easy', 'E_FRACTIONS', 'Fractions Foundations',
        'Recognise simple fractions and compare common fractional values.', 10, 4, 'quiz', '', NULL,
        '[{"prompt":"Which fraction is equal to one half?","options":["1/3","2/4","2/3","3/4"],"correctAnswer":1,"points":1,"explanation":"2/4 simplifies to 1/2."},{"prompt":"Which is larger?","options":["1/4","1/2","They are equal","Cannot tell"],"correctAnswer":1,"points":1,"explanation":"One half is larger than one quarter."},{"prompt":"What is 1/4 + 1/4?","options":["1/8","1/2","2/3","1"],"correctAnswer":1,"points":1,"explanation":"Two quarters equal one half."}]'::jsonb, 3
      ),
      (
        'easy', 'E_PERCENTAGES', 'Percentages Foundations',
        'Work with familiar percentages such as 10%, 25% and 50%.', 10, 4, 'quiz', '', NULL,
        '[{"prompt":"What is 50% of 20?","options":["5","10","15","20"],"correctAnswer":1,"points":1,"explanation":"Half of 20 is 10."},{"prompt":"What is 10% of 80?","options":["8","10","18","20"],"correctAnswer":0,"points":1,"explanation":"10% means one tenth, so 80 ÷ 10 = 8."},{"prompt":"25% is the same as which fraction?","options":["1/2","1/3","1/4","3/4"],"correctAnswer":2,"points":1,"explanation":"25% equals 25/100, which simplifies to 1/4."}]'::jsonb, 4
      ),

      (
        'medium', 'M_NEGATIVE_NUMBERS', 'Negative Numbers',
        'Apply addition and subtraction rules with positive and negative integers.', 12, 3, 'quiz', '', NULL,
        '[{"prompt":"What is -4 + 9?","options":["-13","-5","5","13"],"correctAnswer":2,"points":1,"explanation":"Moving 9 steps up from -4 gives 5."},{"prompt":"What is 7 - 12?","options":["-5","5","19","-19"],"correctAnswer":0,"points":1,"explanation":"7 - 12 = -5."},{"prompt":"What is -6 - (-2)?","options":["-8","-4","4","8"],"correctAnswer":1,"points":1,"explanation":"Subtracting -2 is the same as adding 2, so -6 + 2 = -4."}]'::jsonb, 1
      ),
      (
        'medium', 'M_FRACTION_OPERATIONS', 'Fraction Operations',
        'Add, subtract and multiply fractions using common denominators and simplification.', 14, 3, 'quiz', '', NULL,
        '[{"prompt":"What is 1/3 + 1/6?","options":["1/9","1/2","2/3","5/6"],"correctAnswer":1,"points":2,"explanation":"1/3 = 2/6, so 2/6 + 1/6 = 3/6 = 1/2."},{"prompt":"What is 3/4 - 1/2?","options":["1/4","1/2","2/3","1"],"correctAnswer":0,"points":2,"explanation":"1/2 = 2/4, so 3/4 - 2/4 = 1/4."},{"prompt":"What is 2/3 × 3/5?","options":["2/5","5/8","6/8","6/15"],"correctAnswer":0,"points":2,"explanation":"2/3 × 3/5 = 6/15 = 2/5."}]'::jsonb, 2
      ),
      (
        'medium', 'M_PERCENT_CHANGE', 'Percentage Change',
        'Calculate percentage increases, decreases and percentage values in context.', 14, 3, 'quiz', '', NULL,
        '[{"prompt":"A price of 50 increases by 20%. What is the new price?","options":["55","60","65","70"],"correctAnswer":1,"points":2,"explanation":"20% of 50 is 10, so the new price is 60."},{"prompt":"A value falls from 80 to 60. What percentage decrease is this?","options":["20%","25%","30%","40%"],"correctAnswer":1,"points":2,"explanation":"The decrease is 20, and 20/80 = 25%."},{"prompt":"15 is what percentage of 60?","options":["15%","20%","25%","30%"],"correctAnswer":2,"points":2,"explanation":"15/60 = 0.25 = 25%."}]'::jsonb, 3
      ),
      (
        'medium', 'M_TWO_STEP_EQUATIONS', 'Two-Step Equations',
        'Solve linear equations that require two inverse operations.', 15, 3, 'quiz', '', NULL,
        '[{"prompt":"Solve 2x + 5 = 17.","options":["4","5","6","11"],"correctAnswer":2,"points":2,"explanation":"Subtract 5 to get 2x = 12, then divide by 2 to get x = 6."},{"prompt":"Solve 3x - 4 = 20.","options":["6","8","12","24"],"correctAnswer":1,"points":2,"explanation":"Add 4 to get 3x = 24, then x = 8."},{"prompt":"Solve x/4 + 3 = 8.","options":["5","11","20","32"],"correctAnswer":2,"points":2,"explanation":"Subtract 3 to get x/4 = 5, then multiply by 4 to get x = 20."}]'::jsonb, 4
      ),

      (
        'hard', 'H_SIMULTANEOUS_EQUATIONS', 'Simultaneous Equations',
        'Solve pairs of linear equations using substitution or elimination.', 18, 2, 'quiz', '', NULL,
        '[{"prompt":"Solve x + y = 10 and x - y = 2. What is x?","options":["4","5","6","8"],"correctAnswer":2,"points":3,"explanation":"Adding the equations gives 2x = 12, so x = 6."},{"prompt":"If 2x + y = 11 and x - y = 1, what is y?","options":["2","3","4","5"],"correctAnswer":1,"points":3,"explanation":"From x - y = 1, x = y + 1. Substituting gives 3y + 2 = 11, so y = 3."},{"prompt":"Solve x + 2y = 11 and 2x - y = 7. What is x?","options":["3","4","5","6"],"correctAnswer":2,"points":3,"explanation":"The solution is x = 5 and y = 3."}]'::jsonb, 1
      ),
      (
        'hard', 'H_QUADRATICS', 'Quadratic Equations',
        'Solve factorable quadratic equations and identify their roots.', 18, 2, 'quiz', '', NULL,
        '[{"prompt":"Solve x² - 5x + 6 = 0.","options":["x = 1 or 6","x = 2 or 3","x = -2 or -3","x = 3 only"],"correctAnswer":1,"points":3,"explanation":"The expression factors to (x - 2)(x - 3), so x = 2 or 3."},{"prompt":"Solve x² - 9 = 0.","options":["x = 3 only","x = -3 only","x = 3 or -3","x = 9 or -9"],"correctAnswer":2,"points":3,"explanation":"x² = 9, so x = ±3."},{"prompt":"Which factorisation matches x² + 7x + 12?","options":["(x + 2)(x + 6)","(x + 3)(x + 4)","(x - 3)(x - 4)","(x + 1)(x + 12)"],"correctAnswer":1,"points":3,"explanation":"3 + 4 = 7 and 3 × 4 = 12."}]'::jsonb, 2
      ),
      (
        'hard', 'H_PYTHAGORAS', 'Pythagorean Problems',
        'Use the Pythagorean theorem to reason about right-angled triangles.', 18, 2, 'quiz', '', NULL,
        '[{"prompt":"A right triangle has legs 6 and 8. What is the hypotenuse?","options":["10","12","14","16"],"correctAnswer":0,"points":3,"explanation":"6² + 8² = 36 + 64 = 100, so the hypotenuse is 10."},{"prompt":"A right triangle has hypotenuse 13 and one leg 5. What is the other leg?","options":["8","10","12","18"],"correctAnswer":2,"points":3,"explanation":"13² - 5² = 169 - 25 = 144, and √144 = 12."},{"prompt":"Which side lengths can form a right triangle?","options":["3, 4, 6","5, 12, 13","6, 8, 11","7, 8, 9"],"correctAnswer":1,"points":3,"explanation":"5² + 12² = 25 + 144 = 169 = 13²."}]'::jsonb, 3
      ),
      (
        'hard', 'H_FACTORISATION', 'Algebraic Expressions and Factorisation',
        'Manipulate algebraic expressions and factorise more demanding expressions.', 20, 2, 'quiz', '', NULL,
        '[{"prompt":"Factorise 6x + 12.","options":["3(x + 4)","6(x + 2)","6(x + 12)","12(x + 1)"],"correctAnswer":1,"points":3,"explanation":"The greatest common factor is 6, giving 6(x + 2)."},{"prompt":"Expand (x + 4)(x - 2).","options":["x² + 2x - 8","x² - 2x + 8","x² + 6x - 8","x² + 2x + 8"],"correctAnswer":0,"points":3,"explanation":"Multiplication gives x² - 2x + 4x - 8 = x² + 2x - 8."},{"prompt":"Factorise x² - x - 12.","options":["(x - 4)(x + 3)","(x + 4)(x - 3)","(x - 6)(x + 2)","(x - 12)(x + 1)"],"correctAnswer":0,"points":3,"explanation":"-4 + 3 = -1 and -4 × 3 = -12, so (x - 4)(x + 3)."}]'::jsonb, 4
      )
    ON CONFLICT (template_code) DO UPDATE SET
      track_code = EXCLUDED.track_code,
      title = EXCLUDED.title,
      description = EXCLUDED.description,
      estimated_minutes = EXCLUDED.estimated_minutes,
      max_attempts = EXCLUDED.max_attempts,
      lesson_type = EXCLUDED.lesson_type,
      content = EXCLUDED.content,
      time_limit_minutes = EXCLUDED.time_limit_minutes,
      questions = EXCLUDED.questions,
      sort_order = EXCLUDED.sort_order,
      active = TRUE;
  `);


  // Create competition scheduling, entry, session and attempt records
  await pool.query(`
    CREATE TABLE IF NOT EXISTS competitions (
      id SERIAL PRIMARY KEY,
      created_by_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title VARCHAR(160) NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      available_from TIMESTAMPTZ NOT NULL,
      available_until TIMESTAMPTZ NOT NULL,
      registration_deadline TIMESTAMPTZ,
      required_level INTEGER CHECK (required_level IS NULL OR required_level >= 0),
      max_participants INTEGER CHECK (max_participants IS NULL OR max_participants > 0),
      participant_time_limit_minutes INTEGER CHECK (participant_time_limit_minutes IS NULL OR participant_time_limit_minutes > 0),
      leaderboard_visibility VARCHAR(20) NOT NULL DEFAULT 'live' CHECK (leaderboard_visibility IN ('live', 'final')),
      require_sequence BOOLEAN NOT NULL DEFAULT TRUE,
      winner_achievement_id INTEGER REFERENCES achievements(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CHECK (available_until > available_from),
      CHECK (registration_deadline IS NULL OR registration_deadline <= available_until)
    );

    CREATE TABLE IF NOT EXISTS competition_quizzes (
      id SERIAL PRIMARY KEY,
      competition_id INTEGER NOT NULL REFERENCES competitions(id) ON DELETE CASCADE,
      source_lesson_id INTEGER REFERENCES lessons(id) ON DELETE SET NULL,
      position INTEGER NOT NULL CHECK (position >= 0),
      title VARCHAR(160) NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      estimated_minutes INTEGER NOT NULL CHECK (estimated_minutes > 0),
      lesson_type VARCHAR(20) NOT NULL DEFAULT 'quiz',
      quiz_time_limit_minutes INTEGER CHECK (quiz_time_limit_minutes IS NULL OR quiz_time_limit_minutes > 0),
      questions_snapshot JSONB NOT NULL,
      total_points INTEGER NOT NULL CHECK (total_points > 0),
      UNIQUE (competition_id, position)
    );

    CREATE TABLE IF NOT EXISTS competition_registrations (
      competition_id INTEGER NOT NULL REFERENCES competitions(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      joined_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      started_at TIMESTAMPTZ,
      completed_at TIMESTAMPTZ,
      PRIMARY KEY (competition_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS competition_quiz_sessions (
      competition_quiz_id INTEGER NOT NULL REFERENCES competition_quizzes(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (competition_quiz_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS competition_attempts (
      id SERIAL PRIMARY KEY,
      competition_quiz_id INTEGER NOT NULL REFERENCES competition_quizzes(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      answers JSONB NOT NULL,
      score INTEGER NOT NULL CHECK (score >= 0),
      total_points INTEGER NOT NULL CHECK (total_points > 0),
      percentage NUMERIC(5,2) NOT NULL CHECK (percentage >= 0 AND percentage <= 100),
      grade VARCHAR(20) NOT NULL,
      duration_seconds INTEGER NOT NULL CHECK (duration_seconds > 0),
      completed_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (competition_quiz_id, user_id)
    );

    CREATE INDEX IF NOT EXISTS idx_competitions_window
      ON competitions(available_from, available_until);
    CREATE INDEX IF NOT EXISTS idx_competitions_creator
      ON competitions(created_by_user_id);
    CREATE INDEX IF NOT EXISTS idx_competition_quizzes_competition
      ON competition_quizzes(competition_id, position);
    CREATE INDEX IF NOT EXISTS idx_competition_registrations_user
      ON competition_registrations(user_id, competition_id);
    CREATE INDEX IF NOT EXISTS idx_competition_attempts_user
      ON competition_attempts(user_id, competition_quiz_id);

    ALTER TABLE competitions
      ADD COLUMN IF NOT EXISTS winner_achievement_id INTEGER REFERENCES achievements(id) ON DELETE SET NULL;
  `);


  // Create direct messages and broadcast notification records
  await pool.query(`
    CREATE TABLE IF NOT EXISTS direct_messages (
      id SERIAL PRIMARY KEY,
      sender_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      recipient_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      read_at TIMESTAMPTZ,
      CHECK (sender_user_id <> recipient_user_id),
      CHECK (char_length(body) BETWEEN 1 AND 4000)
    );

    CREATE INDEX IF NOT EXISTS idx_direct_messages_recipient_unread
      ON direct_messages(recipient_user_id, read_at, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_direct_messages_pair
      ON direct_messages(sender_user_id, recipient_user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS broadcast_notifications (
      id SERIAL PRIMARY KEY,
      teacher_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title VARCHAR(160) NOT NULL,
      body TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CHECK (char_length(body) BETWEEN 1 AND 4000)
    );

    CREATE TABLE IF NOT EXISTS broadcast_notification_recipients (
      notification_id INTEGER NOT NULL REFERENCES broadcast_notifications(id) ON DELETE CASCADE,
      student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      read_at TIMESTAMPTZ,
      PRIMARY KEY (notification_id, student_user_id)
    );

    CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_student
      ON broadcast_notification_recipients(student_user_id, read_at, notification_id);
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

  // Backfill achievements for existing users after supporting tables are initialized
  try {
    const users = await pool.query(`SELECT id FROM users`);
    for (const user of users.rows) {
      await syncAutomaticAchievements(pool, Number(user.id));
    }
  } catch (error) {
    console.error('Achievement backfill failed; continuing startup:', error);
  }
}
