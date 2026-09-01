CREATE TABLE `session_exercise` (
	`id` text PRIMARY KEY NOT NULL,
	`sessionId` text NOT NULL,
	`slotId` text NOT NULL,
	`exerciseId` text NOT NULL,
	`orderIndex` integer NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`exerciseSnapshot` text NOT NULL,
	`slotSnapshot` text NOT NULL,
	`recommendationSnapshot` text NOT NULL,
	FOREIGN KEY (`sessionId`) REFERENCES `workout_session`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `session_exercise_session_slot_uq` ON `session_exercise` (`sessionId`,`slotId`);--> statement-breakpoint
CREATE INDEX `session_exercise_session_idx` ON `session_exercise` (`sessionId`);--> statement-breakpoint
CREATE TABLE `session_readiness` (
	`sessionId` text PRIMARY KEY NOT NULL,
	`bodyWeightGrams` integer,
	`sleep` integer,
	`fatigue` integer,
	FOREIGN KEY (`sessionId`) REFERENCES `workout_session`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `session_review` (
	`sessionId` text PRIMARY KEY NOT NULL,
	`quickReview` text,
	`note` text,
	FOREIGN KEY (`sessionId`) REFERENCES `workout_session`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `set_log` (
	`id` text PRIMARY KEY NOT NULL,
	`sessionExerciseId` text NOT NULL,
	`kind` text NOT NULL,
	`orderIndex` integer NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`recommendedWeightGrams` integer,
	`recommendedRep` integer,
	`actualWeightGrams` integer,
	`actualRep` integer,
	`leftRep` integer,
	`rightRep` integer,
	`targetRpe` real,
	`rpe` real,
	`restSeconds` integer DEFAULT 0 NOT NULL,
	`restEndsAt` integer,
	`completedAt` integer,
	`skipReason` text,
	`skipNote` text,
	FOREIGN KEY (`sessionExerciseId`) REFERENCES `session_exercise`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `set_log_exercise_kind_order_uq` ON `set_log` (`sessionExerciseId`,`kind`,`orderIndex`);--> statement-breakpoint
CREATE INDEX `set_log_session_exercise_idx` ON `set_log` (`sessionExerciseId`);--> statement-breakpoint
CREATE TABLE `tombstone` (
	`sessionId` text PRIMARY KEY NOT NULL,
	`previousStatus` text NOT NULL,
	`cancelledAt` integer NOT NULL,
	`cancelReason` text NOT NULL,
	`restoredAt` integer,
	FOREIGN KEY (`sessionId`) REFERENCES `workout_session`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `workout_session` (
	`id` text PRIMARY KEY NOT NULL,
	`ownerId` text NOT NULL,
	`cycleId` text NOT NULL,
	`dayId` text NOT NULL,
	`week` integer NOT NULL,
	`status` text DEFAULT 'in-progress' NOT NULL,
	`startedAt` integer NOT NULL,
	`endedAt` integer,
	`restEndsAt` integer,
	`revision` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`ownerId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`cycleId`) REFERENCES `cycle`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`dayId`) REFERENCES `program_day`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `workout_session_owner_started_idx` ON `workout_session` (`ownerId`,`startedAt`);--> statement-breakpoint
CREATE INDEX `workout_session_cycle_week_idx` ON `workout_session` (`cycleId`,`week`);--> statement-breakpoint
CREATE UNIQUE INDEX `workout_session_owner_active_uq` ON `workout_session` (`ownerId`) WHERE "workout_session"."status" IN ('in-progress', 'paused');--> statement-breakpoint
CREATE UNIQUE INDEX `workout_session_cycle_week_day_uq` ON `workout_session` (`cycleId`,`week`,`dayId`) WHERE "workout_session"."status" <> 'cancelled';