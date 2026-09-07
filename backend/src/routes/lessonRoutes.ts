import { Response, Router } from 'express';
import { pool } from '../db';
import { authenticate, AuthenticatedRequest } from '../middleware/authenticate';

const router = Router();

type QuizQuestionInput = {
  prompt?: string;
  options?: string[];
  correctAnswer?: number;
  points?: number;
  explanation?: string;
};

type LessonInput = {
  title?: string;
  description?: string;
  estimatedMinutes?: number;
  maxAttempts?: number;
  lessonType?: 'quiz' | 'guided';
  content?: string;
  timeLimitMinutes?: number | null;
  questions?: QuizQuestionInput[];
};

type AttemptInput = { answers?: number[]; sessionId?: number };
type LessonStatus = 'active' | 'archived';

function validateLesson(input: LessonInput): string[] {
  const errors: string[] = [];
  const title = input.title?.trim();
  if (!title) errors.push('Lesson title is required.');
  if (title && title.length > 160) errors.push('Lesson title must be 160 characters or fewer.');
  if (input.description && input.description.length > 2000) errors.push('Lesson description must be 2,000 characters or fewer.');
  if (!Number.isInteger(input.estimatedMinutes) || Number(input.estimatedMinutes) < 1) errors.push('estimatedMinutes must be a whole number greater than zero.');
  if (!Number.isInteger(input.maxAttempts) || Number(input.maxAttempts) < 1 || Number(input.maxAttempts) > 20) errors.push('maxAttempts must be a whole number between 1 and 20.');
  const lessonType = input.lessonType ?? 'quiz';
  if (!['quiz', 'guided'].includes(lessonType)) errors.push('lessonType must be quiz or guided.');
  if (lessonType === 'guided' && !input.content?.trim()) errors.push('Guided lessons must include teaching content.');
  if (input.content && input.content.length > 12000) errors.push('Lesson content must be 12,000 characters or fewer.');
  if (input.timeLimitMinutes !== undefined && input.timeLimitMinutes !== null && (!Number.isInteger(input.timeLimitMinutes) || Number(input.timeLimitMinutes) < 1 || Number(input.timeLimitMinutes) > 180)) errors.push('timeLimitMinutes must be a whole number between 1 and 180.');
  if (!Array.isArray(input.questions) || input.questions.length === 0) {
    errors.push('At least one quiz question is required.');
    return errors;
  }
  input.questions.forEach((question, index) => {
    const label = `Question ${index + 1}`;
    if (!question.prompt?.trim()) errors.push(`${label} must include a prompt.`);
    if (!Array.isArray(question.options) || question.options.length < 2) errors.push(`${label} must include at least two answer options.`);
    else if (question.options.some((option) => typeof option !== 'string' || !option.trim())) errors.push(`${label} contains an empty answer option.`);
    if (!Number.isInteger(question.correctAnswer) || question.correctAnswer! < 0 || question.correctAnswer! >= (question.options?.length || 0)) errors.push(`${label} correctAnswer must be the zero-based index of an answer option.`);
    if (!Number.isInteger(question.points) || question.points! < 1) errors.push(`${label} points must be a whole number greater than zero.`);
  });
  return errors;
}

function gradeFor(percentage: number): string {
  if (percentage >= 70) return 'A';
  if (percentage >= 60) return 'B';
  if (percentage >= 50) return 'C';
  if (percentage >= 40) return 'D';
  return 'F';
}


function levelFromExperience(experiencePoints: number): number {
  return Math.floor((Math.sqrt(8 * experiencePoints + 1) - 1) / 2);
}

function experienceForLevel(level: number): number {
  return (level * (level + 1)) / 2;
}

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

router.use(authenticate);

