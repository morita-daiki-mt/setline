DROP INDEX `account_issuer_accountId_uq`;--> statement-breakpoint
CREATE UNIQUE INDEX `account_providerId_accountId_uq` ON `account` (`providerId`,`accountId`);--> statement-breakpoint
ALTER TABLE `account` DROP COLUMN `issuer`;