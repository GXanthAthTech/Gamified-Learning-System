import { Response, Router } from 'express';
import { pool } from '../db';
import { authenticate, AuthenticatedRequest } from '../middleware/authenticate';

const router = Router();

type TrackQuestion = {
  prompt: string;
  options: string[];
  correctAnswer: number;
  points?: number;
  explanation?: string | null;
};

router.use(authenticate);

// List available difficulty tracks and enrollment status
router.get('/', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const result = await pool.query(
      `SELECT
         dt.code,
         dt.name,
         dt.description,
         dt.sort_order,
         ude.enrolled_at,
         COALESCE(
           json_agg(
             json_build_object(
               'templateCode', dlt.template_code,
               'title', dlt.title,
               'description', dlt.description,
               'estimatedMinutes', dlt.estimated_minutes,
               'maxAttempts', dlt.max_attempts,
               'questionCount', jsonb_array_length(dlt.questions)
             ) ORDER BY dlt.sort_order
           ) FILTER (WHERE dlt.id IS NOT NULL),
           '[]'::json
         ) AS lessons
       FROM difficulty_tracks dt
       LEFT JOIN difficulty_lesson_templates dlt
         ON dlt.track_code = dt.code AND dlt.active = TRUE
       LEFT JOIN user_difficulty_enrollments ude
         ON ude.track_code = dt.code AND ude.user_id = $1
       WHERE dt.active = TRUE
       GROUP BY dt.code, dt.name, dt.description, dt.sort_order, ude.enrolled_at
       ORDER BY dt.sort_order`,
      [req.user!.id]
    );

    return res.json({
      tracks: result.rows.map((row) => ({
        code: row.code,
        name: row.name,
        description: row.description,
        sortOrder: row.sort_order,
        enrolled: Boolean(row.enrolled_at),
        enrolledAt: row.enrolled_at,
        lessons: row.lessons
      }))
    });
  } catch (error) {
    console.error('List difficulty tracks error:', error);
    return res.status(500).json({ message: 'Difficulty tracks could not be loaded.' });
  }
});

// Enroll student in selected difficulty track
router.post('/:code/enroll', async (req: AuthenticatedRequest, res: Response) => {
  const code = String(req.params.code || '').trim().toLowerCase();
  if (!['easy', 'medium', 'hard'].includes(code)) {
    return res.status(400).json({ message: 'Unknown difficulty track.' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const userResult = await client.query(
      'SELECT account_type FROM users WHERE id = $1 FOR UPDATE',
      [req.user!.id]
    );
    if (userResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'User account not found.' });
    }
    if (userResult.rows[0].account_type !== 'student') {
      await client.query('ROLLBACK');
      return res.status(403).json({ message: 'Difficulty-track enrollment is available to student accounts.' });
    }

    const trackResult = await client.query(
      `SELECT code, name, description
       FROM difficulty_tracks
       WHERE code = $1 AND active = TRUE
       FOR SHARE`,
      [code]
    );
    if (trackResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Difficulty track not found.' });
    }

    const enrollmentResult = await client.query(
      `INSERT INTO user_difficulty_enrollments (user_id, track_code)
       VALUES ($1, $2)
       ON CONFLICT (user_id, track_code) DO NOTHING
       RETURNING enrolled_at`,
      [req.user!.id, code]
    );

    const templateResult = await client.query(
      `SELECT template_code, title, description, estimated_minutes, max_attempts,
              lesson_type, content, time_limit_minutes, questions
       FROM difficulty_lesson_templates
       WHERE track_code = $1 AND active = TRUE
       ORDER BY sort_order`,
      [code]
    );

    let lessonsAdded = 0;
    for (const template of templateResult.rows) {
      const lessonResult = await client.query(
        `INSERT INTO lessons
          (owner_user_id, title, description, estimated_minutes, max_attempts,
           lesson_type, content, time_limit_minutes, difficulty_track_code, difficulty_template_code)
         SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10
         WHERE NOT EXISTS (
           SELECT 1 FROM lessons
           WHERE owner_user_id = $1 AND difficulty_template_code = $10
         )
         RETURNING id`,
        [
          req.user!.id,
          template.title,
          template.description,
          template.estimated_minutes,
          template.max_attempts,
          template.lesson_type,
          template.content,
          template.time_limit_minutes,
          code,
          template.template_code
        ]
      );

      if (lessonResult.rows.length === 0) continue;
      lessonsAdded += 1;
      const lessonId = lessonResult.rows[0].id;
      const questions = template.questions as TrackQuestion[];

      for (let questionIndex = 0; questionIndex < questions.length; questionIndex += 1) {
        const question = questions[questionIndex];
        const questionResult = await client.query(
          `INSERT INTO lesson_questions
            (lesson_id, position, prompt, correct_answer_index, points, explanation)
           VALUES ($1,$2,$3,$4,$5,$6)
           RETURNING id`,
          [
            lessonId,
            questionIndex,
            question.prompt,
            question.correctAnswer,
            question.points ?? 1,
            question.explanation ?? null
          ]
        );

        for (let optionIndex = 0; optionIndex < question.options.length; optionIndex += 1) {
          await client.query(
            `INSERT INTO question_options (question_id, position, option_text)
             VALUES ($1,$2,$3)`,
            [questionResult.rows[0].id, optionIndex, question.options[optionIndex]]
          );
        }
      }
    }

    const enrollment = await client.query(
      `SELECT enrolled_at
       FROM user_difficulty_enrollments
       WHERE user_id = $1 AND track_code = $2`,
      [req.user!.id, code]
    );

    await client.query('COMMIT');
    const newlyEnrolled = enrollmentResult.rows.length > 0;
    return res.status(newlyEnrolled ? 201 : 200).json({
      message: newlyEnrolled
        ? `${trackResult.rows[0].name} track enrolled. ${lessonsAdded} lessons were added to My Lessons.`
        : `You are already enrolled in the ${trackResult.rows[0].name} track.`,
      track: {
        code,
        name: trackResult.rows[0].name,
        enrolled: true,
        enrolledAt: enrollment.rows[0]?.enrolled_at ?? null
      },
      lessonsAdded
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Enroll difficulty track error:', error);
    return res.status(500).json({ message: 'The difficulty track could not be enrolled.' });
  } finally {
    client.release();
  }
});

export default router;
