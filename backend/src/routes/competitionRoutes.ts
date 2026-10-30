import { Response, Router } from 'express';
import { pool } from '../db';
import { authenticate, AuthenticatedRequest } from '../middleware/authenticate';
import { syncAutomaticAchievements } from '../achievementUtils';

const router = Router();
router.use(authenticate);

type LeaderboardVisibility = 'live' | 'final';

type CompetitionCreateInput = {
  title?: string;
  description?: string;
  availableFrom?: string;
  availableUntil?: string;
  registrationDeadline?: string | null;
  requiredLevel?: number | null;
  maxParticipants?: number | null;
  participantTimeLimitMinutes?: number | null;
  leaderboardVisibility?: LeaderboardVisibility;
  requireSequence?: boolean;
  winnerAchievementId?: number | null;
  lessonIds?: number[];
};

type CompetitionAttemptInput = {
  answers?: Array<number | null>;
  durationSeconds?: number;
};

type SnapshotQuestion = {
  id: number;
  position: number;
  prompt: string;
  options: string[];
  correctAnswer: number;
  points: number;
  explanation?: string | null;
};

// Calculate level from total experience using progression curve
function levelFromExperience(experiencePoints: number): number {
  return Math.floor((Math.sqrt(8 * experiencePoints + 1) - 1) / 2);
}

// Convert quiz percentage to letter grade
function gradeFor(percentage: number): string {
  if (percentage >= 70) return 'A';
  if (percentage >= 60) return 'B';
  if (percentage >= 50) return 'C';
  if (percentage >= 40) return 'D';
  return 'F';
}

// Check supplied competition date before scheduling
function validDate(value?: string | null): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

// Determine whether competition is upcoming, active or completed
function competitionStatus(availableFrom: Date | string, availableUntil: Date | string, now = new Date()): 'scheduled' | 'live' | 'ended' {
  const start = new Date(availableFrom);
  const end = new Date(availableUntil);
  if (now < start) return 'scheduled';
  if (now > end) return 'ended';
  return 'live';
}

// Resolve competition deadline used for timed submissions
function effectiveDeadline(competitionEnd: Date | string, startedAt: Date | string | null, limitMinutes: number | null): Date {
  const end = new Date(competitionEnd);
  if (!startedAt || !limitMinutes) return end;
  const personal = new Date(new Date(startedAt).getTime() + limitMinutes * 60_000);
  return personal < end ? personal : end;
}

// Format competition dates consistently in UTC
function formatUtcDateTime(date: Date): string {
  return `${date.toISOString().replace('T', ' ').replace('.000Z', ' UTC')}`;
}

// Prepare announcement shown to eligible students
function competitionNotificationBody(options: {
  title: string;
  availableFrom: Date;
  availableUntil: Date;
  registrationDeadline: Date | null;
  requiredLevel: number | null;
  quizCount: number;
}): string {
  const lines = [
    `A new competition, "${options.title}", is available for you to join.`,
    `Starts: ${formatUtcDateTime(options.availableFrom)}`,
    `Ends: ${formatUtcDateTime(options.availableUntil)}`,
    `Quizzes: ${options.quizCount}`
  ];

  if (options.registrationDeadline) {
    lines.push(`Registration deadline: ${formatUtcDateTime(options.registrationDeadline)}`);
  }
  if (options.requiredLevel != null) {
    lines.push(`Minimum level: ${options.requiredLevel}`);
  }

  lines.push('Open Competitions from the top navigation to view the details and register.');
  return lines.join('\n');
}

// Load account details needed for competition permissions
async function getAccount(userId: number) {
  const result = await pool.query(
    `SELECT account_type, display_name, experience_points::float
     FROM users
     WHERE id = $1`,
    [userId]
  );
  if (!result.rows.length) return null;
  return {
    accountType: String(result.rows[0].account_type),
    displayName: String(result.rows[0].display_name),
    experiencePoints: Number(result.rows[0].experience_points || 0),
    level: levelFromExperience(Number(result.rows[0].experience_points || 0))
  };
}

// Reject requests from accounts without teacher permissions
async function requireTeacher(req: AuthenticatedRequest, res: Response): Promise<boolean> {
  const account = await getAccount(req.user!.id);
  if (!account || account.accountType !== 'teacher') {
    res.status(403).json({ message: 'Teacher access is required.' });
    return false;
  }
  return true;
}

// Load competition configuration and participation details
async function loadCompetitionCore(competitionId: number) {
  const result = await pool.query(
    `SELECT c.*, u.display_name AS teacher_name,
            wa.code AS winner_achievement_code, wa.name AS winner_achievement_name, wa.description AS winner_achievement_description, wa.badge_key AS winner_achievement_badge_key,
            (SELECT COUNT(*)::int FROM competition_quizzes cq WHERE cq.competition_id = c.id) AS quiz_count,
            (SELECT COUNT(*)::int FROM competition_registrations cr WHERE cr.competition_id = c.id) AS participant_count,
            COALESCE((SELECT SUM(cq.total_points)::int FROM competition_quizzes cq WHERE cq.competition_id = c.id), 0) AS possible_points
     FROM competitions c
     JOIN users u ON u.id = c.created_by_user_id
     LEFT JOIN achievements wa ON wa.id = c.winner_achievement_id
     WHERE c.id = $1`,
    [competitionId]
  );
  return result.rows[0] || null;
}

