CREATE TABLE `calendarConnections` (
	`id` int AUTO_INCREMENT NOT NULL,
	`ownerId` int NOT NULL,
	`provider` enum('google','outlook','icloud') NOT NULL,
	`status` enum('setup_required','connected','attention_required','disconnected') NOT NULL DEFAULT 'setup_required',
	`syncEnabled` boolean NOT NULL DEFAULT false,
	`accountEmail` varchar(320),
	`encryptedCredentials` text,
	`caldavUrl` varchar(512),
	`syncCursor` text,
	`lastSyncedAt` timestamp,
	`webhookExpiresAt` timestamp,
	`lastError` varchar(320),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `calendarConnections_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `calendarConnections` ADD CONSTRAINT `calendarConnections_ownerId_users_id_fk` FOREIGN KEY (`ownerId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `calendar_connections_owner_idx` ON `calendarConnections` (`ownerId`);--> statement-breakpoint
CREATE INDEX `calendar_connections_owner_provider_idx` ON `calendarConnections` (`ownerId`,`provider`);