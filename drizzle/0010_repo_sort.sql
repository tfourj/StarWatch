ALTER TABLE `user_settings` ADD `remember_repo_sort` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `user_settings` ADD `repo_sort` text DEFAULT 'name' NOT NULL;