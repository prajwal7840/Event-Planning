-- Limits online password guessing for known accounts.
ALTER TABLE app_user
  ADD COLUMN failed_login_count SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  ADD COLUMN locked_until TIMESTAMP NULL DEFAULT NULL;