// Build competition response with current user state
function mapCompetitionSummary(row: any, currentUserId: number, currentLevel: number, registered: boolean) {
  const now = new Date();
  const status = competitionStatus(row.available_from, row.available_until, now);
  const registrationDeadline = row.registration_deadline ? new Date(row.registration_deadline) : new Date(row.available_until);
  const registrationOpen = now <= registrationDeadline && now <= new Date(row.available_until);
  const capacityAvailable = row.max_participants == null || Number(row.participant_count) < Number(row.max_participants);
  const levelEligible = row.required_level == null || currentLevel >= Number(row.required_level);

  return {
    id: Number(row.id),
    title: row.title,
    description: row.description,
    teacherName: row.teacher_name,
    createdByUserId: Number(row.created_by_user_id),
    availableFrom: row.available_from,
    availableUntil: row.available_until,
    registrationDeadline: row.registration_deadline,
    requiredLevel: row.required_level == null ? null : Number(row.required_level),
    maxParticipants: row.max_participants == null ? null : Number(row.max_participants),
    participantTimeLimitMinutes: row.participant_time_limit_minutes == null ? null : Number(row.participant_time_limit_minutes),
    leaderboardVisibility: row.leaderboard_visibility as LeaderboardVisibility,
    requireSequence: Boolean(row.require_sequence),
    winnerBadge: row.winner_achievement_id == null ? null : {
      id: Number(row.winner_achievement_id),
      code: row.winner_achievement_code,
      name: row.winner_achievement_name,
      description: row.winner_achievement_description,
      badgeKey: row.winner_achievement_badge_key
    },
    quizCount: Number(row.quiz_count || 0),
    participantCount: Number(row.participant_count || 0),
    possiblePoints: Number(row.possible_points || 0),
    status,
    registered,
    levelEligible,
    registrationOpen,
    capacityAvailable,
    isOwner: Number(row.created_by_user_id) === currentUserId
  };
}

// Calculate competition ranking from submitted quiz results
async function loadLeaderboardRows(competitionId: number) {
  return pool.query(
    `WITH totals AS (
       SELECT competition_id, COUNT(*)::int AS total_quizzes, COALESCE(SUM(total_points), 0)::int AS total_possible
       FROM competition_quizzes
       WHERE competition_id = $1
       GROUP BY competition_id
     ), scores AS (
       SELECT cr.user_id,
              u.display_name,
              u.friend_code,
              cr.joined_at,
              cr.completed_at,
              COUNT(ca.id)::int AS quizzes_completed,
              COALESCE(SUM(ca.score), 0)::int AS score,
              COALESCE(SUM(ca.duration_seconds), 0)::int AS total_duration_seconds,
              MAX(ca.completed_at) AS last_submission_at
       FROM competition_registrations cr
       JOIN users u ON u.id = cr.user_id
       LEFT JOIN competition_quizzes cq ON cq.competition_id = cr.competition_id
       LEFT JOIN competition_attempts ca ON ca.competition_quiz_id = cq.id AND ca.user_id = cr.user_id
       WHERE cr.competition_id = $1
       GROUP BY cr.user_id, u.display_name, u.friend_code, cr.joined_at, cr.completed_at
     )
     SELECT s.*, t.total_quizzes, t.total_possible,
            CASE WHEN t.total_possible > 0 THEN ROUND((100.0 * s.score / t.total_possible)::numeric, 2)::float ELSE 0 END AS percentage,
            (s.quizzes_completed = t.total_quizzes) AS complete
     FROM scores s
     CROSS JOIN totals t
     ORDER BY s.score DESC,
              (s.quizzes_completed = t.total_quizzes) DESC,
              CASE WHEN s.quizzes_completed = t.total_quizzes THEN s.total_duration_seconds ELSE 2147483647 END ASC,
              s.completed_at ASC NULLS LAST,
              s.display_name ASC,
              s.user_id ASC`,
    [competitionId]
  );
}

// Grant winner achievements for finished competitions
async function awardEndedCompetitionAchievements(competitionId: number): Promise<void> {
  const competitionResult = await pool.query(
    `SELECT winner_achievement_id, available_until
     FROM competitions
     WHERE id = $1`,
    [competitionId]
  );
  if (!competitionResult.rows.length) return;
  const competition = competitionResult.rows[0];
  if (new Date() <= new Date(competition.available_until)) return;

  const standings = await loadLeaderboardRows(competitionId);
  if (!standings.rows.length || !Boolean(standings.rows[0].complete)) return;
  const winnerId = Number(standings.rows[0].user_id);

  if (competition.winner_achievement_id != null) {
    await pool.query(
      `INSERT INTO user_achievements (user_id, achievement_id)
       SELECT $1, id
       FROM achievements
       WHERE id = $2 AND competition_selectable = TRUE
       ON CONFLICT (user_id, achievement_id) DO NOTHING`,
      [winnerId, Number(competition.winner_achievement_id)]
    );
  }

  await syncAutomaticAchievements(pool, winnerId);
}

// List competition winner badges for teacher accounts
router.get('/teacher/winner-badges', async (req: AuthenticatedRequest, res: Response) => {
  if (!(await requireTeacher(req, res))) return;

  try {
    const result = await pool.query(
      `SELECT id, code, name, description, badge_key
       FROM achievements
       WHERE competition_selectable = TRUE
       ORDER BY id ASC`
    );
    return res.json({
      badges: result.rows.map((row: any) => ({
        id: Number(row.id),
        code: row.code,
        name: row.name,
        description: row.description,
        badgeKey: row.badge_key
      }))
    });
  } catch (error) {
    console.error('Competition winner badge list error:', error);
    return res.status(500).json({ message: 'Competition winner badges could not be loaded.' });
  }
});

