import { Response, Router } from 'express';
import { pool } from '../db';
import { authenticate, AuthenticatedRequest } from '../middleware/authenticate';
import { ensurePowerupRows } from '../powerupUtils';
import { syncAutomaticAchievements } from '../achievementUtils';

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

type AttemptInput = { answers?: number[]; durationSeconds?: number };
type LessonStatus = 'active' | 'archived';

// Check lesson fields and question structure before saving
function validateLesson(input: LessonInput): string[] {
  const errors: string[] = [];
  const title = input.title?.trim();
  if (!title) errors.push('Lesson title is required.');
  if (title && title.length > 160) errors.push('Lesson title must be 160 characters or fewer.');
  if (input.description && input.description.length > 2000) errors.push('Lesson description must be 2,000 characters or fewer.');
  if (!Number.isInteger(input.estimatedMinutes) || Number(input.estimatedMinutes) < 1) errors.push('estimatedMinutes must be a whole number greater than zero.');
  if (!Number.isInteger(input.maxAttempts) || Number(input.maxAttempts) < 1 || Number(input.maxAttempts) > 20) errors.push('maxAttempts must be a whole number between 1 and 20.');
  if (input.lessonType !== undefined && !['quiz', 'guided'].includes(input.lessonType)) errors.push('lessonType must be quiz or guided.');
  if (input.content && input.content.length > 12000) errors.push('Lesson content must be 12,000 characters or fewer.');
  if (input.lessonType === 'guided' && !input.content?.trim()) errors.push('Guided lessons must include teaching content.');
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

// Convert quiz percentage to letter grade
function gradeFor(percentage: number): string {
  if (percentage >= 70) return 'A';
  if (percentage >= 60) return 'B';
  if (percentage >= 50) return 'C';
  if (percentage >= 40) return 'D';
  return 'F';
}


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

router.use(authenticate);

// Collect current student lesson activity and progress summary
router.get('/dashboard-summary', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const result = await pool.query(
      `WITH accessible_lessons AS (
         SELECT l.id
         FROM lessons l
         WHERE l.status = 'active'
           AND (
             l.owner_user_id = $1
             OR EXISTS (
               SELECT 1
               FROM student_lesson_assignments sla
               WHERE sla.student_user_id = $1 AND sla.lesson_id = l.id
             )
           )
       ), best_attempts AS (
         SELECT DISTINCT ON (lesson_id) lesson_id, score, total_points, percentage, grade
         FROM lesson_attempts
         WHERE user_id = $1 AND is_disregarded = FALSE AND lesson_id IN (SELECT id FROM accessible_lessons)
         ORDER BY lesson_id, score DESC, completed_at DESC
       )
       SELECT
         (SELECT COUNT(*)::int FROM accessible_lessons) AS total_lessons,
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

// List lessons visible to current user
router.get('/', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const result = await pool.query(
      `SELECT l.id, l.title, l.description, l.estimated_minutes, l.max_attempts, l.status, l.lesson_type, l.content, l.time_limit_minutes, l.difficulty_track_code, l.created_at, l.updated_at,
              EXISTS (
                SELECT 1 FROM student_lesson_assignments sla
                WHERE sla.student_user_id = $1 AND sla.lesson_id = l.id
              ) AS assigned_by_teacher,
              (SELECT COUNT(*)::int FROM lesson_questions q WHERE q.lesson_id = l.id) AS question_count,
              COUNT(a.id)::int AS attempts_used,
              MAX(a.score)::int AS best_score,
              MAX(a.total_points)::int AS total_points,
              MAX(a.percentage)::float AS best_percentage
       FROM lessons l
       LEFT JOIN lesson_attempts a ON a.lesson_id = l.id AND a.user_id = $1 AND a.is_disregarded = FALSE
       WHERE l.owner_user_id = $1
          OR (
            l.status = 'active'
            AND EXISTS (
              SELECT 1 FROM student_lesson_assignments sla
              WHERE sla.student_user_id = $1 AND sla.lesson_id = l.id
            )
          )
       GROUP BY l.id
       ORDER BY l.created_at DESC, l.id DESC`,
      [req.user!.id]
    );
    return res.json({ lessons: result.rows.map((row) => ({
      id: row.id, title: row.title, description: row.description,
      estimatedMinutes: row.estimated_minutes, maxAttempts: row.max_attempts, status: row.status,
      lessonType: row.lesson_type || 'quiz', content: row.content || '', timeLimitMinutes: row.time_limit_minutes, difficultyTrackCode: row.difficulty_track_code, assignedByTeacher: Boolean(row.assigned_by_teacher), questionCount: row.question_count,
      attemptsUsed: row.attempts_used, attemptsRemaining: Math.max(0, row.max_attempts - row.attempts_used),
      bestScore: row.best_score, totalPoints: row.total_points, bestPercentage: row.best_percentage,
      createdAt: row.created_at, updatedAt: row.updated_at
    })) });
  } catch (error) {
    console.error('List lessons error:', error);
    return res.status(500).json({ message: 'Lessons could not be loaded.' });
  }
});

// Load lesson content, questions and previous attempts
router.get('/:id', async (req: AuthenticatedRequest, res: Response) => {
  const lessonId = Number(req.params.id);
  if (!Number.isInteger(lessonId)) return res.status(400).json({ message: 'Invalid lesson id.' });
  try {
    const lessonResult = await pool.query(
      `SELECT l.id, l.title, l.description, l.estimated_minutes, l.max_attempts, l.status, l.lesson_type, l.content, l.time_limit_minutes, l.difficulty_track_code, l.created_at, l.updated_at,
              EXISTS (
                SELECT 1 FROM student_lesson_assignments sla
                WHERE sla.student_user_id = $2 AND sla.lesson_id = l.id
              ) AS assigned_by_teacher,
              (SELECT COUNT(*)::int FROM lesson_questions q WHERE q.lesson_id = l.id) AS question_count,
              COUNT(a.id)::int AS attempts_used,
              MAX(a.score)::int AS best_score,
              MAX(a.percentage)::float AS best_percentage
       FROM lessons l
       LEFT JOIN lesson_attempts a ON a.lesson_id = l.id AND a.user_id = $2 AND a.is_disregarded = FALSE
       WHERE l.id = $1
         AND (
           l.owner_user_id = $2
           OR (
             l.status = 'active'
             AND EXISTS (
               SELECT 1 FROM student_lesson_assignments sla
               WHERE sla.student_user_id = $2 AND sla.lesson_id = l.id
             )
           )
         )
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
      estimatedMinutes: lesson.estimated_minutes, maxAttempts: lesson.max_attempts, status: lesson.status,
      lessonType: lesson.lesson_type || 'quiz', content: lesson.content || '', timeLimitMinutes: lesson.time_limit_minutes, difficultyTrackCode: lesson.difficulty_track_code, assignedByTeacher: Boolean(lesson.assigned_by_teacher), questionCount: questionsResult.rows.length === 0 ? 0 : questionMap.size,
      attemptsUsed: lesson.attempts_used, attemptsRemaining: Math.max(0, lesson.max_attempts - lesson.attempts_used),
      bestScore: lesson.best_score, bestPercentage: lesson.best_percentage,
      createdAt: lesson.created_at, updatedAt: lesson.updated_at, questions: Array.from(questionMap.values())
    }});
  } catch (error) {
    console.error('Read lesson error:', error);
    return res.status(500).json({ message: 'Lesson could not be loaded.' });
  }
});


