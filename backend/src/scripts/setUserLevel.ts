import { pool } from '../db';
import { initDb } from '../initDb';

// Calculate XP needed for target level
function experienceForLevel(level: number): number {
  return (level * (level + 1)) / 2;
}

// Run script using command-line parameters
async function main(): Promise<void> {
  const [identifier, rawLevel] = process.argv.slice(2);
  const level = Number(rawLevel);

  if (!identifier || !Number.isInteger(level) || level < 0) {
    throw new Error('Usage: npm run user:set-level -- <email-or-friend-code> <level>');
  }

  await initDb();
  const experiencePoints = experienceForLevel(level);
  const result = await pool.query(
    `UPDATE users
     SET experience_points = $1
     WHERE LOWER(email) = LOWER($2) OR friend_code::text = $2
     RETURNING display_name, email, friend_code, experience_points`,
    [experiencePoints, identifier.trim()]
  );

  if (result.rows.length === 0) {
    throw new Error(`No user found for "${identifier}".`);
  }

  const user = result.rows[0];

  if (level >= 5) {
    await pool.query(
      `INSERT INTO user_achievements (user_id, achievement_id)
       SELECT u.id, a.id
       FROM users u
       CROSS JOIN achievements a
       WHERE (LOWER(u.email) = LOWER($1) OR u.friend_code::text = $1)
         AND a.code = 'LEVEL_5'
       ON CONFLICT DO NOTHING`,
      [identifier.trim()]
    );
  }

  console.log(`Updated ${user.display_name} (${user.email}, ${user.friend_code}) to level ${level} with ${user.experience_points} XP.`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