// List available quizzes for competition creation
router.get('/teacher/quizzes', async (req: AuthenticatedRequest, res: Response) => {
  if (!(await requireTeacher(req, res))) return;

  try {
    const result = await pool.query(
      `SELECT l.id, l.title, l.description, l.lesson_type, l.time_limit_minutes,
              COUNT(q.id)::int AS question_count,
              COALESCE(SUM(q.points), 0)::int AS total_points
       FROM lessons l
       JOIN lesson_questions q ON q.lesson_id = l.id
       WHERE l.owner_user_id = $1 AND l.status = 'active'
       GROUP BY l.id
       ORDER BY l.title ASC`,
      [req.user!.id]
    );

    return res.json({
      quizzes: result.rows.map((row: any) => ({
        id: Number(row.id),
        title: row.title,
        description: row.description,
        lessonType: row.lesson_type,
        timeLimitMinutes: row.time_limit_minutes == null ? null : Number(row.time_limit_minutes),
        questionCount: Number(row.question_count),
        totalPoints: Number(row.total_points)
      }))
    });
  } catch (error) {
    console.error('Competition teacher quiz list error:', error);
    return res.status(500).json({ message: 'Available quizzes could not be loaded.' });
  }
});

// List competitions with current availability and participation
router.get('/', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const account = await getAccount(req.user!.id);
    if (!account) return res.status(404).json({ message: 'User account not found.' });

    const result = await pool.query(
      `SELECT c.*, u.display_name AS teacher_name,
              wa.code AS winner_achievement_code, wa.name AS winner_achievement_name, wa.description AS winner_achievement_description, wa.badge_key AS winner_achievement_badge_key,
              (SELECT COUNT(*)::int FROM competition_quizzes cq WHERE cq.competition_id = c.id) AS quiz_count,
              (SELECT COUNT(*)::int FROM competition_registrations cr WHERE cr.competition_id = c.id) AS participant_count,
              COALESCE((SELECT SUM(cq.total_points)::int FROM competition_quizzes cq WHERE cq.competition_id = c.id), 0) AS possible_points,
              EXISTS(SELECT 1 FROM competition_registrations mine WHERE mine.competition_id = c.id AND mine.user_id = $1) AS registered
       FROM competitions c
       JOIN users u ON u.id = c.created_by_user_id
       LEFT JOIN achievements wa ON wa.id = c.winner_achievement_id
       ORDER BY
         CASE
           WHEN CURRENT_TIMESTAMP BETWEEN c.available_from AND c.available_until THEN 0
           WHEN CURRENT_TIMESTAMP < c.available_from THEN 1
           ELSE 2
         END,
         c.available_from ASC,
         c.id DESC`,
      [req.user!.id]
    );

    const endedCompetitions = result.rows.filter((row: any) => new Date() > new Date(row.available_until));
    await Promise.all(endedCompetitions.map((row: any) => awardEndedCompetitionAchievements(Number(row.id))));

    return res.json({
      accountType: account.accountType,
      currentLevel: account.level,
      competitions: result.rows.map((row: any) =>
        mapCompetitionSummary(row, req.user!.id, account.level, Boolean(row.registered))
      )
    });
  } catch (error) {
    console.error('Competition list error:', error);
    return res.status(500).json({ message: 'Competitions could not be loaded.' });
  }
});

