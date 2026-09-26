PRAGMA foreign_keys = ON;
DELETE FROM workout_session WHERE ownerId = 'e2e-owner';
DELETE FROM cycle_target WHERE cycleId IN (SELECT id FROM cycle WHERE ownerId = 'e2e-owner');
DELETE FROM cycle_slot_selection WHERE cycleId IN (SELECT id FROM cycle WHERE ownerId = 'e2e-owner');
DELETE FROM cycle WHERE ownerId = 'e2e-owner';
DELETE FROM slot_option WHERE slotId IN (
  SELECT es.id FROM exercise_slot es JOIN program_day pd ON pd.id = es.dayId
  JOIN program p ON p.id = pd.programId WHERE p.ownerId = 'e2e-owner'
);
DELETE FROM exercise_slot WHERE dayId IN (
  SELECT pd.id FROM program_day pd JOIN program p ON p.id = pd.programId
  WHERE p.ownerId = 'e2e-owner'
);
DELETE FROM program_day WHERE programId IN (SELECT id FROM program WHERE ownerId = 'e2e-owner');
DELETE FROM program WHERE ownerId = 'e2e-owner';
DELETE FROM exercise WHERE ownerId = 'e2e-owner';
DELETE FROM session WHERE userId = 'e2e-owner';
DELETE FROM account WHERE userId = 'e2e-owner';
DELETE FROM user WHERE id = 'e2e-owner';
INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt)
VALUES ('e2e-owner', 'E2E Owner', 'e2e@example.test', 1, 0, 0);
INSERT INTO account
  (id, accountId, providerId, issuer, userId, createdAt, updatedAt)
VALUES ('e2e-account', '12345678', 'github', 'github', 'e2e-owner', 0, 0);
INSERT INTO session
  (id, expiresAt, token, createdAt, updatedAt, userId)
VALUES ('e2e-session', 4102444800000, 'e2e-session-token', 0, 0, 'e2e-owner');
INSERT INTO exercise
  (id, ownerId, name, weightMode, unit, minIncrementGrams,
   note, referenceUrl, createdAt, updatedAt)
VALUES ('e2e-exercise', 'e2e-owner', 'E2Eプレス', 'external', 'kg', 1000,
        NULL, NULL, 0, 0);
INSERT INTO program
  (id, ownerId, name, weeks, dayCount, status, createdAt, updatedAt)
VALUES ('e2e-program', 'e2e-owner', 'E2Eプログラム', 2, 1, 'active', 0, 0);
INSERT INTO program_day (id, programId, orderIndex, name)
VALUES ('e2e-day', 'e2e-program', 0, 'Day E2E');
INSERT INTO exercise_slot
  (id, dayId, orderIndex, name, setCount, repMin, repMax,
   targetRpe, restMinSeconds, restMaxSeconds, ruleId)
VALUES ('e2e-slot', 'e2e-day', 0, 'メイン', 1, 5, 8, 8, 60, 90, NULL);
INSERT INTO slot_option (id, slotId, exerciseId, orderIndex)
VALUES ('e2e-option', 'e2e-slot', 'e2e-exercise', 0);
INSERT INTO cycle
  (id, ownerId, programId, clientMutationId, previousCycleId, startDate,
   currentWeek, status, createdAt)
VALUES ('e2e-cycle', 'e2e-owner', 'e2e-program', 'e2e-cycle-mutation', NULL,
        '2026-09-01', 1, 'active', 0);
INSERT INTO cycle_slot_selection
  (id, cycleId, slotId, exerciseId, snapshot, createdAt)
VALUES (
  'e2e-selection',
  'e2e-cycle',
  'e2e-slot',
  'e2e-exercise',
  '{"exercise":{"id":"e2e-exercise","name":"E2Eプレス","weightMode":"external","unit":"kg","minIncrementGrams":1000,"note":null,"referenceUrl":null},"slot":{"id":"e2e-slot","name":"メイン","orderIndex":0,"setCount":1,"repMin":5,"repMax":8,"targetRpe":8,"restMinSeconds":60,"restMaxSeconds":90},"rule":null,"program":{"id":"e2e-program","name":"E2Eプログラム","weeks":2,"dayCount":1},"day":{"id":"e2e-day","name":"Day E2E","orderIndex":0}}',
  0
);
INSERT INTO cycle_target
  (id, cycleId, slotId, week, weightGrams, rep, targetRpe,
   approved, snapshot, createdAt)
VALUES ('e2e-target', 'e2e-cycle', 'e2e-slot', 1, 20000, 5, 8, 1, '{}', 0);
