import { Response, Router } from 'express';
import { pool } from '../db';
import { authenticate, AuthenticatedRequest } from '../middleware/authenticate';

const router = Router();
router.use(authenticate);

const DIRECT_MESSAGE_LIMIT = 4000;
const BROADCAST_TITLE_LIMIT = 160;
const BROADCAST_BODY_LIMIT = 4000;

type AccountType = 'student' | 'teacher';

// Load account role for permission checks
async function getAccountType(userId: number): Promise<AccountType | null> {
  const result = await pool.query('SELECT account_type FROM users WHERE id = $1', [userId]);
  const value = result.rows[0]?.account_type;
  return value === 'student' || value === 'teacher' ? value : null;
}

// Validate selected messaging contact and access permissions
async function getContact(currentUserId: number, contactId: number) {
  const currentType = await getAccountType(currentUserId);
  if (!currentType) return null;

  const requiredType: AccountType = currentType === 'teacher' ? 'student' : 'teacher';
  const result = await pool.query(
    `SELECT id, display_name, account_type
     FROM users
     WHERE id = $1 AND account_type = $2`,
    [contactId, requiredType]
  );

  if (!result.rows.length) return null;
  return {
    id: Number(result.rows[0].id),
    displayName: result.rows[0].display_name as string,
    accountType: result.rows[0].account_type as AccountType
  };
}

// Convert stored message record into API response
function mapMessage(row: any, currentUserId: number) {
  return {
    id: Number(row.id),
    senderUserId: Number(row.sender_user_id),
    recipientUserId: Number(row.recipient_user_id),
    body: row.body,
    createdAt: row.created_at,
    readAt: row.read_at,
    isMine: Number(row.sender_user_id) === currentUserId
  };
}

// List users eligible for direct messaging
router.get('/contacts', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.user!.id;
    const accountType = await getAccountType(userId);
    if (!accountType) return res.status(404).json({ message: 'Account could not be found.' });

    const contactType: AccountType = accountType === 'teacher' ? 'student' : 'teacher';
    const result = await pool.query(
      `SELECT
         u.id,
         u.display_name,
         u.account_type,
         latest.body AS latest_message,
         latest.created_at AS latest_message_at,
         latest.sender_user_id AS latest_sender_user_id,
         COALESCE((
           SELECT COUNT(*)::int
           FROM direct_messages unread
           WHERE unread.sender_user_id = u.id
             AND unread.recipient_user_id = $1
             AND unread.read_at IS NULL
         ), 0) AS unread_count
       FROM users u
       LEFT JOIN LATERAL (
         SELECT dm.body, dm.created_at, dm.sender_user_id
         FROM direct_messages dm
         WHERE (dm.sender_user_id = $1 AND dm.recipient_user_id = u.id)
            OR (dm.sender_user_id = u.id AND dm.recipient_user_id = $1)
         ORDER BY dm.created_at DESC, dm.id DESC
         LIMIT 1
       ) latest ON TRUE
       WHERE u.account_type = $2
       ORDER BY
         CASE WHEN latest.created_at IS NULL THEN 1 ELSE 0 END,
         latest.created_at DESC NULLS LAST,
         LOWER(u.display_name) ASC`,
      [userId, contactType]
    );

    return res.json({
      accountType,
      contacts: result.rows.map((row: any) => ({
        id: Number(row.id),
        displayName: row.display_name,
        accountType: row.account_type,
        latestMessage: row.latest_message || null,
        latestMessageAt: row.latest_message_at || null,
        latestMessageIsMine: row.latest_sender_user_id == null ? false : Number(row.latest_sender_user_id) === userId,
        unreadCount: Number(row.unread_count || 0)
      }))
    });
  } catch (error) {
    console.error('Message contacts error:', error);
    return res.status(500).json({ message: 'Message contacts could not be loaded.' });
  }
});

// Load conversation history with selected contact
router.get('/conversations/:contactId', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.user!.id;
    const contactId = Number(req.params.contactId);
    if (!Number.isInteger(contactId) || contactId <= 0) {
      return res.status(400).json({ message: 'Invalid message contact.' });
    }

    const contact = await getContact(userId, contactId);
    if (!contact) {
      return res.status(404).json({ message: 'That user is not available for direct messaging.' });
    }

    await pool.query(
      `UPDATE direct_messages
       SET read_at = CURRENT_TIMESTAMP
       WHERE sender_user_id = $1
         AND recipient_user_id = $2
         AND read_at IS NULL`,
      [contactId, userId]
    );

    const result = await pool.query(
      `SELECT id, sender_user_id, recipient_user_id, body, created_at, read_at
       FROM direct_messages
       WHERE (sender_user_id = $1 AND recipient_user_id = $2)
          OR (sender_user_id = $2 AND recipient_user_id = $1)
       ORDER BY created_at ASC, id ASC
       LIMIT 300`,
      [userId, contactId]
    );

    return res.json({
      contact,
      messages: result.rows.map((row: any) => mapMessage(row, userId))
    });
  } catch (error) {
    console.error('Conversation load error:', error);
    return res.status(500).json({ message: 'Conversation could not be loaded.' });
  }
});