// Create competition and notify eligible students
router.post('/', async (req: AuthenticatedRequest, res: Response) => {
  if (!(await requireTeacher(req, res))) return;

  const input = req.body as CompetitionCreateInput;
  const title = input.title?.trim();
  const description = input.description?.trim() || '';
  const availableFrom = validDate(input.availableFrom);
  const availableUntil = validDate(input.availableUntil);
  const registrationDeadline = input.registrationDeadline ? validDate(input.registrationDeadline) : null;
  const requiredLevel = input.requiredLevel == null || input.requiredLevel === ('' as any) ? null : Number(input.requiredLevel);
  const maxParticipants = input.maxParticipants == null || input.maxParticipants === ('' as any) ? null : Number(input.maxParticipants);
  const participantTimeLimitMinutes = input.participantTimeLimitMinutes == null || input.participantTimeLimitMinutes === ('' as any)
    ? null
    : Number(input.participantTimeLimitMinutes);
  const leaderboardVisibility: LeaderboardVisibility = input.leaderboardVisibility === 'final' ? 'final' : 'live';
  const requireSequence = input.requireSequence !== false;
  const winnerAchievementId = input.winnerAchievementId == null || input.winnerAchievementId === ('' as any)
    ? null
    : Number(input.winnerAchievementId);
  const lessonIds = Array.from(new Set((input.lessonIds || []).map(Number).filter(Number.isInteger)));

  if (!title) return res.status(400).json({ message: 'Competition title is required.' });
  if (title.length > 160) return res.status(400).json({ message: 'Competition title must be 160 characters or fewer.' });
  if (description.length > 4000) return res.status(400).json({ message: 'Competition description must be 4,000 characters or fewer.' });
  if (!availableFrom || !availableUntil) return res.status(400).json({ message: 'A valid availability start and end time are required.' });
  if (availableUntil <= availableFrom) return res.status(400).json({ message: 'Competition end time must be after its start time.' });
  if (input.registrationDeadline && !registrationDeadline) return res.status(400).json({ message: 'Registration deadline is invalid.' });
  if (registrationDeadline && registrationDeadline > availableUntil) return res.status(400).json({ message: 'Registration deadline cannot be after the competition ends.' });
  if (requiredLevel != null && (!Number.isInteger(requiredLevel) || requiredLevel < 0 || requiredLevel > 1000)) return res.status(400).json({ message: 'Required level must be a whole number of 0 or greater.' });
  if (maxParticipants != null && (!Number.isInteger(maxParticipants) || maxParticipants < 1 || maxParticipants > 100000)) return res.status(400).json({ message: 'Maximum participants must be a positive whole number.' });
  if (participantTimeLimitMinutes != null && (!Number.isInteger(participantTimeLimitMinutes) || participantTimeLimitMinutes < 1 || participantTimeLimitMinutes > 1440)) return res.status(400).json({ message: 'Participant time limit must be between 1 and 1,440 minutes.' });
  if (winnerAchievementId != null && (!Number.isInteger(winnerAchievementId) || winnerAchievementId < 1)) return res.status(400).json({ message: 'Winner badge selection is invalid.' });
  if (lessonIds.length === 0) return res.status(400).json({ message: 'Select at least one quiz for the competition.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const lessonResult = await client.query(
      `SELECT l.id, l.title, l.description, l.estimated_minutes, l.lesson_type, l.time_limit_minutes
       FROM lessons l
       WHERE l.owner_user_id = $1 AND l.status = 'active' AND l.id = ANY($2::int[])
       ORDER BY array_position($2::int[], l.id)`,
      [req.user!.id, lessonIds]
    );

    if (lessonResult.rows.length !== lessonIds.length) {
      await client.query('ROLLBACK');
      return res.status(400).json({ message: 'One or more selected quizzes are unavailable.' });
    }

    if (winnerAchievementId != null) {
      const badgeResult = await client.query(
        `SELECT id FROM achievements WHERE id = $1 AND competition_selectable = TRUE`,
        [winnerAchievementId]
      );
      if (!badgeResult.rows.length) {
        await client.query('ROLLBACK');
        return res.status(400).json({ message: 'The selected winner badge is not available.' });
      }
    }

    const competitionResult = await client.query(
      `INSERT INTO competitions
        (created_by_user_id, title, description, available_from, available_until, registration_deadline,
         required_level, max_participants, participant_time_limit_minutes, leaderboard_visibility, require_sequence, winner_achievement_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       RETURNING id`,
      [
        req.user!.id,
        title,
        description,
        availableFrom.toISOString(),
        availableUntil.toISOString(),
        registrationDeadline?.toISOString() || null,
        requiredLevel,
        maxParticipants,
        participantTimeLimitMinutes,
        leaderboardVisibility,
        requireSequence,
        winnerAchievementId
      ]
    );
    const competitionId = Number(competitionResult.rows[0].id);

    for (let index = 0; index < lessonResult.rows.length; index += 1) {
      const lesson = lessonResult.rows[index];
      const questionsResult = await client.query(
        `SELECT q.id, q.position, q.prompt, q.correct_answer_index, q.points, q.explanation,
                o.position AS option_position, o.option_text
         FROM lesson_questions q
         JOIN question_options o ON o.question_id = q.id
         WHERE q.lesson_id = $1
         ORDER BY q.position, o.position`,
        [lesson.id]
      );

      const questionMap = new Map<number, SnapshotQuestion>();
      for (const row of questionsResult.rows) {
        if (!questionMap.has(Number(row.id))) {
          questionMap.set(Number(row.id), {
            id: Number(row.id),
            position: Number(row.position),
            prompt: row.prompt,
            correctAnswer: Number(row.correct_answer_index),
            points: Number(row.points),
            explanation: row.explanation,
            options: []
          });
        }
        questionMap.get(Number(row.id))!.options.push(row.option_text);
      }

      const questions = Array.from(questionMap.values());
      if (!questions.length) {
        await client.query('ROLLBACK');
        return res.status(400).json({ message: `"${lesson.title}" does not contain quiz questions.` });
      }
      const totalPoints = questions.reduce((sum, question) => sum + question.points, 0);

      await client.query(
        `INSERT INTO competition_quizzes
          (competition_id, source_lesson_id, position, title, description, estimated_minutes, lesson_type,
           quiz_time_limit_minutes, questions_snapshot, total_points)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10)`,
        [
          competitionId,
          lesson.id,
          index,
          lesson.title,
          lesson.description,
          Number(lesson.estimated_minutes),
          lesson.lesson_type,
          lesson.time_limit_minutes == null ? null : Number(lesson.time_limit_minutes),
          JSON.stringify(questions),
          totalPoints
        ]
      );
    }

    // Competition announcements use the existing student broadcast-notification system
    // Eligibility is snapshotted at creation time so later level changes do not alter recipients
    const notificationTitle = `New competition: ${title}`.slice(0, 160);
    const notificationBody = competitionNotificationBody({
      title,
      availableFrom,
      availableUntil,
      registrationDeadline,
      requiredLevel,
      quizCount: lessonResult.rows.length
    });

    const notificationResult = await client.query(
      `INSERT INTO broadcast_notifications (teacher_user_id, title, body)
       VALUES ($1, $2, $3)
       RETURNING id`,
      [req.user!.id, notificationTitle, notificationBody]
    );
    const notificationId = Number(notificationResult.rows[0].id);

    // The application's level curve is triangular: level L begins at L * (L + 1) / 2 XP
    // Converting the optional level requirement to its XP threshold lets PostgreSQL select
    // only currently eligible students without exposing or duplicating client-side logic
    const requiredExperience = requiredLevel == null
      ? null
      : (requiredLevel * (requiredLevel + 1)) / 2;

    const recipientResult = await client.query(
      `INSERT INTO broadcast_notification_recipients (notification_id, student_user_id)
       SELECT $1, u.id
       FROM users u
       LEFT JOIN user_preferences p ON p.user_id = u.id
       WHERE u.account_type = 'student'
         AND ($2::numeric IS NULL OR COALESCE(u.experience_points, 0) >= $2::numeric)
         AND COALESCE(p.mute_competition_notifications, FALSE) = FALSE
       ON CONFLICT (notification_id, student_user_id) DO NOTHING
       RETURNING student_user_id`,
      [notificationId, requiredExperience]
    );

    await client.query('COMMIT');
    return res.status(201).json({
      message: 'Competition created successfully.',
      competitionId,
      notifiedStudentCount: recipientResult.rowCount || 0
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Create competition error:', error);
    return res.status(500).json({ message: 'Competition could not be created.' });
  } finally {
    client.release();
  }
});

// Load competition details and user registration status
router.get('/:id', async (req: AuthenticatedRequest, res: Response) => {
  const competitionId = Number(req.params.id);
  if (!Number.isInteger(competitionId)) return res.status(400).json({ message: 'Invalid competition id.' });

  try {
    const account = await getAccount(req.user!.id);
    if (!account) return res.status(404).json({ message: 'User account not found.' });

    const core = await loadCompetitionCore(competitionId);
    if (!core) return res.status(404).json({ message: 'Competition not found.' });

    const registrationResult = await pool.query(
      `SELECT joined_at, started_at, completed_at
       FROM competition_registrations
       WHERE competition_id = $1 AND user_id = $2`,
      [competitionId, req.user!.id]
    );
    const registration = registrationResult.rows[0] || null;

    const quizzesResult = await pool.query(
      `SELECT cq.id, cq.position, cq.title, cq.description, cq.estimated_minutes, cq.lesson_type,
              cq.quiz_time_limit_minutes, cq.total_points,
              ca.id AS attempt_id, ca.score, ca.total_points AS attempt_total_points,
              ca.percentage::float, ca.duration_seconds, ca.completed_at
       FROM competition_quizzes cq
       LEFT JOIN competition_attempts ca
         ON ca.competition_quiz_id = cq.id AND ca.user_id = $2
       WHERE cq.competition_id = $1
       ORDER BY cq.position`,
      [competitionId, req.user!.id]
    );

    const summary = mapCompetitionSummary(core, req.user!.id, account.level, Boolean(registration));
    const now = new Date();
    const deadline = registration
      ? effectiveDeadline(core.available_until, registration.started_at, core.participant_time_limit_minutes == null ? null : Number(core.participant_time_limit_minutes))
      : new Date(core.available_until);
    const attemptedPositions = new Set(
      quizzesResult.rows.filter((row: any) => row.attempt_id != null).map((row: any) => Number(row.position))
    );

    const quizzes = quizzesResult.rows.map((row: any) => {
      const position = Number(row.position);
      const attempted = row.attempt_id != null;
      const sequenceLocked = Boolean(core.require_sequence) && position > 0 && !attemptedPositions.has(position - 1);
      return {
        id: Number(row.id),
        position,
        title: row.title,
        description: row.description,
        estimatedMinutes: Number(row.estimated_minutes),
        lessonType: row.lesson_type,
        timeLimitMinutes: row.quiz_time_limit_minutes == null ? null : Number(row.quiz_time_limit_minutes),
        totalPoints: Number(row.total_points),
        attempted,
        locked: sequenceLocked,
        result: attempted
          ? {
              score: Number(row.score),
              totalPoints: Number(row.attempt_total_points),
              percentage: Number(row.percentage),
              durationSeconds: Number(row.duration_seconds),
              completedAt: row.completed_at
            }
          : null
      };
    });

    const totalQuizzes = quizzes.length;
    const completedQuizzes = quizzes.filter((quiz: any) => quiz.attempted).length;
    const canStart = Boolean(registration) && !registration.started_at && summary.status === 'live';
    const inProgress = Boolean(registration?.started_at) && !registration?.completed_at && now <= deadline && summary.status === 'live';

    return res.json({
      competition: {
        ...summary,
        registration: registration
          ? {
              joinedAt: registration.joined_at,
              startedAt: registration.started_at,
              completedAt: registration.completed_at,
              effectiveDeadline: registration.started_at ? deadline.toISOString() : null
            }
          : null,
        progress: { completedQuizzes, totalQuizzes },
        canStart,
        inProgress,
        quizzes
      },
      accountType: account.accountType,
      currentLevel: account.level
    });
  } catch (error) {
    console.error('Competition detail error:', error);
    return res.status(500).json({ message: 'Competition could not be loaded.' });
  }
});

// Register student before competition deadline
router.post('/:id/join', async (req: AuthenticatedRequest, res: Response) => {
  const competitionId = Number(req.params.id);
  if (!Number.isInteger(competitionId)) return res.status(400).json({ message: 'Invalid competition id.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const accountResult = await client.query(
      `SELECT account_type, experience_points::float FROM users WHERE id = $1 FOR UPDATE`,
      [req.user!.id]
    );
    if (!accountResult.rows.length || accountResult.rows[0].account_type !== 'student') {
      await client.query('ROLLBACK');
      return res.status(403).json({ message: 'Only student accounts can enter competitions.' });
    }
    const level = levelFromExperience(Number(accountResult.rows[0].experience_points || 0));

    const competitionResult = await client.query(
      `SELECT * FROM competitions WHERE id = $1 FOR UPDATE`,
      [competitionId]
    );
    if (!competitionResult.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Competition not found.' });
    }
    const competition = competitionResult.rows[0];
    const now = new Date();
    const registrationDeadline = competition.registration_deadline
      ? new Date(competition.registration_deadline)
      : new Date(competition.available_until);

    if (now > registrationDeadline || now > new Date(competition.available_until)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: 'Registration for this competition is closed.' });
    }
    if (competition.required_level != null && level < Number(competition.required_level)) {
      await client.query('ROLLBACK');
      return res.status(403).json({ message: `Level ${competition.required_level} is required to enter this competition.` });
    }

    const existing = await client.query(
      `SELECT joined_at FROM competition_registrations WHERE competition_id = $1 AND user_id = $2`,
      [competitionId, req.user!.id]
    );
    if (existing.rows.length) {
      await client.query('COMMIT');
      return res.json({ message: 'You are already registered for this competition.' });
    }

    if (competition.max_participants != null) {
      const countResult = await client.query(
        `SELECT COUNT(*)::int AS count FROM competition_registrations WHERE competition_id = $1`,
        [competitionId]
      );
      if (Number(countResult.rows[0].count) >= Number(competition.max_participants)) {
        await client.query('ROLLBACK');
        return res.status(409).json({ message: 'This competition has reached its participant limit.' });
      }
    }

    await client.query(
      `INSERT INTO competition_registrations (competition_id, user_id) VALUES ($1, $2)`,
      [competitionId, req.user!.id]
    );
    await client.query('COMMIT');
    return res.status(201).json({ message: 'Competition registration confirmed.' });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Competition registration error:', error);
    return res.status(500).json({ message: 'Competition registration failed.' });
  } finally {
    client.release();
  }
});

