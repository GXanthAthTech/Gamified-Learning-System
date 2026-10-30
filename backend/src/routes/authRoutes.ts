import { NextFunction, Request, Response, Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { pool } from '../db';

const router = Router();

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface AuthenticatedRequest extends Request {
  user?: {
    id: number;
    displayName: string;
    email: string;
  };
}

// Verify bearer token and attach authenticated user to request
function authenticate(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : undefined;

  if (!token) {
    return res.status(401).json({ message: 'Authentication token is required.' });
  }

  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET as string) as AuthenticatedRequest['user'];
    return next();
  } catch {
    return res.status(401).json({ message: 'Invalid or expired authentication token.' });
  }
}


// Return account fields safe to expose to frontend
function toPublicUser(row: { id: number; display_name: string; email: string; account_type?: string }) {
  return {
    id: row.id,
    displayName: row.display_name,
    email: row.email,
    role: row.account_type || 'student'
  };
}

// Validate registration and create student account with hashed password
router.post('/register', async (req, res) => {
  try {
    const { displayName, email, password, acceptedEula } = req.body as {
      displayName?: string;
      email?: string;
      password?: string;
      acceptedEula?: boolean;
    };

    const cleanDisplayName = displayName?.trim();
    const cleanEmail = email?.trim().toLowerCase();

    if (!cleanDisplayName || !cleanEmail || !password) {
      return res.status(400).json({ message: 'Display name, email and password are required.' });
    }

    if (!emailPattern.test(cleanEmail)) {
      return res.status(400).json({ message: 'Please enter a valid email address.' });
    }

    if (cleanDisplayName.length > 100) {
      return res.status(400).json({ message: 'Display name must be 100 characters or fewer.' });
    }

    if (password.length < 8) {
      return res.status(400).json({ message: 'Password must be at least 8 characters long.' });
    }

    if (!acceptedEula) {
      return res.status(400).json({ message: 'You must accept the End User Licence Agreement.' });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const result = await pool.query(
      `
        INSERT INTO users (display_name, email, password_hash, accepted_eula)
        VALUES ($1, $2, $3, $4)
        RETURNING id, display_name, email, account_type;
      `,
      [cleanDisplayName, cleanEmail, passwordHash, true]
    );

    return res.status(201).json({
      message: 'Account created successfully.',
      user: toPublicUser(result.rows[0])
    });
  } catch (error: any) {
    if (error?.code === '23505') {
      return res.status(409).json({ message: 'An account with this email already exists.' });
    }

    console.error('Registration error:', error);
    return res.status(500).json({ message: 'Registration failed.' });
  }
});

// Verify credentials and issue authentication token
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body as { email?: string; password?: string };
    const cleanEmail = email?.trim().toLowerCase();

    if (!cleanEmail || !password) {
      return res.status(400).json({ message: 'Email and password are required.' });
    }

    const result = await pool.query(
      'SELECT id, display_name, email, password_hash, account_type FROM users WHERE email = $1',
      [cleanEmail]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ message: 'Invalid email or password.' });
    }

    const user = result.rows[0];
    const passwordMatches = await bcrypt.compare(password, user.password_hash);

    if (!passwordMatches) {
      return res.status(401).json({ message: 'Invalid email or password.' });
    }

    const publicUser = toPublicUser(user);
    const token = jwt.sign(publicUser, process.env.JWT_SECRET as string, { expiresIn: '1d' });

    return res.json({
      message: 'Login successful.',
      token,
      user: publicUser
    });
  } catch (error) {
    console.error('Login error:', error);
    return res.status(500).json({ message: 'Login failed.' });
  }
});


// Delete authenticated account and dependent records
router.delete('/account', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    if (!req.user?.id) {
      return res.status(401).json({ message: 'Authentication token is required.' });
    }

    await pool.query('DELETE FROM users WHERE id = $1', [req.user.id]);

    return res.json({ message: 'Account deleted successfully.' });
  } catch (error) {
    console.error('Delete account error:', error);
    return res.status(500).json({ message: 'Account deletion failed.' });
  }
});

export default router;