// Validate and send direct message
router.post('/conversations/:contactId', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.user!.id;
    const contactId = Number(req.params.contactId);
    const body = String(req.body?.body || '').trim();

    if (!Number.isInteger(contactId) || contactId <= 0) {
      return res.status(400).json({ message: 'Invalid message contact.' });
    }
    if (!body) return res.status(400).json({ message: 'Enter a message before sending.' });
    if (body.length > DIRECT_MESSAGE_LIMIT) {
      return res.status(400).json({ message: `Messages must be ${DIRECT_MESSAGE_LIMIT} characters or fewer.` });
    }

    const contact = await getContact(userId, contactId);
    if (!contact) {
      return res.status(404).json({ message: 'That user is not available for direct messaging.' });
    }

    const result = await pool.query(
      `INSERT INTO direct_messages (sender_user_id, recipient_user_id, body)
       VALUES ($1, $2, $3)
       RETURNING id, sender_user_id, recipient_user_id, body, created_at, read_at`,
      [userId, contactId, body]
    );

    return res.status(201).json({
      message: 'Message sent.',
      directMessage: mapMessage(result.rows[0], userId)
    });
  } catch (error) {
    console.error('Send direct message error:', error);
    return res.status(500).json({ message: 'Message could not be sent.' });
  }
});

// List notifications for current user
router.get('/notifications', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.user!.id;
    const accountType = await getAccountType(userId);
    if (accountType !== 'student') {
      return res.status(403).json({ message: 'Broadcast notifications are delivered to student accounts.' });
    }

    const result = await pool.query(
      `SELECT
         bn.id,
         bn.title,
         bn.body,
         bn.created_at,
         u.display_name AS teacher_name,
         bnr.read_at
       FROM broadcast_notification_recipients bnr
       JOIN broadcast_notifications bn ON bn.id = bnr.notification_id
       JOIN users u ON u.id = bn.teacher_user_id
       WHERE bnr.student_user_id = $1
       ORDER BY bn.created_at DESC, bn.id DESC`,
      [userId]
    );

    return res.json({
      notifications: result.rows.map((row: any) => ({
        id: Number(row.id),
        title: row.title,
        body: row.body,
        teacherName: row.teacher_name,
        createdAt: row.created_at,
        readAt: row.read_at,
        unread: !row.read_at
      }))
    });
  } catch (error) {
    console.error('Notification list error:', error);
    return res.status(500).json({ message: 'Notifications could not be loaded.' });
  }
});

// Mark all user notifications as read
router.put('/notifications/read-all', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.user!.id;
    const accountType = await getAccountType(userId);
    if (accountType !== 'student') return res.status(403).json({ message: 'Only students receive broadcast notifications.' });

    await pool.query(
      `UPDATE broadcast_notification_recipients
       SET read_at = COALESCE(read_at, CURRENT_TIMESTAMP)
       WHERE student_user_id = $1`,
      [userId]
    );
    return res.json({ message: 'Notifications marked as read.' });
  } catch (error) {
    console.error('Mark all notifications read error:', error);
    return res.status(500).json({ message: 'Notifications could not be updated.' });
  }
});

// Mark selected notification as read
router.put('/notifications/:notificationId/read', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const notificationId = Number(req.params.notificationId);
    if (!Number.isInteger(notificationId) || notificationId <= 0) {
      return res.status(400).json({ message: 'Invalid notification.' });
    }

    const result = await pool.query(
      `UPDATE broadcast_notification_recipients
       SET read_at = COALESCE(read_at, CURRENT_TIMESTAMP)
       WHERE notification_id = $1 AND student_user_id = $2
       RETURNING read_at`,
      [notificationId, req.user!.id]
    );

    if (!result.rows.length) return res.status(404).json({ message: 'Notification not found.' });
    return res.json({ message: 'Notification marked as read.', readAt: result.rows[0].read_at });
  } catch (error) {
    console.error('Mark notification read error:', error);
    return res.status(500).json({ message: 'Notification could not be updated.' });
  }
});

