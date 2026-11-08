-- Homework is now due the evening before the lesson (19:00) instead of the morning of it.
ALTER TABLE "MashovIntegration" ALTER COLUMN "dueTime" SET DEFAULT '19:00';
UPDATE "MashovIntegration" SET "dueTime" = '19:00' WHERE "dueTime" = '08:00';