router.get('/dashboard-summary', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const result = await pool.query(
      `WITH owned_lessons AS (
         SELECT id FROM lessons WHERE owner_user_id = $1 AND status = 'active'
       ), best_attempts AS (
         SELECT DISTINCT ON (lesson_id) lesson_id, score, total_points, percentage, grade
         FROM lesson_attempts
         WHERE user_id = $1 AND lesson_id IN (SELECT id FROM owned_lessons)
         ORDER BY lesson_id, score DESC, completed_at DESC
       )
       SELECT
         (SELECT COUNT(*)::int FROM owned_lessons) AS total_lessons,
         (SELECT COUNT(*)::int FROM best_attempts) AS lessons_completed,
         COALESCE((SELECT SUM(score)::int FROM best_attempts), 0) AS quiz_points,
         COALESCE((SELECT SUM(total_points)::int FROM best_attempts), 0) AS available_points,
         u.experience_points,
         CASE
           WHEN u.last_lesson_date IS NULL OR u.last_lesson_date < CURRENT_DATE - 1 THEN 0
           ELSE u.current_streak
         END AS current_streak,
         u.longest_streak,
         (SELECT COUNT(*)::int FROM user_achievements ua WHERE ua.user_id = u.id) AS achievement_count
       FROM users u
       WHERE u.id = $1`,
      [req.user!.id]
    );
    const row = result.rows[0];
    const overallProgress = row.total_lessons > 0 ? Math.round((row.lessons_completed / row.total_lessons) * 100) : 0;
    return res.json({ summary: {
      totalLessons: row.total_lessons,
      lessonsCompleted: row.lessons_completed,
      quizPoints: row.quiz_points,
      availablePoints: row.available_points,
      overallProgress,
      ...progressionFromExperience(row.experience_points),
      currentStreak: row.current_streak,
      longestStreak: row.longest_streak,
      achievementCount: row.achievement_count
    } });
  } catch (error) {
    console.error('Dashboard summary error:', error);
    return res.status(500).json({ message: 'Dashboard progress could not be loaded.' });
  }
});

router.get('/', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const result = await pool.query(
      `SELECT l.id, l.title, l.description, l.estimated_minutes, l.max_attempts, l.lesson_type, l.content, l.time_limit_minutes, l.status, l.created_at, l.updated_at,
              (SELECT COUNT(*)::int FROM lesson_questions q WHERE q.lesson_id = l.id) AS question_count,
              GREATEST(
                COUNT(a.id)::int,
                (SELECT COUNT(*)::int FROM lesson_attempt_sessions s WHERE s.lesson_id = l.id AND s.user_id = $1)
              ) AS attempts_used,
              MAX(a.score)::int AS best_score,
              MAX(a.total_points)::int AS total_points,
              MAX(a.percentage)::float AS best_percentage
       FROM lessons l
       LEFT JOIN lesson_attempts a ON a.lesson_id = l.id AND a.user_id = $1
       WHERE l.owner_user_id = $1
       GROUP BY l.id
       ORDER BY l.created_at DESC, l.id DESC`,
      [req.user!.id]
    );
    return res.json({ lessons: result.rows.map((row) => ({
      id: row.id, title: row.title, description: row.description,
      estimatedMinutes: row.estimated_minutes, maxAttempts: row.max_attempts, lessonType: row.lesson_type, content: row.content, timeLimitMinutes: row.time_limit_minutes, status: row.status, questionCount: row.question_count,
      attemptsUsed: row.attempts_used, attemptsRemaining: Math.max(0, row.max_attempts - row.attempts_used),
      bestScore: row.best_score, totalPoints: row.total_points, bestPercentage: row.best_percentage,
      createdAt: row.created_at, updatedAt: row.updated_at
    })) });
  } catch (error) {
    console.error('List lessons error:', error);
    return res.status(500).json({ message: 'Lessons could not be loaded.' });
  }
});