// Update lesson availability after checking ownership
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
       WHERE id = $2 AND owner_user_id = $3 AND difficulty_template_code IS NULL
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

// Remove owned lesson and related records
router.delete('/:id', async (req: AuthenticatedRequest, res: Response) => {
  const lessonId = Number(req.params.id);

  if (!Number.isInteger(lessonId)) {
    return res.status(400).json({ message: 'Invalid lesson id.' });
  }

  try {
    const result = await pool.query(
      'DELETE FROM lessons WHERE id = $1 AND owner_user_id = $2 AND difficulty_template_code IS NULL RETURNING id',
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

// Grade submission, save attempt and update student rewards atomically
router.post('/:id/attempts', async (req: AuthenticatedRequest, res: Response) => {
  const lessonId = Number(req.params.id);
  const input = req.body as AttemptInput;
  if (!Number.isInteger(lessonId)) return res.status(400).json({ message: 'Invalid lesson id.' });
  if (!Array.isArray(input.answers) || input.answers.some((answer) => !Number.isInteger(answer))) return res.status(400).json({ message: 'A valid answer is required for every question.' });
  if (!Number.isInteger(input.durationSeconds) || Number(input.durationSeconds) < 1 || Number(input.durationSeconds) > 86400) return res.status(400).json({ message: 'A valid lesson completion time is required.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const userId = req.user!.id;
    const lessonResult = await client.query(
      `SELECT l.id, l.max_attempts
       FROM lessons l
       WHERE l.id = $1
         AND (
           l.owner_user_id = $2
           OR (
             l.status = 'active'
             AND EXISTS (
               SELECT 1 FROM student_lesson_assignments sla
               WHERE sla.student_user_id = $2 AND sla.lesson_id = l.id
             )
           )
         )
       FOR UPDATE`,
      [lessonId, userId]
    );
    if (lessonResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Lesson not found.' });
    }

    const questionsResult = await client.query(
      'SELECT position, correct_answer_index, points FROM lesson_questions WHERE lesson_id = $1 ORDER BY position',
      [lessonId]
    );
    if (input.answers.length !== questionsResult.rows.length) {
      await client.query('ROLLBACK');
      return res.status(400).json({ message: 'Please answer every question before submitting.' });
    }

    const attemptsResult = await client.query(
      `SELECT COUNT(*)::int AS count
       FROM lesson_attempts
       WHERE lesson_id = $1 AND user_id = $2 AND is_disregarded = FALSE`,
      [lessonId, userId]
    );
    const attemptsUsed = Number(attemptsResult.rows[0].count);
    const maxAttempts = Number(lessonResult.rows[0].max_attempts);
    if (attemptsUsed >= maxAttempts) {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: 'No attempts remain for this lesson.' });
    }

    let score = 0;
    let totalPoints = 0;
    questionsResult.rows.forEach((question, index) => {
      totalPoints += Number(question.points);
      if (input.answers![index] === question.correct_answer_index) score += Number(question.points);
    });
    const percentage = Number(((score / totalPoints) * 100).toFixed(2));
    const grade = gradeFor(percentage);
    const attemptNumber = attemptsUsed + 1;

    await ensurePowerupRows(client, userId);
    const powerupStateResult = await client.query(
      `SELECT shield_active, active_multiplier::float, multiplier_lessons_remaining
       FROM user_powerup_state
       WHERE user_id = $1
       FOR UPDATE`,
      [userId]
    );
    const powerupState = powerupStateResult.rows[0];
    const userProgressResult = await client.query(
      `SELECT experience_points::float, current_streak, longest_streak, last_lesson_date
       FROM users WHERE id = $1 FOR UPDATE`,
      [userId]
    );
    const userProgress = userProgressResult.rows[0];

    // Shield remains armed on perfect scores and excludes next non-perfect attempt from progression
    const shieldProtected = Boolean(powerupState.shield_active) && percentage < 100;
    if (shieldProtected) {
      const saved = await client.query(
        `INSERT INTO lesson_attempts
          (lesson_id, user_id, attempt_number, answers, score, total_points, percentage, grade,
           duration_seconds, is_disregarded, disregarded_reason, experience_awarded, xp_multiplier)
         VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9,TRUE,'shield',0,1)
         RETURNING id, attempt_number, score, total_points, percentage::float, grade, completed_at, duration_seconds`,
        [lessonId, userId, attemptNumber, JSON.stringify(input.answers), score, totalPoints, percentage, grade, input.durationSeconds]
      );
      await client.query(
        `UPDATE user_powerup_state
         SET shield_active = FALSE, updated_at = CURRENT_TIMESTAMP
         WHERE user_id = $1`,
        [userId]
      );
      await client.query('COMMIT');
      const row = saved.rows[0];
      return res.status(201).json({
        message: 'Shield used. This non-perfect result was disregarded and did not consume an attempt.',
        result: {
          id: row.id,
          attemptNumber,
          score: row.score,
          totalPoints: row.total_points,
          percentage: row.percentage,
          grade: row.grade,
          completedAt: row.completed_at,
          durationSeconds: row.duration_seconds,
          attemptsUsed,
          attemptsRemaining: maxAttempts - attemptsUsed,
          passed: percentage >= 40,
          disregarded: true,
          disregardedReason: 'shield',
          shieldProtected: true,
          experienceAwarded: 0,
          xpMultiplierApplied: 1,
          xpMultiplierLessonsRemaining: Number(powerupState.multiplier_lessons_remaining ?? 0),
          progression: progressionFromExperience(Number(userProgress.experience_points)),
          currentStreak: Number(userProgress.current_streak),
          longestStreak: Number(userProgress.longest_streak),
          achievementsAwarded: 0
        }
      });
    }

    const today = new Date().toISOString().slice(0, 10);
    const lastLessonDate = userProgress.last_lesson_date
      ? new Date(userProgress.last_lesson_date).toISOString().slice(0, 10)
      : null;
    const yesterday = new Date();
    yesterday.setUTCDate(yesterday.getUTCDate() - 1);
    const yesterdayString = yesterday.toISOString().slice(0, 10);

    let currentStreak = Number(userProgress.current_streak);
    if (lastLessonDate !== today) {
      currentStreak = lastLessonDate === yesterdayString ? currentStreak + 1 : 1;
    }
    const longestStreak = Math.max(Number(userProgress.longest_streak), currentStreak);

    let experienceAwarded = 0;
    let xpMultiplierApplied = 1;
    let xpMultiplierLessonsRemaining = Number(powerupState.multiplier_lessons_remaining ?? 0);
    if (percentage >= 40) {
      const activeMultiplier = powerupState.active_multiplier == null ? 1 : Number(powerupState.active_multiplier);
      const potentialAward = Number(activeMultiplier.toFixed(2));
      const xpAward = await client.query(
        `INSERT INTO lesson_experience_awards (user_id, lesson_id, experience_points)
         VALUES ($1, $2, $3)
         ON CONFLICT (user_id, lesson_id) DO NOTHING
         RETURNING experience_points::float`,
        [userId, lessonId, potentialAward]
      );
      if (xpAward.rows.length) {
        experienceAwarded = Number(xpAward.rows[0].experience_points);
        xpMultiplierApplied = activeMultiplier;
        if (activeMultiplier > 1 && xpMultiplierLessonsRemaining > 0) {
          xpMultiplierLessonsRemaining = Math.max(0, xpMultiplierLessonsRemaining - 1);
          await client.query(
            `UPDATE user_powerup_state
             SET active_multiplier = CASE WHEN $1 = 0 THEN NULL ELSE active_multiplier END,
                 multiplier_lessons_remaining = $1,
                 updated_at = CURRENT_TIMESTAMP
             WHERE user_id = $2`,
            [xpMultiplierLessonsRemaining, userId]
          );
        }
      }
    }

    const newExperiencePoints = Number((Number(userProgress.experience_points) + experienceAwarded).toFixed(2));
    await client.query(
      `UPDATE users
       SET experience_points = $1, current_streak = $2, longest_streak = $3, last_lesson_date = CURRENT_DATE
       WHERE id = $4`,
      [newExperiencePoints, currentStreak, longestStreak, userId]
    );

    const saved = await client.query(
      `INSERT INTO lesson_attempts
        (lesson_id, user_id, attempt_number, answers, score, total_points, percentage, grade,
         duration_seconds, is_disregarded, experience_awarded, xp_multiplier)
       VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9,FALSE,$10,$11)
       RETURNING id, attempt_number, score, total_points, percentage::float, grade, completed_at, duration_seconds`,
      [lessonId, userId, attemptNumber, JSON.stringify(input.answers), score, totalPoints, percentage, grade,
        input.durationSeconds, experienceAwarded, xpMultiplierApplied]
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
      [userId, achievementCodes]
    );
    const milestoneAchievementsAwarded = await syncAutomaticAchievements(client, userId);

    await client.query('COMMIT');
    const row = saved.rows[0];
    return res.status(201).json({
      message: 'Lesson result saved.',
      result: {
        id: row.id,
        attemptNumber: row.attempt_number,
        score: row.score,
        totalPoints: row.total_points,
        percentage: row.percentage,
        grade: row.grade,
        completedAt: row.completed_at,
        durationSeconds: row.duration_seconds,
        attemptsUsed: attemptNumber,
        attemptsRemaining: maxAttempts - attemptNumber,
        passed: percentage >= 40,
        disregarded: false,
        disregardedReason: null,
        shieldProtected: false,
        experienceAwarded,
        xpMultiplierApplied,
        xpMultiplierLessonsRemaining,
        progression: progressionFromExperience(newExperiencePoints),
        currentStreak,
        longestStreak,
        achievementsAwarded: (awardedAchievements.rowCount ?? 0) + milestoneAchievementsAwarded
      }
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Save attempt error:', error);
    return res.status(500).json({ message: 'The lesson result could not be saved.' });
  } finally {
    client.release();
  }
});

// Validate and create lesson with questions and options
router.post('/', async (req: AuthenticatedRequest, res: Response) => {
  const input = req.body as LessonInput;
  const validationErrors = validateLesson(input);
  if (validationErrors.length > 0) return res.status(400).json({ message: 'Lesson file is invalid.', errors: validationErrors });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const lessonResult = await client.query(
      `INSERT INTO lessons (owner_user_id, title, description, estimated_minutes, max_attempts, lesson_type, content, time_limit_minutes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       RETURNING id,title,description,estimated_minutes,max_attempts,status,lesson_type,content,time_limit_minutes,created_at,updated_at`,
      [req.user!.id, input.title!.trim(), input.description?.trim() || '', input.estimatedMinutes, input.maxAttempts, input.lessonType || 'quiz', input.content?.trim() || '', input.timeLimitMinutes ?? null]);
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
      maxAttempts: row.max_attempts, status: row.status, lessonType: row.lesson_type || 'quiz', content: row.content || '',
      timeLimitMinutes: row.time_limit_minutes, difficultyTrackCode: null, questionCount: input.questions!.length, attemptsUsed: 0, attemptsRemaining: row.max_attempts,
      bestScore: null, totalPoints: null, bestPercentage: null, createdAt: row.created_at, updatedAt: row.updated_at
    }});
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Create lesson error:', error);
    return res.status(500).json({ message: 'Lesson could not be uploaded.' });
  } finally { client.release(); }
});

export default router;