// Start competition attempt and record timing
router.post('/:id/start', async (req: AuthenticatedRequest, res: Response) => {
  const competitionId = Number(req.params.id);
  if (!Number.isInteger(competitionId)) return res.status(400).json({ message: 'Invalid competition id.' });

  try {
    const result = await pool.query(
      `SELECT c.available_from, c.available_until, c.participant_time_limit_minutes,
              cr.started_at, cr.completed_at
       FROM competitions c
       JOIN competition_registrations cr ON cr.competition_id = c.id AND cr.user_id = $2
       WHERE c.id = $1`,
      [competitionId, req.user!.id]
    );
    if (!result.rows.length) return res.status(403).json({ message: 'Register for this competition before starting.' });

    const row = result.rows[0];
    const now = new Date();
    if (now < new Date(row.available_from)) return res.status(409).json({ message: 'This competition has not started yet.' });
    if (now > new Date(row.available_until)) return res.status(409).json({ message: 'This competition has ended.' });
    if (row.completed_at) return res.status(409).json({ message: 'You have already completed this competition.' });

    const startResult = await pool.query(
      `UPDATE competition_registrations
       SET started_at = COALESCE(started_at, CURRENT_TIMESTAMP)
       WHERE competition_id = $1 AND user_id = $2
       RETURNING started_at`,
      [competitionId, req.user!.id]
    );
    const startedAt = startResult.rows[0].started_at;
    const deadline = effectiveDeadline(row.available_until, startedAt, row.participant_time_limit_minutes == null ? null : Number(row.participant_time_limit_minutes));
    return res.json({ message: 'Competition started.', startedAt, effectiveDeadline: deadline.toISOString() });
  } catch (error) {
    console.error('Start competition error:', error);
    return res.status(500).json({ message: 'Competition could not be started.' });
  }
});

