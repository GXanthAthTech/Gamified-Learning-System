import { pool } from '../db';

const FRIEND_CODE = '10000002';
const DEMO_PREFIX = `[Analytics Demo ${FRIEND_CODE}]`;

type DemoLessonPlan = {
  suffix: string;
  assignedDaysAgo: number;
  attempts: Array<{ daysAgo: number; hoursAgo?: number; percentage: number; durationSeconds: number }>;
};

const lessonPlans: DemoLessonPlan[] = [
  {
    suffix: 'Arithmetic Review',
    assignedDaysAgo: 29,
    attempts: [
      { daysAgo: 28, percentage: 55, durationSeconds: 780 },
      { daysAgo: 26, percentage: 70, durationSeconds: 690 },
      { daysAgo: 23, percentage: 88, durationSeconds: 610 }
    ]
  },
  {
    suffix: 'Fractions Practice',
    assignedDaysAgo: 25,
    attempts: [
      { daysAgo: 24, percentage: 35, durationSeconds: 900 },
      { daysAgo: 22, percentage: 65, durationSeconds: 810 },
      { daysAgo: 19, percentage: 80, durationSeconds: 720 }
    ]
  },
  {
    suffix: 'Percentages Practice',
    assignedDaysAgo: 21,
    attempts: [
      { daysAgo: 20, percentage: 75, durationSeconds: 760 },
      { daysAgo: 18, percentage: 90, durationSeconds: 640 },
      { daysAgo: 16, percentage: 100, durationSeconds: 560 }
    ]
  },
  {
    suffix: 'Negative Numbers Review',
    assignedDaysAgo: 17,
    attempts: [
      { daysAgo: 15, percentage: 45, durationSeconds: 850 },
      { daysAgo: 13, percentage: 62, durationSeconds: 740 },
      { daysAgo: 11, percentage: 78, durationSeconds: 650 }
    ]
  },
  {
    suffix: 'Algebra Practice',
    assignedDaysAgo: 12,
    attempts: [
      { daysAgo: 10, percentage: 68, durationSeconds: 820 },
      { daysAgo: 8, percentage: 85, durationSeconds: 700 },
      { daysAgo: 6, percentage: 95, durationSeconds: 590 }
    ]
  },
  {
    suffix: 'Mixed Skills Challenge',
    assignedDaysAgo: 7,
    attempts: [
      { daysAgo: 5, percentage: 40, durationSeconds: 930 },
      { daysAgo: 4, percentage: 70, durationSeconds: 790 },
      { daysAgo: 2, percentage: 92, durationSeconds: 660 },
      { daysAgo: 0, hoursAgo: 2, percentage: 100, durationSeconds: 540 }
    ]
  }
];

// Generate historical timestamps for demo activity
function timestampDaysAgo(daysAgo: number, hoursAgo = 10): Date {
  const date = new Date();
  date.setUTCSeconds(0, 0);
  date.setTime(date.getTime() - daysAgo * 24 * 60 * 60 * 1000 - hoursAgo * 60 * 60 * 1000);
  return date;
}

// Calculate grade for generated lesson results
function gradeFor(percentage: number): string {
  if (percentage >= 90) return 'A';
  if (percentage >= 80) return 'B';
  if (percentage >= 70) return 'C';
  if (percentage >= 60) return 'D';
  if (percentage >= 40) return 'Pass';
  return 'Fail';
}

// Clear previously generated analytics demo records
async function removeExistingDemo(client: any, userId: number): Promise<number> {
  const xpResult = await client.query(
    `SELECT COALESCE(SUM(la.experience_awarded), 0)::float AS demo_xp
     FROM lesson_attempts la
     JOIN lessons l ON l.id = la.lesson_id
     WHERE la.user_id = $1 AND l.title LIKE $2`,
    [userId, `${DEMO_PREFIX}%`]
  );
  const demoXp = Number(xpResult.rows[0]?.demo_xp || 0);

  await client.query(`DELETE FROM competitions WHERE title LIKE $1`, [`${DEMO_PREFIX}%`]);
  await client.query(`DELETE FROM lessons WHERE title LIKE $1`, [`${DEMO_PREFIX}%`]);

  if (demoXp > 0) {
    await client.query(
      `UPDATE users
       SET experience_points = GREATEST(0, experience_points - $1)
       WHERE id = $2`,
      [demoXp, userId]
    );
  }

  return demoXp;
}

