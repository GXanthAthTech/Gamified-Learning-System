import cors from 'cors';
import dotenv from 'dotenv';
import express from 'express';
import authRoutes from './routes/authRoutes';
import lessonRoutes from './routes/lessonRoutes';
import profileRoutes from './routes/profileRoutes';
import teacherRoutes from './routes/teacherRoutes';
import leaderboardRoutes from './routes/leaderboardRoutes';
import questRoutes from './routes/questRoutes';
import powerupRoutes from './routes/powerupRoutes';
import difficultyTrackRoutes from './routes/difficultyTrackRoutes';
import competitionRoutes from './routes/competitionRoutes';
import messageRoutes from './routes/messageRoutes';
import { initDb } from './initDb';
import { pool } from './db';

dotenv.config();

const app = express();
const port = Number(process.env.PORT || 3000);
const clientOrigin = process.env.CLIENT_ORIGIN || 'http://localhost:4200';

// Require secure token signing configuration before accepting requests
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 24) {
  throw new Error('JWT_SECRET must be set to a long random value.');
}

app.use(cors({ origin: clientOrigin }));
app.use(express.json());

app.use('/api/auth', authRoutes);
app.use('/api/lessons', lessonRoutes);
app.use('/api/profiles', profileRoutes);
app.use('/api/teacher', teacherRoutes);
app.use('/api/leaderboards', leaderboardRoutes);
app.use('/api/quests', questRoutes);
app.use('/api/powerups', powerupRoutes);
app.use('/api/difficulty-tracks', difficultyTrackRoutes);
app.use('/api/competitions', competitionRoutes);
app.use('/api/messages', messageRoutes);

// Verify database connectivity for deployment health checks
app.get('/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    return res.json({ status: 'ok' });
  } catch (error) {
    console.error('Health check failed:', error);
    return res.status(500).json({ status: 'error' });
  }
});

// Initialize database before starting HTTP server
initDb()
  .then(() => {
    app.listen(port, () => {
      console.log(`Auth server listening on http://localhost:${port}`);
    });
  })
  .catch((error) => {
    console.error('Failed to initialise database:', error);
    process.exit(1);
  });
