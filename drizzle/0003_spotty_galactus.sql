ALTER TABLE `program_slot` RENAME TO `exercise_slot`;--> statement-breakpoint
PRAGMA defer_foreign_keys=ON;--> statement-breakpoint
CREATE TABLE `__new_exercise_slot` (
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
INSERT INTO `__new_exercise_slot`("id", "dayId", "orderIndex", "name", "setCount", "repMin", "repMax", "targetRpe", "restMinSeconds", "restMaxSeconds", "ruleId") SELECT "id", "dayId", "orderIndex", "name", "setCount", "repMin", "repMax", "targetRpe", "restMinSeconds", "restMaxSeconds", "ruleId" FROM `exercise_slot`;--> statement-breakpoint
UPDATE `cycle`
SET `status` = 'completed'
WHERE `status` = 'active'
  AND EXISTS (
    SELECT 1 FROM `cycle` AS newer
    WHERE newer.`ownerId` = `cycle`.`ownerId`
      AND newer.`status` = 'active'
      AND (
        newer.`createdAt` > `cycle`.`createdAt`
        OR (
          newer.`createdAt` = `cycle`.`createdAt`
          AND newer.`id` > `cycle`.`id`
        )
      )
  );--> statement-breakpoint
CREATE TABLE `__new_cycle_slot_selection` (
	`id` text PRIMARY KEY NOT NULL,
	`cycleId` text NOT NULL,
	`slotId` text NOT NULL,
	`exerciseId` text NOT NULL,
	`snapshot` text NOT NULL,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`cycleId`) REFERENCES `cycle`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`slotId`) REFERENCES `__new_exercise_slot`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`exerciseId`) REFERENCES `exercise`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
INSERT INTO `__new_cycle_slot_selection`("id", "cycleId", "slotId", "exerciseId", "snapshot", "createdAt") SELECT "id", "cycleId", "slotId", "exerciseId", "snapshot", "createdAt" FROM `cycle_slot_selection`;--> statement-breakpoint
DROP TABLE `cycle_slot_selection`;--> statement-breakpoint
ALTER TABLE `__new_cycle_slot_selection` RENAME TO `cycle_slot_selection`;--> statement-breakpoint
CREATE UNIQUE INDEX `cycle_slot_selection_cycle_slot_uq` ON `cycle_slot_selection` (`cycleId`,`slotId`);--> statement-breakpoint
CREATE INDEX `cycle_slot_selection_cycleId_idx` ON `cycle_slot_selection` (`cycleId`);--> statement-breakpoint
CREATE TABLE `__new_cycle_target` (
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
	FOREIGN KEY (`slotId`) REFERENCES `__new_exercise_slot`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
INSERT INTO `__new_cycle_target`("id", "cycleId", "slotId", "week", "weightGrams", "rep", "targetRpe", "approved", "snapshot", "createdAt") SELECT "id", "cycleId", "slotId", "week", "weightGrams", "rep", "targetRpe", "approved", "snapshot", "createdAt" FROM `cycle_target`;--> statement-breakpoint
DROP TABLE `cycle_target`;--> statement-breakpoint
ALTER TABLE `__new_cycle_target` RENAME TO `cycle_target`;--> statement-breakpoint
CREATE UNIQUE INDEX `cycle_target_cycle_week_slot_uq` ON `cycle_target` (`cycleId`,`week`,`slotId`);--> statement-breakpoint
CREATE INDEX `cycle_target_cycleId_week_idx` ON `cycle_target` (`cycleId`,`week`);--> statement-breakpoint
CREATE TABLE `__new_slot_option` (
	`id` text PRIMARY KEY NOT NULL,
	`slotId` text NOT NULL,
	`exerciseId` text NOT NULL,
	`orderIndex` integer NOT NULL,
	FOREIGN KEY (`slotId`) REFERENCES `__new_exercise_slot`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`exerciseId`) REFERENCES `exercise`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_slot_option`("id", "slotId", "exerciseId", "orderIndex") SELECT "id", "slotId", "exerciseId", "orderIndex" FROM `slot_option`;--> statement-breakpoint
DROP TABLE `slot_option`;--> statement-breakpoint
ALTER TABLE `__new_slot_option` RENAME TO `slot_option`;--> statement-breakpoint
CREATE UNIQUE INDEX `slot_option_slot_exercise_uq` ON `slot_option` (`slotId`,`exerciseId`);--> statement-breakpoint
CREATE INDEX `slot_option_slotId_idx` ON `slot_option` (`slotId`);--> statement-breakpoint
DROP TABLE `exercise_slot`;--> statement-breakpoint
ALTER TABLE `__new_exercise_slot` RENAME TO `exercise_slot`;--> statement-breakpoint
CREATE UNIQUE INDEX `exercise_slot_day_order_uq` ON `exercise_slot` (`dayId`,`orderIndex`);--> statement-breakpoint
CREATE INDEX `exercise_slot_dayId_idx` ON `exercise_slot` (`dayId`);--> statement-breakpoint
PRAGMA defer_foreign_keys=OFF;--> statement-breakpoint
CREATE UNIQUE INDEX `cycle_owner_active_uq` ON `cycle` (`ownerId`) WHERE "cycle"."status" = 'active';
