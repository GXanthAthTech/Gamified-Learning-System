import { pool } from '../db';
import { initDb } from '../initDb';

type AccountType = 'student' | 'teacher';

// Run script using command-line parameters
async function main(): Promise<void> {
  const [identifier, rawAccountType] = process.argv.slice(2);
  const accountType = rawAccountType?.toLowerCase() as AccountType | undefined;

  if (!identifier || !accountType || !['student', 'teacher'].includes(accountType)) {
    throw new Error('Usage: npm run user:set-type -- <email-or-friend-code> <student|teacher>');
  }

  await initDb();
  const result = await pool.query(
    `UPDATE users
     SET account_type = $1
     WHERE LOWER(email) = LOWER($2) OR friend_code::text = $2
     RETURNING display_name, email, friend_code, account_type`,
    [accountType, identifier.trim()]
  );

  if (result.rows.length === 0) {
    throw new Error(`No user found for "${identifier}".`);
  }

  const user = result.rows[0];
  console.log(`Updated ${user.display_name} (${user.email}, ${user.friend_code}) to account type ${user.account_type}.`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
