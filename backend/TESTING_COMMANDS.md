# User testing commands

Run these commands from the `backend` folder while PostgreSQL is available and the `.env` file contains the correct database settings.

## Set a user's level

Use either the user's email address or eight-digit friend code:

```bash
npm run user:set-level -- user@example.com 5
npm run user:set-level -- 10000000 10
```

The command sets the user to the minimum total XP required for that level. Reaching level 5 or above also awards the existing Level Five achievement.

## Set a user's account type

```bash
npm run user:set-type -- user@example.com teacher
npm run user:set-type -- 10000000 student
```

Only `student` and `teacher` are accepted.

Restarting the backend is not normally required. Refresh the profile page after running a command.