router.get('/:id', async (req: AuthenticatedRequest, res: Response) => {
  const lessonId = Number(req.params.id);
  if (!Number.isInteger(lessonId)) return res.status(400).json({ message: 'Invalid lesson id.' });
  try {
    const lessonResult = await pool.query(
      `SELECT l.id, l.title, l.description, l.estimated_minutes, l.max_attempts, l.lesson_type, l.content, l.time_limit_minutes, l.status, l.created_at, l.updated_at,
              (SELECT COUNT(*)::int FROM lesson_questions q WHERE q.lesson_id = l.id) AS question_count,
              GREATEST(
                COUNT(a.id)::int,
                (SELECT COUNT(*)::int FROM lesson_attempt_sessions s WHERE s.lesson_id = l.id AND s.user_id = $2)
              ) AS attempts_used,
              MAX(a.score)::int AS best_score,
              MAX(a.percentage)::float AS best_percentage
       FROM lessons l
       LEFT JOIN lesson_attempts a ON a.lesson_id = l.id AND a.user_id = $2
       WHERE l.id = $1 AND l.owner_user_id = $2
       GROUP BY l.id`, [lessonId, req.user!.id]);
    if (lessonResult.rows.length === 0) return res.status(404).json({ message: 'Lesson not found.' });
    const questionsResult = await pool.query(
      `SELECT q.id, q.position, q.prompt, q.correct_answer_index, q.points, q.explanation,
              o.position AS option_position, o.option_text
       FROM lesson_questions q JOIN question_options o ON o.question_id = q.id
       WHERE q.lesson_id = $1 ORDER BY q.position, o.position`, [lessonId]);
    const questionMap = new Map<number, any>();
    for (const row of questionsResult.rows) {
      if (!questionMap.has(row.id)) questionMap.set(row.id, { id: row.id, position: row.position, prompt: row.prompt, correctAnswer: row.correct_answer_index, points: row.points, explanation: row.explanation, options: [] });
      questionMap.get(row.id).options.push(row.option_text);
    }
    const lesson = lessonResult.rows[0];
    return res.json({ lesson: {
      id: lesson.id, title: lesson.title, description: lesson.description,
      estimatedMinutes: lesson.estimated_minutes, maxAttempts: lesson.max_attempts, lessonType: lesson.lesson_type, content: lesson.content, timeLimitMinutes: lesson.time_limit_minutes, status: lesson.status, questionCount: questionsResult.rows.length === 0 ? 0 : questionMap.size,
      attemptsUsed: lesson.attempts_used, attemptsRemaining: Math.max(0, lesson.max_attempts - lesson.attempts_used),
      bestScore: lesson.best_score, bestPercentage: lesson.best_percentage,
      createdAt: lesson.created_at, updatedAt: lesson.updated_at, questions: Array.from(questionMap.values())
    }});
  } catch (error) {
    console.error('Read lesson error:', error);
    return res.status(500).json({ message: 'Lesson could not be loaded.' });
  }
});


router.patch('/:id/status', async (req: AuthenticatedRequest, res: Response) => {
  const lessonId = Number(req.params.id);
  const status = req.body?.status as LessonStatus;

  if (!Number.isInteger(lessonId)) {
    return res.status(400).json({ message: 'Invalid lesson id.' });
  }

  if (!['active', 'archived'].includes(status)) {
    return res.status(400).json({ message: 'Status must be active or archived.' });
  }

  try {
    const result = await pool.query(
      `UPDATE lessons
       SET status = $1, updated_at = CURRENT_TIMESTAMP
       WHERE id = $2 AND owner_user_id = $3
       RETURNING id, status, updated_at`,
      [status, lessonId, req.user!.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'Lesson not found.' });
    }

    return res.json({
      message: status === 'archived' ? 'Lesson archived.' : 'Lesson restored.',
      lesson: {
        id: result.rows[0].id,
        status: result.rows[0].status,
        updatedAt: result.rows[0].updated_at
      }
    });
  } catch (error) {
    console.error('Update lesson status error:', error);
    return res.status(500).json({ message: 'Lesson status could not be updated.' });
  }
});

router.delete('/:id', async (req: AuthenticatedRequest, res: Response) => {
  const lessonId = Number(req.params.id);

  if (!Number.isInteger(lessonId)) {
    return res.status(400).json({ message: 'Invalid lesson id.' });
  }

  try {
    const result = await pool.query(
      'DELETE FROM lessons WHERE id = $1 AND owner_user_id = $2 RETURNING id',
      [lessonId, req.user!.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'Lesson not found.' });
    }

    return res.json({ message: 'Lesson deleted successfully.' });
  } catch (error) {
    console.error('Delete lesson error:', error);
    return res.status(500).json({ message: 'Lesson could not be deleted.' });
  }
});

