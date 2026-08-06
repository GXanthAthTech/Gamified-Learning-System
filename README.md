# Gamified Learning System

## Project structure

```text
backend/
  src/
    middleware/       Express middleware
    routes/           API route handlers
    db.ts             PostgreSQL connection
    initDb.ts         Database initialisation
    server.ts         Backend entry point

database/
  schema.sql          PostgreSQL schema

frontend/
  src/app/
    components/       Reusable UI components
    guards/           Route guards
    models/            Shared TypeScript data models
    pages/             Route-level page components
    services/          API and application services
    app.routes.ts      Frontend routes
    app.ts             Root application component

sample-lessons/
  introduction-to-fractions.json
```

The previous duplicate root-level Angular components and the overlapping `core` and `shared` trees have been removed. All active imports now point to the folders above.

## Quiz lesson upload

Signed-in users can upload structured JSON quiz lessons using **Add Lesson** on the dashboard. Uploaded lessons are stored in PostgreSQL and displayed under **Recent Lessons**.

A sample upload file is provided at:

`sample-lessons/introduction-to-fractions.json`

The `correctAnswer` field uses a zero-based option index. For example, `0` selects the first answer option.

## Running the project

Install and run the frontend:

```bash
cd frontend
npm install
npm start
```

In a second terminal, install and run the backend:

```bash
cd backend
npm install
npm run dev
```

The PostgreSQL connection settings are stored in `backend/.env`. Docker configuration is available in `docker-compose.yml`.

## Verified builds

The reorganised project was checked with:

```bash
cd frontend
npx ng build --configuration development

cd ../backend
npm run build
```

## Quiz attempts and grading

Quiz lesson JSON files now require a `maxAttempts` whole-number field (1-20). Each submission is saved in `lesson_attempts`, receives a percentage and letter grade, and updates the dashboard. Grades use: A = 70%+, B = 60-69.99%, C = 50-59.99%, D = 40-49.99%, F = below 40%.

After updating an existing installation, restart the backend. `initDb` automatically adds the new `max_attempts` column and creates the attempts table.

## My Lessons management

Authenticated users can open **My Lessons** from the top navigation bar. Lessons are shown in a filterable, paginated ticket-style list. Selecting a row expands its full details and management actions. Lessons can be opened, archived, restored, or deleted. The backend database initialization automatically converts older draft and published records into active lessons.

## Public profiles and friend codes

Each user receives a unique eight-digit PC friend code beginning at `10000000`. The profile area includes four starter avatars, level-based bronze/silver/gold/diamond avatar borders, streak and level statistics, earned badges, and friend-code profile lookup. Public profile responses deliberately exclude email and private account information.