// List announcements previously sent by teacher
router.get('/broadcasts', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.user!.id;
    const accountType = await getAccountType(userId);
    if (accountType !== 'teacher') return res.status(403).json({ message: 'Teacher access is required.' });

    const result = await pool.query(
      `SELECT
         bn.id,
         bn.title,
         bn.body,
         bn.created_at,
         COUNT(bnr.student_user_id)::int AS recipient_count,
         COUNT(bnr.student_user_id) FILTER (WHERE bnr.read_at IS NOT NULL)::int AS read_count
       FROM broadcast_notifications bn
       LEFT JOIN broadcast_notification_recipients bnr ON bnr.notification_id = bn.id
       WHERE bn.teacher_user_id = $1
       GROUP BY bn.id
       ORDER BY bn.created_at DESC, bn.id DESC
       LIMIT 100`,
      [userId]
    );

    return res.json({
      broadcasts: result.rows.map((row: any) => ({
        id: Number(row.id),
        title: row.title,
        body: row.body,
        createdAt: row.created_at,
        recipientCount: Number(row.recipient_count || 0),
        readCount: Number(row.read_count || 0)
      }))
    });
  } catch (error) {
    console.error('Teacher broadcast list error:', error);
    return res.status(500).json({ message: 'Broadcast history could not be loaded.' });
  }
});

// Send teacher announcement to eligible students
router.post('/broadcasts', async (req: AuthenticatedRequest, res: Response) => {
  const client = await pool.connect();
  try {
    const userId = req.user!.id;
    const accountType = await getAccountType(userId);
    if (accountType !== 'teacher') return res.status(403).json({ message: 'Teacher access is required.' });

    const title = String(req.body?.title || '').trim();
    const body = String(req.body?.body || '').trim();
    if (!title || !body) return res.status(400).json({ message: 'A title and notification message are required.' });
    if (title.length > BROADCAST_TITLE_LIMIT) {
      return res.status(400).json({ message: `Notification titles must be ${BROADCAST_TITLE_LIMIT} characters or fewer.` });
    }
    if (body.length > BROADCAST_BODY_LIMIT) {
      return res.status(400).json({ message: `Notifications must be ${BROADCAST_BODY_LIMIT} characters or fewer.` });
    }

    await client.query('BEGIN');
    const notificationResult = await client.query(
      `INSERT INTO broadcast_notifications (teacher_user_id, title, body)
       VALUES ($1, $2, $3)
       RETURNING id, created_at`,
      [userId, title, body]
    );
    const notificationId = Number(notificationResult.rows[0].id);

    const recipients = await client.query(
      `INSERT INTO broadcast_notification_recipients (notification_id, student_user_id)
       SELECT $1, u.id
       FROM users u
       LEFT JOIN user_preferences p ON p.user_id = u.id
       WHERE u.account_type = 'student'
         AND COALESCE(p.mute_teacher_notifications, FALSE) = FALSE
       ON CONFLICT (notification_id, student_user_id) DO NOTHING
       RETURNING student_user_id`,
      [notificationId]
    );

    await client.query('COMMIT');
    return res.status(201).json({
      message: `Notification sent to ${recipients.rowCount || 0} student${recipients.rowCount === 1 ? '' : 's'}.`,
      notificationId,
      recipientCount: recipients.rowCount || 0,
      createdAt: notificationResult.rows[0].created_at
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Teacher broadcast error:', error);
    return res.status(500).json({ message: 'Notification could not be sent.' });
  } finally {
    client.release();
  }
});

// Count unread messages and notifications
router.get('/unread-count', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.user!.id;
    const accountType = await getAccountType(userId);
    if (!accountType) return res.status(404).json({ message: 'Account could not be found.' });

    const directResult = await pool.query(
      `SELECT COUNT(*)::int AS count
       FROM direct_messages
       WHERE recipient_user_id = $1 AND read_at IS NULL`,
      [userId]
    );
    let notificationCount = 0;
    if (accountType === 'student') {
      const notificationResult = await pool.query(
        `SELECT COUNT(*)::int AS count
         FROM broadcast_notification_recipients
         WHERE student_user_id = $1 AND read_at IS NULL`,
        [userId]
      );
      notificationCount = Number(notificationResult.rows[0]?.count || 0);
    }

    const directCount = Number(directResult.rows[0]?.count || 0);
    return res.json({ directCount, notificationCount, total: directCount + notificationCount });
  } catch (error) {
    console.error('Unread message count error:', error);
    return res.status(500).json({ message: 'Unread message count could not be loaded.' });
  }
});

export default router;