// Load quiz only when competition access rules allow
router.get('/:id/quizzes/:quizId', async (req: AuthenticatedRequest, res: Response) => {
  const competitionId = Number(req.params.id);
  const quizId = Number(req.params.quizId);
  if (!Number.isInteger(competitionId) || !Number.isInteger(quizId)) return res.status(400).json({ message: 'Invalid competition quiz id.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const accessResult = await client.query(
      `SELECT c.available_from, c.available_until, c.require_sequence, c.participant_time_limit_minutes,
              cq.id, cq.position, cq.title, cq.description, cq.estimated_minutes, cq.lesson_type,
              cq.quiz_time_limit_minutes, cq.questions_snapshot, cq.total_points,
              cr.started_at, cr.completed_at,
              ca.id AS attempt_id
       FROM competitions c
       JOIN competition_quizzes cq ON cq.competition_id = c.id
       JOIN competition_registrations cr ON cr.competition_id = c.id AND cr.user_id = $3
       LEFT JOIN competition_attempts ca ON ca.competition_quiz_id = cq.id AND ca.user_id = $3
       WHERE c.id = $1 AND cq.id = $2
       FOR UPDATE OF cr`,
      [competitionId, quizId, req.user!.id]
    );
    if (!accessResult.rows.length) {
      await client.query('ROLLBACK');
      return res.status(403).json({ message: 'This competition quiz is not available to your account.' });
    }
    const row = accessResult.rows[0];
    if (!row.started_at) {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: 'Start the competition before opening its quizzes.' });
    }
    if (row.completed_at) {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: 'You have already completed this competition.' });
    }
    if (row.attempt_id) {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: 'This competition quiz has already been submitted.' });
    }

    const now = new Date();
    const deadline = effectiveDeadline(row.available_until, row.started_at, row.participant_time_limit_minutes == null ? null : Number(row.participant_time_limit_minutes));
    if (now < new Date(row.available_from) || now > deadline) {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: 'The competition attempt window is no longer active.' });
    }

    if (row.require_sequence && Number(row.position) > 0) {
      const previousResult = await client.query(
        `SELECT ca.id
         FROM competition_quizzes previous
         JOIN competition_attempts ca ON ca.competition_quiz_id = previous.id AND ca.user_id = $2
         WHERE previous.competition_id = $1 AND previous.position = $3`,
        [competitionId, req.user!.id, Number(row.position) - 1]
      );
      if (!previousResult.rows.length) {
        await client.query('ROLLBACK');
        return res.status(409).json({ message: 'Complete the previous quiz before opening this one.' });
      }
    }

    const sessionResult = await client.query(
      `INSERT INTO competition_quiz_sessions (competition_quiz_id, user_id)
       VALUES ($1, $2)
       ON CONFLICT (competition_quiz_id, user_id) DO UPDATE SET started_at = competition_quiz_sessions.started_at
       RETURNING started_at`,
      [quizId, req.user!.id]
    );
    const quizStartedAt = new Date(sessionResult.rows[0].started_at);
    let quizDeadline = deadline;
    if (row.quiz_time_limit_minutes != null) {
      const localDeadline = new Date(quizStartedAt.getTime() + Number(row.quiz_time_limit_minutes) * 60_000);
      if (localDeadline < quizDeadline) quizDeadline = localDeadline;
    }
    if (now > quizDeadline) {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: 'The time limit for this competition quiz has expired.' });
    }

    await client.query('COMMIT');
    const questions: SnapshotQuestion[] = row.questions_snapshot || [];
    return res.json({
      quiz: {
        id: Number(row.id),
        competitionId,
        position: Number(row.position),
        title: row.title,
        description: row.description,
        estimatedMinutes: Number(row.estimated_minutes),
        lessonType: row.lesson_type,
        timeLimitMinutes: row.quiz_time_limit_minutes == null ? null : Number(row.quiz_time_limit_minutes),
        totalPoints: Number(row.total_points),
        powerupsDisabled: true,
        quizStartedAt: quizStartedAt.toISOString(),
        quizDeadline: quizDeadline.toISOString(),
        questions: questions.map((question, index) => ({
          id: question.id ?? index + 1,
          position: question.position ?? index,
          prompt: question.prompt,
          options: question.options,
          points: question.points
        }))
      }
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Competition quiz load error:', error);
    return res.status(500).json({ message: 'Competition quiz could not be loaded.' });
  } finally {
    client.release();
  }
});

