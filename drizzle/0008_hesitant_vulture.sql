CREATE TABLE `import_record` (
	`id` text PRIMARY KEY NOT NULL,
	`runId` text NOT NULL,
	`sourceKey` text NOT NULL,
	`entityType` text NOT NULL,
	`entityId` text NOT NULL,
	`sessionId` text NOT NULL,
	`sourceLocation` text NOT NULL,
	`provenance` text NOT NULL,
	FOREIGN KEY (`runId`) REFERENCES `import_run`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`sessionId`) REFERENCES `workout_session`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `import_record_run_source_uq` ON `import_record` (`runId`,`sourceKey`);--> statement-breakpoint
CREATE INDEX `import_record_run_entity_idx` ON `import_record` (`runId`,`entityType`);--> statement-breakpoint
CREATE INDEX `import_record_session_idx` ON `import_record` (`sessionId`);--> statement-breakpoint
CREATE TABLE `import_run` (
	`id` text PRIMARY KEY NOT NULL,
	`ownerId` text NOT NULL,
	`sourceHash` text NOT NULL,
	`schemaVersion` integer NOT NULL,
	`status` text NOT NULL,
	`sessionCount` integer NOT NULL,
	`exerciseCount` integer NOT NULL,
	`setCount` integer NOT NULL,
	`completedSetCount` integer NOT NULL,
	`missingSetCount` integer NOT NULL,
	`techniqueCount` integer NOT NULL,
	`warningSummary` text NOT NULL,
	`createdAt` integer NOT NULL,
	`completedAt` integer,
	FOREIGN KEY (`ownerId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `import_run_owner_hash_uq` ON `import_run` (`ownerId`,`sourceHash`);--> statement-breakpoint
CREATE INDEX `import_run_owner_status_idx` ON `import_run` (`ownerId`,`status`);--> statement-breakpoint
CREATE TABLE `technique_log` (
	`id` text PRIMARY KEY NOT NULL,
	`sessionExerciseId` text NOT NULL,
	`ruleSnapshot` text NOT NULL,
	`status` text NOT NULL,
	`additionalRep` integer,
	`note` text,
	FOREIGN KEY (`sessionExerciseId`) REFERENCES `session_exercise`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `technique_log_session_exercise_idx` ON `technique_log` (`sessionExerciseId`);