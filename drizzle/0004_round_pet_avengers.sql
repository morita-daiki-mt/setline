ALTER TABLE `cycle` ADD `clientMutationId` text;--> statement-breakpoint
CREATE UNIQUE INDEX `cycle_owner_client_mutation_uq` ON `cycle` (`ownerId`,`clientMutationId`);