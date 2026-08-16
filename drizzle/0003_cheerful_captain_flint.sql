CREATE TABLE `bookingConfirmations` (
	`id` int AUTO_INCREMENT NOT NULL,
	`ownerId` int NOT NULL,
	`appointmentId` int NOT NULL,
	`channel` enum('email','sms') NOT NULL,
	`status` enum('pending_configuration','sent','failed','not_requested') NOT NULL DEFAULT 'pending_configuration',
	`detail` varchar(240),
	`sentAt` bigint,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `bookingConfirmations_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `clients` ADD `phone` varchar(32);--> statement-breakpoint
ALTER TABLE `clients` ADD `smsConsentAt` bigint;--> statement-breakpoint
ALTER TABLE `bookingConfirmations` ADD CONSTRAINT `bookingConfirmations_ownerId_users_id_fk` FOREIGN KEY (`ownerId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `bookingConfirmations` ADD CONSTRAINT `bookingConfirmations_appointmentId_appointments_id_fk` FOREIGN KEY (`appointmentId`) REFERENCES `appointments`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `booking_confirmations_appointment_idx` ON `bookingConfirmations` (`appointmentId`,`channel`);--> statement-breakpoint
CREATE INDEX `booking_confirmations_owner_idx` ON `bookingConfirmations` (`ownerId`,`createdAt`);