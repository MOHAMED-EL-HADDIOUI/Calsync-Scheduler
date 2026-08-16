ALTER TABLE `appointments` ADD COLUMN `attendees` text;--> statement-breakpoint
DROP INDEX `appointments_owner_start_idx` ON `appointments`;--> statement-breakpoint
CREATE UNIQUE INDEX `appointments_owner_start_uidx` ON `appointments` (`ownerId`,`startAt`);--> statement-breakpoint
CREATE UNIQUE INDEX `clients_owner_email_uidx` ON `clients` (`ownerId`,`email`);
