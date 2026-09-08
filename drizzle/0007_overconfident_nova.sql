CREATE TABLE `device` (
	`id` text PRIMARY KEY NOT NULL,
	`ownerId` text NOT NULL,
	`name` text NOT NULL,
	`lastSyncedAt` integer,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	FOREIGN KEY (`ownerId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `device_ownerId_idx` ON `device` (`ownerId`);--> statement-breakpoint
CREATE TABLE `session_lease` (
	`sessionId` text PRIMARY KEY NOT NULL,
	`deviceId` text NOT NULL,
	`revision` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	FOREIGN KEY (`sessionId`) REFERENCES `workout_session`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`deviceId`) REFERENCES `device`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `session_lease_device_idx` ON `session_lease` (`deviceId`);--> statement-breakpoint
CREATE TABLE `sync_conflict` (
	`id` text PRIMARY KEY NOT NULL,
	`clientMutationId` text NOT NULL,
	`ownerId` text NOT NULL,
	`serverSnapshot` text NOT NULL,
	`clientPayload` text NOT NULL,
	`status` text DEFAULT 'unresolved' NOT NULL,
	`createdAt` integer NOT NULL,
	`resolvedAt` integer,
	FOREIGN KEY (`clientMutationId`) REFERENCES `sync_mutation`(`clientMutationId`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`ownerId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sync_conflict_clientMutationId_unique` ON `sync_conflict` (`clientMutationId`);--> statement-breakpoint
CREATE INDEX `sync_conflict_owner_status_idx` ON `sync_conflict` (`ownerId`,`status`);--> statement-breakpoint
CREATE TABLE `sync_mutation` (
	`clientMutationId` text PRIMARY KEY NOT NULL,
	`ownerId` text NOT NULL,
	`deviceId` text NOT NULL,
	`entityType` text NOT NULL,
	`entityId` text NOT NULL,
	`operation` text NOT NULL,
	`baseRevision` integer NOT NULL,
	`occurredAt` integer NOT NULL,
	`status` text DEFAULT 'applied' NOT NULL,
	`payload` text NOT NULL,
	`result` text,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`ownerId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`deviceId`) REFERENCES `device`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `sync_mutation_owner_occurred_idx` ON `sync_mutation` (`ownerId`,`occurredAt`);--> statement-breakpoint
CREATE INDEX `sync_mutation_entity_idx` ON `sync_mutation` (`entityType`,`entityId`);