// Validate timed quiz response and store competition result
router.post('/:id/quizzes/:quizId/submit', async (req: AuthenticatedRequest, res: Response) => {
  const competitionId = Number(req.params.id);
  const quizId = Number(req.params.quizId);
  const input = req.body as CompetitionAttemptInput;
  if (!Number.isInteger(competitionId) || !Number.isInteger(quizId)) return res.status(400).json({ message: 'Invalid competition quiz id.' });
  if (!Array.isArray(input.answers) || input.answers.some((answer) => answer !== null && !Number.isInteger(answer))) return res.status(400).json({ message: 'Competition answers are invalid.' });
  if (!Number.isInteger(input.durationSeconds) || Number(input.durationSeconds) < 1 || Number(input.durationSeconds) > 2592000) return res.status(400).json({ message: 'A valid completion time is required.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const accessResult = await client.query(
      `SELECT c.available_from, c.available_until, c.require_sequence, c.participant_time_limit_minutes,
              cq.position, cq.quiz_time_limit_minutes, cq.questions_snapshot, cq.total_points,
              cr.started_at, cr.completed_at,
              cqs.started_at AS quiz_started_at
       FROM competitions c
       JOIN competition_quizzes cq ON cq.competition_id = c.id
       JOIN competition_registrations cr ON cr.competition_id = c.id AND cr.user_id = $3
       LEFT JOIN competition_quiz_sessions cqs ON cqs.competition_quiz_id = cq.id AND cqs.user_id = $3
       WHERE c.id = $1 AND cq.id = $2
       FOR UPDATE OF cr`,
      [competitionId, quizId, req.user!.id]
    );
    if (!accessResult.rows.length) {
      await client.query('ROLLBACK');
      return res.status(403).json({ message: 'This competition quiz is not available to your account.' });
    }
    const row = accessResult.rows[0];
    if (!row.started_at || !row.quiz_started_at) {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: 'Open the competition quiz before submitting it.' });
    }
    if (row.completed_at) {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: 'You have already completed this competition.' });
    }

    const existing = await client.query(
      `SELECT id FROM competition_attempts WHERE competition_quiz_id = $1 AND user_id = $2`,
      [quizId, req.user!.id]
    );
    if (existing.rows.length) {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: 'Only one attempt is allowed for each competition quiz.' });
    }

    const now = new Date();
    const deadline = effectiveDeadline(row.available_until, row.started_at, row.participant_time_limit_minutes == null ? null : Number(row.participant_time_limit_minutes));
    let quizDeadline = deadline;
    if (row.quiz_time_limit_minutes != null) {
      const localDeadline = new Date(new Date(row.quiz_started_at).getTime() + Number(row.quiz_time_limit_minutes) * 60_000);
      if (localDeadline < quizDeadline) quizDeadline = localDeadline;
    }
    const submissionGraceDeadline = new Date(quizDeadline.getTime() + 15_000);
    if (now > submissionGraceDeadline) {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: 'The submission deadline for this quiz has passed.' });
    }

    const questions: SnapshotQuestion[] = row.questions_snapshot || [];
    if (input.answers.length !== questions.length) {
      await client.query('ROLLBACK');
      return res.status(400).json({ message: 'Please answer every question before submitting.' });
    }

    let score = 0;
    let totalPoints = 0;
    for (let index = 0; index < questions.length; index += 1) {
      const question = questions[index];
      const answer = input.answers[index];
      if (answer !== null && (answer < 0 || answer >= question.options.length)) {
        await client.query('ROLLBACK');
        return res.status(400).json({ message: 'One or more selected answers are invalid.' });
      }
      totalPoints += Number(question.points);
      if (answer !== null && answer === Number(question.correctAnswer)) score += Number(question.points);
    }
    const percentage = Number(((score / Math.max(1, totalPoints)) * 100).toFixed(2));
    const grade = gradeFor(percentage);

    await client.query(
      `INSERT INTO competition_attempts
        (competition_quiz_id, user_id, answers, score, total_points, percentage, grade, duration_seconds)
       VALUES ($1,$2,$3::jsonb,$4,$5,$6,$7,$8)`,
      [quizId, req.user!.id, JSON.stringify(input.answers), score, totalPoints, percentage, grade, input.durationSeconds]
    );

    const progressResult = await client.query(
      `SELECT
         (SELECT COUNT(*)::int FROM competition_quizzes WHERE competition_id = $1) AS total_quizzes,
         (SELECT COUNT(*)::int
          FROM competition_attempts ca
          JOIN competition_quizzes cq ON cq.id = ca.competition_quiz_id
          WHERE cq.competition_id = $1 AND ca.user_id = $2) AS completed_quizzes`,
      [competitionId, req.user!.id]
    );
    const totalQuizzes = Number(progressResult.rows[0].total_quizzes);
    const completedQuizzes = Number(progressResult.rows[0].completed_quizzes);
    const competitionComplete = totalQuizzes > 0 && completedQuizzes >= totalQuizzes;

    if (competitionComplete) {
      await client.query(
        `UPDATE competition_registrations
         SET completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP)
         WHERE competition_id = $1 AND user_id = $2`,
        [competitionId, req.user!.id]
      );
    }

    const nextResult = await client.query(
      `SELECT id
       FROM competition_quizzes
       WHERE competition_id = $1 AND position > $2
       ORDER BY position ASC
       LIMIT 1`,
      [competitionId, Number(row.position)]
    );

    await client.query('COMMIT');
    return res.status(201).json({
      message: competitionComplete ? 'Competition complete. Your final result has been recorded.' : 'Quiz submitted. This attempt is final.',
      result: {
        score,
        totalPoints,
        percentage,
        grade,
        durationSeconds: Number(input.durationSeconds),
        completedQuizzes,
        totalQuizzes,
        competitionComplete,
        nextQuizId: nextResult.rows.length ? Number(nextResult.rows[0].id) : null,
        experienceAwarded: 0,
        powerupsUsed: false
      }
    });
  } catch (error: any) {
    await client.query('ROLLBACK');
    if (error?.code === '23505') return res.status(409).json({ message: 'Only one attempt is allowed for each competition quiz.' });
    console.error('Competition quiz submit error:', error);
    return res.status(500).json({ message: 'Competition quiz could not be submitted.' });
  } finally {
    client.release();
  }
});

