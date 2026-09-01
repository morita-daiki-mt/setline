ALTER TABLE `intensity_rule` ADD `weekStart` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `intensity_rule` ADD `weekEnd` integer DEFAULT 52 NOT NULL;--> statement-breakpoint
ALTER TABLE `intensity_rule` ADD `inputKind` text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE `intensity_rule` ADD `excludeFromProgression` integer DEFAULT false NOT NULL;