router.post('/:id/start', async (req: AuthenticatedRequest, res: Response) => {
  const lessonId = Number(req.params.id);
  if (!Number.isInteger(lessonId)) return res.status(400).json({ message: 'Invalid lesson id.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const lessonResult = await client.query(
      `SELECT id, max_attempts, time_limit_minutes
       FROM lessons
       WHERE id = $1 AND owner_user_id = $2
       FOR UPDATE`,
      [lessonId, req.user!.id]
    );
    if (lessonResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Lesson not found.' });
    }

    const lesson = lessonResult.rows[0];
    if (lesson.time_limit_minutes === null) {
      await client.query('ROLLBACK');
      return res.status(400).json({ message: 'This lesson does not use a timed attempt session.' });
    }

    const existing = await client.query(
      `SELECT id, attempt_number, started_at, expires_at,
              GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (expires_at - CURRENT_TIMESTAMP))))::int AS remaining_seconds
       FROM lesson_attempt_sessions
       WHERE lesson_id = $1 AND user_id = $2 AND completed_at IS NULL AND expires_at > CURRENT_TIMESTAMP
       ORDER BY attempt_number DESC
       LIMIT 1`,
      [lessonId, req.user!.id]
    );
    if (existing.rows.length > 0) {
      await client.query('COMMIT');
      const row = existing.rows[0];
      return res.json({ session: {
        id: row.id,
        attemptNumber: row.attempt_number,
        startedAt: row.started_at,
        expiresAt: row.expires_at,
        remainingSeconds: row.remaining_seconds
      }});
    }

    await client.query(
      `UPDATE lesson_attempt_sessions
       SET completed_at = COALESCE(completed_at, expires_at)
       WHERE lesson_id = $1 AND user_id = $2 AND completed_at IS NULL AND expires_at <= CURRENT_TIMESTAMP`,
      [lessonId, req.user!.id]
    );

    const usedResult = await client.query(
      `SELECT COUNT(*)::int AS count
       FROM lesson_attempt_sessions
       WHERE lesson_id = $1 AND user_id = $2`,
      [lessonId, req.user!.id]
    );
    const attemptsUsed = usedResult.rows[0].count;
    if (attemptsUsed >= lesson.max_attempts) {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: 'No attempts remain for this lesson.' });
    }

    const attemptNumber = attemptsUsed + 1;
    const sessionResult = await client.query(
      `INSERT INTO lesson_attempt_sessions (lesson_id, user_id, attempt_number, expires_at)
       VALUES ($1, $2, $3, CURRENT_TIMESTAMP + ($4 * INTERVAL '1 minute'))
       RETURNING id, attempt_number, started_at, expires_at,
                 GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (expires_at - CURRENT_TIMESTAMP))))::int AS remaining_seconds`,
      [lessonId, req.user!.id, attemptNumber, lesson.time_limit_minutes]
    );
    await client.query('COMMIT');
    const row = sessionResult.rows[0];
    return res.status(201).json({ session: {
      id: row.id,
      attemptNumber: row.attempt_number,
      startedAt: row.started_at,
      expiresAt: row.expires_at,
      remainingSeconds: row.remaining_seconds
    }});
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Start timed attempt error:', error);
    return res.status(500).json({ message: 'The timed attempt could not be started.' });
  } finally {
    client.release();
  }
});