// Rank competition participants by performance
router.get('/:id/leaderboard', async (req: AuthenticatedRequest, res: Response) => {
  const competitionId = Number(req.params.id);
  if (!Number.isInteger(competitionId)) return res.status(400).json({ message: 'Invalid competition id.' });

  try {
    const competitionResult = await pool.query(
      `SELECT id, created_by_user_id, available_until, leaderboard_visibility
       FROM competitions
       WHERE id = $1`,
      [competitionId]
    );
    if (!competitionResult.rows.length) return res.status(404).json({ message: 'Competition not found.' });
    const competition = competitionResult.rows[0];
    const isOwner = Number(competition.created_by_user_id) === req.user!.id;
    const ended = new Date() > new Date(competition.available_until);
    if (!isOwner && competition.leaderboard_visibility === 'final' && !ended) {
      return res.status(403).json({ message: 'This leaderboard will be revealed after the competition ends.' });
    }

    const result = await loadLeaderboardRows(competitionId);
    if (ended) await awardEndedCompetitionAchievements(competitionId);

    return res.json({
      leaderboard: result.rows.map((row: any, index: number) => ({
        rank: index + 1,
        userId: Number(row.user_id),
        displayName: row.display_name,
        friendCode: String(row.friend_code),
        score: Number(row.score),
        totalPossible: Number(row.total_possible),
        percentage: Number(row.percentage),
        quizzesCompleted: Number(row.quizzes_completed),
        totalQuizzes: Number(row.total_quizzes),
        totalDurationSeconds: Number(row.total_duration_seconds),
        complete: Boolean(row.complete),
        completedAt: row.completed_at,
        isCurrentUser: Number(row.user_id) === req.user!.id
      }))
    });
  } catch (error) {
    console.error('Competition leaderboard error:', error);
    return res.status(500).json({ message: 'Competition leaderboard could not be loaded.' });
  }
});

export default router;
