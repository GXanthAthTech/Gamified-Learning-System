# Teacher Student Tracking

Teachers can open any student public profile and select the **Tracking** tab.

The page displays:
- assigned, attempted, and passed lesson counts
- total attempts
- average attempt percentage
- attempt pass rate
- last activity date
- per-lesson attempts, best score, average score, status, and last attempt
- full chronological attempt history

The API endpoint is protected by the existing teacher role check:

`GET /api/teacher/students/:friendCode/tracking`
