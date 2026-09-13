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
      experience_points INTEGER NOT NULL DEFAULT 0 CHECK (experience_points >= 0),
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
      UNIQUE (lesson_id, user_id, attempt_number)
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
      experience_points INTEGER NOT NULL DEFAULT 1 CHECK (experience_points > 0),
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
    ALTER TABLE lesson_attempts
    ADD COLUMN IF NOT EXISTS duration_seconds INTEGER;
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
