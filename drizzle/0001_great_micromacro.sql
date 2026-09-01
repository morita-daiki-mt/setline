CREATE TABLE `cycle` (
	`id` text PRIMARY KEY NOT NULL,
	`ownerId` text NOT NULL,
	`programId` text NOT NULL,
	`previousCycleId` text,
	`startDate` text NOT NULL,
	`currentWeek` integer DEFAULT 1 NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`ownerId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`programId`) REFERENCES `program`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `cycle_ownerId_createdAt_idx` ON `cycle` (`ownerId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `cycle_ownerId_status_idx` ON `cycle` (`ownerId`,`status`);--> statement-breakpoint
CREATE TABLE `cycle_slot_selection` (
	`id` text PRIMARY KEY NOT NULL,
	`cycleId` text NOT NULL,
	`slotId` text NOT NULL,
	`exerciseId` text NOT NULL,
	`snapshot` text NOT NULL,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`cycleId`) REFERENCES `cycle`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`slotId`) REFERENCES `program_slot`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`exerciseId`) REFERENCES `exercise`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cycle_slot_selection_cycle_slot_uq` ON `cycle_slot_selection` (`cycleId`,`slotId`);--> statement-breakpoint
CREATE INDEX `cycle_slot_selection_cycleId_idx` ON `cycle_slot_selection` (`cycleId`);--> statement-breakpoint
CREATE TABLE `cycle_target` (
	`id` text PRIMARY KEY NOT NULL,
	`cycleId` text NOT NULL,
	`slotId` text NOT NULL,
	`week` integer NOT NULL,
	`weightGrams` integer NOT NULL,
	`rep` integer NOT NULL,
	`targetRpe` real,
	`approved` integer DEFAULT false NOT NULL,
	`snapshot` text NOT NULL,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`cycleId`) REFERENCES `cycle`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`slotId`) REFERENCES `program_slot`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cycle_target_cycle_week_slot_uq` ON `cycle_target` (`cycleId`,`week`,`slotId`);--> statement-breakpoint
CREATE INDEX `cycle_target_cycleId_week_idx` ON `cycle_target` (`cycleId`,`week`);--> statement-breakpoint
CREATE TABLE `exercise` (
	`id` text PRIMARY KEY NOT NULL,
	`ownerId` text NOT NULL,
	`name` text NOT NULL,
	`weightMode` text NOT NULL,
	`unit` text DEFAULT 'kg' NOT NULL,
	`minIncrementGrams` integer NOT NULL,
	`note` text,
	`referenceUrl` text,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	FOREIGN KEY (`ownerId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `exercise_ownerId_idx` ON `exercise` (`ownerId`);--> statement-breakpoint
CREATE TABLE `intensity_rule` (
	`id` text PRIMARY KEY NOT NULL,
	`ownerId` text NOT NULL,
	`name` text NOT NULL,
	`definition` text NOT NULL,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	FOREIGN KEY (`ownerId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `intensity_rule_ownerId_idx` ON `intensity_rule` (`ownerId`);--> statement-breakpoint
CREATE TABLE `program` (
	`id` text PRIMARY KEY NOT NULL,
	`ownerId` text NOT NULL,
	`name` text NOT NULL,
	`weeks` integer NOT NULL,
	`dayCount` integer NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	FOREIGN KEY (`ownerId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `program_ownerId_idx` ON `program` (`ownerId`);--> statement-breakpoint
CREATE TABLE `program_day` (
	`id` text PRIMARY KEY NOT NULL,
	`programId` text NOT NULL,
	`orderIndex` integer NOT NULL,
	`name` text NOT NULL,
	FOREIGN KEY (`programId`) REFERENCES `program`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `program_day_program_order_uq` ON `program_day` (`programId`,`orderIndex`);--> statement-breakpoint
CREATE TABLE `program_slot` (
	`id` text PRIMARY KEY NOT NULL,
	`dayId` text NOT NULL,
	`orderIndex` integer NOT NULL,
	`name` text NOT NULL,
	`setCount` integer NOT NULL,
	`repMin` integer NOT NULL,
	`repMax` integer NOT NULL,
	`targetRpe` real,
	`restMinSeconds` integer NOT NULL,
	`restMaxSeconds` integer NOT NULL,
	`ruleId` text,
	FOREIGN KEY (`dayId`) REFERENCES `program_day`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`ruleId`) REFERENCES `intensity_rule`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `program_slot_day_order_uq` ON `program_slot` (`dayId`,`orderIndex`);--> statement-breakpoint
CREATE INDEX `program_slot_dayId_idx` ON `program_slot` (`dayId`);--> statement-breakpoint
CREATE TABLE `slot_option` (
	`id` text PRIMARY KEY NOT NULL,
	`slotId` text NOT NULL,
	`exerciseId` text NOT NULL,
	`orderIndex` integer NOT NULL,
	FOREIGN KEY (`slotId`) REFERENCES `program_slot`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`exerciseId`) REFERENCES `exercise`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `slot_option_slot_exercise_uq` ON `slot_option` (`slotId`,`exerciseId`);--> statement-breakpoint
CREATE INDEX `slot_option_slotId_idx` ON `slot_option` (`slotId`);