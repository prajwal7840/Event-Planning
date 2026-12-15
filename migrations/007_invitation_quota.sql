-- One row per host per calendar day. Reserving quota inside a transaction makes
-- the limit safe against duplicate requests and concurrent requests.
CREATE TABLE IF NOT EXISTS invitation_send_quota (
  host_id BIGINT UNSIGNED NOT NULL,
  quota_date DATE NOT NULL,
  send_count INT UNSIGNED NOT NULL DEFAULT 0,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (host_id, quota_date),
  CONSTRAINT fk_invitation_quota_host FOREIGN KEY (host_id) REFERENCES app_user(user_id) ON DELETE CASCADE
);
