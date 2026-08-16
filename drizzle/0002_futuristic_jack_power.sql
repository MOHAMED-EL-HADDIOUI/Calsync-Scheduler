CREATE TABLE `bookingPages` (
	`id` int AUTO_INCREMENT NOT NULL,
	`ownerId` int NOT NULL,
	`slug` varchar(80) NOT NULL,
	`title` varchar(160) NOT NULL,
	`isActive` boolean NOT NULL DEFAULT true,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `bookingPages_id` PRIMARY KEY(`id`),
	CONSTRAINT `bookingPages_ownerId_unique` UNIQUE(`ownerId`),
	CONSTRAINT `bookingPages_slug_unique` UNIQUE(`slug`)
);
--> statement-breakpoint
CREATE TABLE `inAppNotifications` (
	`id` int AUTO_INCREMENT NOT NULL,
	`ownerId` int NOT NULL,
	`appointmentId` int,
	`type` enum('upcoming','rescheduled','booking','series') NOT NULL,
	`title` varchar(180) NOT NULL,
	`body` varchar(320) NOT NULL,
	`readAt` bigint,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `inAppNotifications_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `recurringSeries` (
	`id` int AUTO_INCREMENT NOT NULL,
	`seriesKey` varchar(32) NOT NULL,
	`ownerId` int NOT NULL,
	`appointmentTypeId` int,
	`clientId` int,
	`title` varchar(160) NOT NULL,
	`accent` enum('forest','coral','sand') NOT NULL DEFAULT 'forest',
	`frequency` enum('daily','weekly','monthly') NOT NULL,
	`interval` int NOT NULL DEFAULT 1,
	`startsAt` bigint NOT NULL,
	`endsAt` bigint NOT NULL,
	`active` boolean NOT NULL DEFAULT true,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `recurringSeries_id` PRIMARY KEY(`id`),
	CONSTRAINT `recurringSeries_seriesKey_unique` UNIQUE(`seriesKey`)
);
--> statement-breakpoint
ALTER TABLE `appointments` ADD `recurrenceSeriesId` int;--> statement-breakpoint
ALTER TABLE `appointments` ADD `recurrenceOriginalStartAt` bigint;--> statement-breakpoint
ALTER TABLE `appointments` ADD `isRecurrenceException` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `bookingPages` ADD CONSTRAINT `bookingPages_ownerId_users_id_fk` FOREIGN KEY (`ownerId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `inAppNotifications` ADD CONSTRAINT `inAppNotifications_ownerId_users_id_fk` FOREIGN KEY (`ownerId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `inAppNotifications` ADD CONSTRAINT `inAppNotifications_appointmentId_appointments_id_fk` FOREIGN KEY (`appointmentId`) REFERENCES `appointments`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `recurringSeries` ADD CONSTRAINT `recurringSeries_ownerId_users_id_fk` FOREIGN KEY (`ownerId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `recurringSeries` ADD CONSTRAINT `recurringSeries_appointmentTypeId_appointmentTypes_id_fk` FOREIGN KEY (`appointmentTypeId`) REFERENCES `appointmentTypes`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `recurringSeries` ADD CONSTRAINT `recurringSeries_clientId_clients_id_fk` FOREIGN KEY (`clientId`) REFERENCES `clients`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `notifications_owner_created_idx` ON `inAppNotifications` (`ownerId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `recurring_series_owner_idx` ON `recurringSeries` (`ownerId`,`active`);--> statement-breakpoint
ALTER TABLE `appointments` ADD CONSTRAINT `appointments_recurrenceSeriesId_recurringSeries_id_fk` FOREIGN KEY (`recurrenceSeriesId`) REFERENCES `recurringSeries`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `appointments_recurrence_idx` ON `appointments` (`recurrenceSeriesId`,`startAt`);