router.post('/:id/attempts', async (req: AuthenticatedRequest, res: Response) => {
  const lessonId = Number(req.params.id);
  const input = req.body as AttemptInput;
  if (!Number.isInteger(lessonId)) return res.status(400).json({ message: 'Invalid lesson id.' });
  if (!Array.isArray(input.answers) || input.answers.some((answer) => !Number.isInteger(answer) || answer < -1)) return res.status(400).json({ message: 'A valid answer is required for every question.' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const lessonResult = await client.query('SELECT id, max_attempts, time_limit_minutes FROM lessons WHERE id = $1 AND owner_user_id = $2 FOR UPDATE', [lessonId, req.user!.id]);
    if (lessonResult.rows.length === 0) { await client.query('ROLLBACK'); return res.status(404).json({ message: 'Lesson not found.' }); }
    const questionsResult = await client.query('SELECT position, correct_answer_index, points FROM lesson_questions WHERE lesson_id = $1 ORDER BY position', [lessonId]);
    if (input.answers.length !== questionsResult.rows.length) { await client.query('ROLLBACK'); return res.status(400).json({ message: 'Please answer every question before submitting.' }); }
    const maxAttempts = lessonResult.rows[0].max_attempts;
    const timeLimitMinutes = lessonResult.rows[0].time_limit_minutes;
    let attemptsUsed = 0;
    let attemptNumber = 0;
    let timedSessionId: number | null = null;

    if (timeLimitMinutes !== null) {
      if (!Number.isInteger(input.sessionId)) { await client.query('ROLLBACK'); return res.status(400).json({ message: 'This timed lesson requires an active attempt session.' }); }
      const sessionResult = await client.query(
        `SELECT id, attempt_number, expires_at, completed_at
         FROM lesson_attempt_sessions
         WHERE id = $1 AND lesson_id = $2 AND user_id = $3
         FOR UPDATE`,
        [input.sessionId, lessonId, req.user!.id]
      );
      if (sessionResult.rows.length === 0 || sessionResult.rows[0].completed_at) { await client.query('ROLLBACK'); return res.status(409).json({ message: 'This timed attempt is no longer active.' }); }
      const expiry = new Date(sessionResult.rows[0].expires_at).getTime();
      if (Date.now() > expiry + 10000) {
        await client.query('UPDATE lesson_attempt_sessions SET completed_at = expires_at WHERE id = $1', [input.sessionId]);
        await client.query('COMMIT');
        return res.status(409).json({ message: 'Time expired. This quiz attempt has been terminated.' });
      }
      timedSessionId = sessionResult.rows[0].id;
      attemptNumber = sessionResult.rows[0].attempt_number;
      attemptsUsed = attemptNumber - 1;
    } else {
      const attemptsResult = await client.query('SELECT COUNT(*)::int AS count FROM lesson_attempts WHERE lesson_id = $1 AND user_id = $2', [lessonId, req.user!.id]);
      attemptsUsed = attemptsResult.rows[0].count;
      if (attemptsUsed >= maxAttempts) { await client.query('ROLLBACK'); return res.status(409).json({ message: 'No attempts remain for this lesson.' }); }
      attemptNumber = attemptsUsed + 1;
    }
    let score = 0;
    let totalPoints = 0;
    questionsResult.rows.forEach((question, index) => {
      totalPoints += question.points;
      if (input.answers![index] === question.correct_answer_index) score += question.points;
    });
    const percentage = Number(((score / totalPoints) * 100).toFixed(2));
    const grade = gradeFor(percentage);
    const saved = await client.query(
      `INSERT INTO lesson_attempts (lesson_id, user_id, attempt_number, answers, score, total_points, percentage, grade)
       VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8)
       RETURNING id, attempt_number, score, total_points, percentage::float, grade, completed_at`,
      [lessonId, req.user!.id, attemptNumber, JSON.stringify(input.answers), score, totalPoints, percentage, grade]);

    if (timedSessionId !== null) {
      await client.query('UPDATE lesson_attempt_sessions SET completed_at = CURRENT_TIMESTAMP WHERE id = $1', [timedSessionId]);
    }

    const userProgressResult = await client.query(
      `SELECT experience_points, current_streak, longest_streak, last_lesson_date
       FROM users WHERE id = $1 FOR UPDATE`,
      [req.user!.id]
    );
    const userProgress = userProgressResult.rows[0];
    const today = new Date().toISOString().slice(0, 10);
    const lastLessonDate = userProgress.last_lesson_date
      ? new Date(userProgress.last_lesson_date).toISOString().slice(0, 10)
      : null;
    const yesterday = new Date();
    yesterday.setUTCDate(yesterday.getUTCDate() - 1);
    const yesterdayString = yesterday.toISOString().slice(0, 10);

    let currentStreak = userProgress.current_streak;
    if (lastLessonDate !== today) {
      currentStreak = lastLessonDate === yesterdayString ? currentStreak + 1 : 1;
    }
    const longestStreak = Math.max(userProgress.longest_streak, currentStreak);

    let experienceAwarded = 0;
    if (percentage >= 40) {
      const xpAward = await client.query(
        `INSERT INTO lesson_experience_awards (user_id, lesson_id, experience_points)
         VALUES ($1, $2, 1)
         ON CONFLICT (user_id, lesson_id) DO NOTHING
         RETURNING experience_points`,
        [req.user!.id, lessonId]
      );
      experienceAwarded = xpAward.rows[0]?.experience_points ?? 0;
    }

    const newExperiencePoints = userProgress.experience_points + experienceAwarded;
    await client.query(
      `UPDATE users
       SET experience_points = $1, current_streak = $2, longest_streak = $3, last_lesson_date = CURRENT_DATE
       WHERE id = $4`,
      [newExperiencePoints, currentStreak, longestStreak, req.user!.id]
    );

    const achievementCodes = ['FIRST_LESSON'];
    if (percentage >= 40) achievementCodes.push('FIRST_PASS');
    if (currentStreak >= 3) achievementCodes.push('STREAK_3');
    if (levelFromExperience(newExperiencePoints) >= 5) achievementCodes.push('LEVEL_5');

    const awardedAchievements = await client.query(
      `INSERT INTO user_achievements (user_id, achievement_id)
       SELECT $1, id FROM achievements WHERE code = ANY($2::text[])
       ON CONFLICT (user_id, achievement_id) DO NOTHING
       RETURNING achievement_id`,
      [req.user!.id, achievementCodes]
    );

    await client.query('COMMIT');
    const row = saved.rows[0];
    return res.status(201).json({ message: 'Lesson result saved.', result: {
      id: row.id, attemptNumber: row.attempt_number, score: row.score, totalPoints: row.total_points,
      percentage: row.percentage, grade: row.grade, completedAt: row.completed_at,
      attemptsUsed: attemptNumber, attemptsRemaining: maxAttempts - attemptNumber,
      passed: percentage >= 40,
      experienceAwarded,
      progression: progressionFromExperience(newExperiencePoints),
      currentStreak,
      longestStreak,
      achievementsAwarded: awardedAchievements.rowCount ?? 0
    }});
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Save attempt error:', error);
    return res.status(500).json({ message: 'The lesson result could not be saved.' });
  } finally { client.release(); }
});

router.post('/', async (req: AuthenticatedRequest, res: Response) => {
  const input = req.body as LessonInput;
  const validationErrors = validateLesson(input);
  if (validationErrors.length > 0) return res.status(400).json({ message: 'Lesson file is invalid.', errors: validationErrors });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const lessonResult = await client.query(
      `INSERT INTO lessons (owner_user_id, title, description, estimated_minutes, max_attempts, lesson_type, content, time_limit_minutes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,title,description,estimated_minutes,max_attempts,lesson_type,content,time_limit_minutes,status,created_at,updated_at`,
      [req.user!.id, input.title!.trim(), input.description?.trim() || '', input.estimatedMinutes, input.maxAttempts, input.lessonType ?? 'quiz', input.content?.trim() || null, input.timeLimitMinutes ?? null]);
    const lessonId = lessonResult.rows[0].id;
    for (let questionIndex = 0; questionIndex < input.questions!.length; questionIndex += 1) {
      const question = input.questions![questionIndex];
      const questionResult = await client.query(
        `INSERT INTO lesson_questions (lesson_id,position,prompt,correct_answer_index,points,explanation)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [lessonId, questionIndex, question.prompt!.trim(), question.correctAnswer, question.points, question.explanation?.trim() || null]);
      for (let optionIndex = 0; optionIndex < question.options!.length; optionIndex += 1) {
        await client.query('INSERT INTO question_options (question_id,position,option_text) VALUES ($1,$2,$3)', [questionResult.rows[0].id, optionIndex, question.options![optionIndex].trim()]);
      }
    }
    await client.query('COMMIT');
    const row = lessonResult.rows[0];
    return res.status(201).json({ message: 'Lesson uploaded successfully.', lesson: {
      id: row.id, title: row.title, description: row.description, estimatedMinutes: row.estimated_minutes,
      maxAttempts: row.max_attempts, lessonType: row.lesson_type, content: row.content, timeLimitMinutes: row.time_limit_minutes, status: row.status, questionCount: input.questions!.length, attemptsUsed: 0, attemptsRemaining: row.max_attempts,
      bestScore: null, totalPoints: null, bestPercentage: null, createdAt: row.created_at, updatedAt: row.updated_at
    }});
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Create lesson error:', error);
    return res.status(500).json({ message: 'Lesson could not be uploaded.' });
  } finally { client.release(); }
});

export default router;