// Populate demo student activity for analytics testing
async function seed(): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const studentResult = await client.query(
      `SELECT id, display_name, friend_code
       FROM users
       WHERE friend_code = $1 AND account_type = 'student'`,
      [FRIEND_CODE]
    );
    if (!studentResult.rows.length) {
      throw new Error(`Student ${FRIEND_CODE} was not found.`);
    }

    const teacherResult = await client.query(
      `SELECT id, display_name
       FROM users
       WHERE account_type = 'teacher'
       ORDER BY id ASC
       LIMIT 1`
    );
    if (!teacherResult.rows.length) {
      throw new Error('At least one teacher account is required to own the demo lessons and competitions.');
    }

    const studentId = Number(studentResult.rows[0].id);
    const teacherId = Number(teacherResult.rows[0].id);
    const removedXp = await removeExistingDemo(client, studentId);

    let awardedXp = 0;
    const lessonIds: number[] = [];

    for (const plan of lessonPlans) {
      const lessonResult = await client.query(
        `INSERT INTO lessons (
           owner_user_id, title, description, estimated_minutes, max_attempts, status,
           lesson_type, content, time_limit_minutes, created_at, updated_at
         )
         VALUES ($1, $2, $3, 15, 5, 'active', 'quiz', '', NULL, $4, $4)
         RETURNING id`,
        [
          teacherId,
          `${DEMO_PREFIX} ${plan.suffix}`,
          'Synthetic lesson created only to populate the teacher learning-analytics demonstration.',
          timestampDaysAgo(plan.assignedDaysAgo, 12)
        ]
      );
      const lessonId = Number(lessonResult.rows[0].id);
      lessonIds.push(lessonId);

      const questionResult = await client.query(
        `INSERT INTO lesson_questions (lesson_id, position, prompt, correct_answer_index, points, explanation)
         VALUES ($1, 0, 'Synthetic analytics demonstration question', 0, 10, 'Synthetic demonstration data.')
         RETURNING id`,
        [lessonId]
      );
      const questionId = Number(questionResult.rows[0].id);
      for (let position = 0; position < 4; position += 1) {
        await client.query(
          `INSERT INTO question_options (question_id, position, option_text)
           VALUES ($1, $2, $3)`,
          [questionId, position, position === 0 ? 'Demo correct answer' : `Demo option ${position + 1}`]
        );
      }

      await client.query(
        `INSERT INTO student_lesson_assignments (student_user_id, lesson_id, assigned_by_user_id, assigned_at)
         VALUES ($1, $2, $3, $4)`,
        [studentId, lessonId, teacherId, timestampDaysAgo(plan.assignedDaysAgo, 11)]
      );

      let passedPreviously = false;
      for (let index = 0; index < plan.attempts.length; index += 1) {
        const attempt = plan.attempts[index];
        const score = Math.round(attempt.percentage / 10);
        const firstPassingAttempt = attempt.percentage >= 40 && !passedPreviously;
        const xp = firstPassingAttempt ? 1 : 0;
        if (attempt.percentage >= 40) passedPreviously = true;
        awardedXp += xp;

        await client.query(
          `INSERT INTO lesson_attempts (
             lesson_id, user_id, attempt_number, answers, score, total_points,
             percentage, grade, completed_at, duration_seconds,
             is_disregarded, disregarded_reason, experience_awarded, xp_multiplier
           )
           VALUES ($1, $2, $3, $4::jsonb, $5, 10, $6, $7, $8, $9, FALSE, NULL, $10, 1)`,
          [
            lessonId,
            studentId,
            index + 1,
            JSON.stringify({ __demoSeed: FRIEND_CODE, selectedAnswers: [attempt.percentage >= 40 ? 0 : 1] }),
            score,
            attempt.percentage,
            gradeFor(attempt.percentage),
            timestampDaysAgo(attempt.daysAgo, attempt.hoursAgo ?? 10),
            attempt.durationSeconds,
            xp
          ]
        );
      }
    }

    // Two completed historical competition registrations with deliberately incomplete quiz series
    // This gives the analytics page participation/submission data without creating synthetic competition wins
    const competitionPlans = [
      { suffix: 'September Skills Sprint', fromDaysAgo: 26, untilDaysAgo: 20, joinedDaysAgo: 25, completedDaysAgo: 20, attemptDaysAgo: [24] },
      { suffix: 'Mixed Maths Cup', fromDaysAgo: 12, untilDaysAgo: 5, joinedDaysAgo: 11, completedDaysAgo: 5, attemptDaysAgo: [10, 8] }
    ];

    for (let competitionIndex = 0; competitionIndex < competitionPlans.length; competitionIndex += 1) {
      const plan = competitionPlans[competitionIndex];
      const competitionResult = await client.query(
        `INSERT INTO competitions (
           created_by_user_id, title, description, available_from, available_until,
           registration_deadline, required_level, max_participants,
           participant_time_limit_minutes, leaderboard_visibility, require_sequence,
           created_at, updated_at
         )
         VALUES ($1, $2, $3, $4, $5, $4, NULL, NULL, 60, 'final', TRUE, $6, $6)
         RETURNING id`,
        [
          teacherId,
          `${DEMO_PREFIX} ${plan.suffix}`,
          'Synthetic finished competition used only to populate learning analytics.',
          timestampDaysAgo(plan.fromDaysAgo, 12),
          timestampDaysAgo(plan.untilDaysAgo, 12),
          timestampDaysAgo(plan.fromDaysAgo + 1, 12)
        ]
      );
      const competitionId = Number(competitionResult.rows[0].id);

      const quizIds: number[] = [];
      for (let quizPosition = 0; quizPosition < 3; quizPosition += 1) {
        const quizResult = await client.query(
          `INSERT INTO competition_quizzes (
             competition_id, source_lesson_id, position, title, description,
             estimated_minutes, lesson_type, quiz_time_limit_minutes,
             questions_snapshot, total_points
           )
           VALUES ($1, $2, $3, $4, 'Synthetic analytics quiz.', 10, 'quiz', 15, $5::jsonb, 20)
           RETURNING id`,
          [
            competitionId,
            lessonIds[(competitionIndex + quizPosition) % lessonIds.length],
            quizPosition,
            `Demo quiz ${quizPosition + 1}`,
            JSON.stringify([{ prompt: 'Synthetic question', options: ['A', 'B', 'C', 'D'], correctAnswerIndex: 0, points: 20 }])
          ]
        );
        quizIds.push(Number(quizResult.rows[0].id));
      }

      await client.query(
        `INSERT INTO competition_registrations (
           competition_id, user_id, joined_at, started_at, completed_at
         )
         VALUES ($1, $2, $3, $4, $5)`,
        [
          competitionId,
          studentId,
          timestampDaysAgo(plan.joinedDaysAgo, 11),
          timestampDaysAgo(plan.joinedDaysAgo, 10),
          timestampDaysAgo(plan.completedDaysAgo, 9)
        ]
      );

      for (let attemptIndex = 0; attemptIndex < plan.attemptDaysAgo.length; attemptIndex += 1) {
        const percentage = competitionIndex === 0 ? 72 : (attemptIndex === 0 ? 82 : 91);
        await client.query(
          `INSERT INTO competition_attempts (
             competition_quiz_id, user_id, answers, score, total_points,
             percentage, grade, duration_seconds, completed_at
           )
           VALUES ($1, $2, $3::jsonb, $4, 20, $5, $6, $7, $8)`,
          [
            quizIds[attemptIndex],
            studentId,
            JSON.stringify({ __demoSeed: FRIEND_CODE, selectedAnswers: [0] }),
            Math.round(percentage / 5),
            percentage,
            gradeFor(percentage),
            720 - attemptIndex * 90,
            timestampDaysAgo(plan.attemptDaysAgo[attemptIndex], 8)
          ]
        );
      }
    }

    if (awardedXp > 0) {
      await client.query(
        `UPDATE users
         SET experience_points = experience_points + $1
         WHERE id = $2`,
        [awardedXp, studentId]
      );
    }

    await client.query('COMMIT');
    console.log(
      `[AnalyticsDemo] Seeded ${lessonPlans.length} lessons, ${lessonPlans.reduce((sum, plan) => sum + plan.attempts.length, 0)} lesson attempts, 2 competition entries and 3 competition quiz attempts for ${studentResult.rows[0].display_name} (${FRIEND_CODE}). Added ${awardedXp} XP${removedXp ? ` after replacing an earlier ${removedXp} XP demo seed` : ''}.`
    );
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

// Remove analytics demo data
async function clear(): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const studentResult = await client.query(
      `SELECT id, display_name FROM users WHERE friend_code = $1 AND account_type = 'student'`,
      [FRIEND_CODE]
    );
    if (!studentResult.rows.length) throw new Error(`Student ${FRIEND_CODE} was not found.`);
    const studentId = Number(studentResult.rows[0].id);
    const removedXp = await removeExistingDemo(client, studentId);
    await client.query('COMMIT');
    console.log(`[AnalyticsDemo] Removed synthetic analytics data for ${studentResult.rows[0].display_name} (${FRIEND_CODE}) and subtracted ${removedXp} seeded XP.`);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

// Run script using command-line parameters
async function main(): Promise<void> {
  try {
    if (process.argv.includes('--clear')) await clear();
    else await seed();
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error('[AnalyticsDemo] Failed:', error);
  process.exitCode = 1;
});
