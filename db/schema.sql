
/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!50503 SET NAMES utf8mb4 */;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;
/*!40103 SET TIME_ZONE='+00:00' */;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;
/*!40111 SET @OLD_SQL_NOTES=@@SQL_NOTES, SQL_NOTES=0 */;
DROP TABLE IF EXISTS `account_token`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `account_token` (
  `token_id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL,
  `token_hash` char(64) NOT NULL,
  `token_type` enum('EMAIL_VERIFICATION','PASSWORD_RESET') NOT NULL,
  `expires_at` timestamp NOT NULL,
  `used_at` timestamp NULL DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`token_id`),
  UNIQUE KEY `token_hash` (`token_hash`),
  KEY `idx_account_token_lookup` (`token_hash`,`token_type`,`expires_at`),
  KEY `fk_account_token_user` (`user_id`),
  CONSTRAINT `fk_account_token_user` FOREIGN KEY (`user_id`) REFERENCES `app_user` (`user_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `app_user`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `app_user` (
  `user_id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `name` varchar(120) NOT NULL,
  `email` varchar(254) NOT NULL,
  `password_hash` varchar(255) NOT NULL,
  `role` enum('HOST','VENDOR','INVITEE') NOT NULL,
  `age` smallint unsigned DEFAULT NULL,
  `phone` varchar(30) DEFAULT NULL,
  `city` varchar(100) DEFAULT NULL,
  `share_phone_with_invitees` tinyint(1) NOT NULL DEFAULT '0',
  `email_verified_at` timestamp NULL DEFAULT NULL,
  `password_changed_at` timestamp NULL DEFAULT NULL,
  `failed_login_count` smallint unsigned NOT NULL DEFAULT '0',
  `locked_until` timestamp NULL DEFAULT NULL,
  PRIMARY KEY (`user_id`),
  UNIQUE KEY `uq_app_user_email` (`email`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!50003 SET @saved_cs_client      = @@character_set_client */ ;
/*!50003 SET @saved_cs_results     = @@character_set_results */ ;
/*!50003 SET @saved_col_connection = @@collation_connection */ ;
/*!50003 SET character_set_client  = utf8mb4 */ ;
/*!50003 SET character_set_results = utf8mb4 */ ;
/*!50003 SET collation_connection  = utf8mb4_0900_ai_ci */ ;
/*!50003 SET @saved_sql_mode       = @@sql_mode */ ;
/*!50003 SET sql_mode              = 'ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION' */ ;
DELIMITER ;;
/*!50003 CREATE*/ /*!50017*/ /*!50003 TRIGGER `trg_app_user_bu` BEFORE UPDATE ON `app_user` FOR EACH ROW BEGIN
  IF NOT (OLD.role <=> NEW.role) THEN
    IF EXISTS (SELECT 1 FROM `event` WHERE host_id = OLD.user_id) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Cannot change role: user hosts events';
    END IF;
    IF EXISTS (SELECT 1 FROM vendor_profile WHERE vendor_id = OLD.user_id) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Cannot change role: user has a vendor profile';
    END IF;
  END IF;
END */;;
DELIMITER ;
/*!50003 SET sql_mode              = @saved_sql_mode */ ;
/*!50003 SET character_set_client  = @saved_cs_client */ ;
/*!50003 SET character_set_results = @saved_cs_results */ ;
/*!50003 SET collation_connection  = @saved_col_connection */ ;
DROP TABLE IF EXISTS `audit_log`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `audit_log` (
  `audit_id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned DEFAULT NULL,
  `action` varchar(80) NOT NULL,
  `outcome` enum('SUCCESS','FAILURE') NOT NULL,
  `ip_address` varchar(64) DEFAULT NULL,
  `metadata` json DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`audit_id`),
  KEY `idx_audit_user_time` (`user_id`,`created_at`),
  KEY `idx_audit_action_time` (`action`,`created_at`),
  CONSTRAINT `fk_audit_user` FOREIGN KEY (`user_id`) REFERENCES `app_user` (`user_id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `auth_session`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `auth_session` (
  `session_id` char(36) NOT NULL,
  `user_id` bigint unsigned NOT NULL,
  `expires_at` timestamp NOT NULL,
  `revoked_at` timestamp NULL DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `last_seen_at` timestamp NULL DEFAULT NULL,
  PRIMARY KEY (`session_id`),
  KEY `idx_auth_session_user` (`user_id`),
  KEY `idx_auth_session_expiry` (`expires_at`),
  CONSTRAINT `fk_auth_session_user` FOREIGN KEY (`user_id`) REFERENCES `app_user` (`user_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `availability_slot`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `availability_slot` (
  `slot_id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `venue_id` bigint unsigned DEFAULT NULL,
  `offering_id` bigint unsigned DEFAULT NULL,
  `start_datetime` datetime NOT NULL,
  `end_datetime` datetime NOT NULL,
  `availability_status` enum('AVAILABLE','BLOCKED') NOT NULL DEFAULT 'AVAILABLE',
  PRIMARY KEY (`slot_id`),
  KEY `idx_slot_venue_time` (`venue_id`,`availability_status`,`start_datetime`,`end_datetime`),
  KEY `idx_slot_offering_time` (`offering_id`,`availability_status`,`start_datetime`,`end_datetime`),
  CONSTRAINT `fk_slot_offering` FOREIGN KEY (`offering_id`) REFERENCES `vendor_offering` (`offering_id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_slot_venue` FOREIGN KEY (`venue_id`) REFERENCES `venue` (`venue_id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_slot_range` CHECK ((`end_datetime` > `start_datetime`)),
  CONSTRAINT `chk_slot_resource` CHECK (((`venue_id` is null) <> (`offering_id` is null)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `booking`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `booking` (
  `booking_id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `event_id` bigint unsigned NOT NULL,
  `venue_id` bigint unsigned DEFAULT NULL,
  `offering_id` bigint unsigned DEFAULT NULL,
  `start_datetime` datetime NOT NULL,
  `end_datetime` datetime NOT NULL,
  `agreed_price` decimal(12,2) DEFAULT NULL,
  `status` enum('PENDING','CONFIRMED','REJECTED','CANCELLED') NOT NULL DEFAULT 'PENDING',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`booking_id`),
  KEY `idx_booking_event` (`event_id`),
  KEY `idx_booking_venue_time` (`venue_id`,`status`,`start_datetime`,`end_datetime`),
  KEY `idx_booking_offering_time` (`offering_id`,`status`,`start_datetime`,`end_datetime`),
  KEY `idx_booking_status` (`status`),
  CONSTRAINT `fk_booking_event` FOREIGN KEY (`event_id`) REFERENCES `event` (`event_id`) ON DELETE CASCADE,
  CONSTRAINT `fk_booking_offering` FOREIGN KEY (`offering_id`) REFERENCES `vendor_offering` (`offering_id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_booking_venue` FOREIGN KEY (`venue_id`) REFERENCES `venue` (`venue_id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_booking_agreed` CHECK (((`status` <> _utf8mb4'CONFIRMED') or (`agreed_price` is not null))),
  CONSTRAINT `chk_booking_price` CHECK (((`agreed_price` is null) or (`agreed_price` >= 0))),
  CONSTRAINT `chk_booking_range` CHECK ((`end_datetime` > `start_datetime`)),
  CONSTRAINT `chk_booking_resource` CHECK (((`venue_id` is null) <> (`offering_id` is null)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!50003 SET @saved_cs_client      = @@character_set_client */ ;
/*!50003 SET @saved_cs_results     = @@character_set_results */ ;
/*!50003 SET @saved_col_connection = @@collation_connection */ ;
/*!50003 SET character_set_client  = utf8mb4 */ ;
/*!50003 SET character_set_results = utf8mb4 */ ;
/*!50003 SET collation_connection  = utf8mb4_0900_ai_ci */ ;
/*!50003 SET @saved_sql_mode       = @@sql_mode */ ;
/*!50003 SET sql_mode              = 'ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION' */ ;
DELIMITER ;;
/*!50003 CREATE*/ /*!50017*/ /*!50003 TRIGGER `trg_booking_bi` BEFORE INSERT ON `booking` FOR EACH ROW BEGIN
  IF NEW.status = 'CONFIRMED' THEN
    CALL sp_assert_booking_confirmable(
      0, NEW.event_id, NEW.venue_id, NEW.offering_id,
      NEW.start_datetime, NEW.end_datetime);
  END IF;
END */;;
DELIMITER ;
/*!50003 SET sql_mode              = @saved_sql_mode */ ;
/*!50003 SET character_set_client  = @saved_cs_client */ ;
/*!50003 SET character_set_results = @saved_cs_results */ ;
/*!50003 SET collation_connection  = @saved_col_connection */ ;
/*!50003 SET @saved_cs_client      = @@character_set_client */ ;
/*!50003 SET @saved_cs_results     = @@character_set_results */ ;
/*!50003 SET @saved_col_connection = @@collation_connection */ ;
/*!50003 SET character_set_client  = utf8mb4 */ ;
/*!50003 SET character_set_results = utf8mb4 */ ;
/*!50003 SET collation_connection  = utf8mb4_0900_ai_ci */ ;
/*!50003 SET @saved_sql_mode       = @@sql_mode */ ;
/*!50003 SET sql_mode              = 'ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION' */ ;
DELIMITER ;;
/*!50003 CREATE*/ /*!50017*/ /*!50003 TRIGGER `trg_booking_bu` BEFORE UPDATE ON `booking` FOR EACH ROW BEGIN
  IF OLD.status <> NEW.status THEN
    IF OLD.status IN ('REJECTED','CANCELLED') THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Rejected or cancelled bookings cannot change status';
    END IF;
    IF OLD.status = 'CONFIRMED' AND NEW.status <> 'CANCELLED' THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A confirmed booking can only be cancelled';
    END IF;
  END IF;

  IF NEW.status = 'CONFIRMED'
     AND ( OLD.status <> 'CONFIRMED'
        OR NOT (OLD.venue_id       <=> NEW.venue_id)
        OR NOT (OLD.offering_id    <=> NEW.offering_id)
        OR NOT (OLD.start_datetime <=> NEW.start_datetime)
        OR NOT (OLD.end_datetime   <=> NEW.end_datetime) ) THEN
    CALL sp_assert_booking_confirmable(
      NEW.booking_id, NEW.event_id, NEW.venue_id, NEW.offering_id,
      NEW.start_datetime, NEW.end_datetime);
  END IF;
END */;;
DELIMITER ;
/*!50003 SET sql_mode              = @saved_sql_mode */ ;
/*!50003 SET character_set_client  = @saved_cs_client */ ;
/*!50003 SET character_set_results = @saved_cs_results */ ;
/*!50003 SET collation_connection  = @saved_col_connection */ ;
DROP TABLE IF EXISTS `event`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `event` (
  `event_id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `host_id` bigint unsigned NOT NULL,
  `name` varchar(150) NOT NULL,
  `event_type` varchar(80) NOT NULL,
  `event_date` date NOT NULL,
  `start_time` time NOT NULL,
  `duration_hours` decimal(5,2) NOT NULL,
  `attendee_count` int unsigned NOT NULL,
  `budget` decimal(12,2) NOT NULL,
  `status` enum('DRAFT','PLANNING','CONFIRMED','COMPLETED','CANCELLED') NOT NULL DEFAULT 'DRAFT',
  PRIMARY KEY (`event_id`),
  KEY `idx_event_host_date` (`host_id`,`event_date`),
  KEY `idx_event_date` (`event_date`),
  KEY `idx_event_status` (`status`),
  CONSTRAINT `fk_event_host` FOREIGN KEY (`host_id`) REFERENCES `app_user` (`user_id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_event_attendees` CHECK ((`attendee_count` > 0)),
  CONSTRAINT `chk_event_budget` CHECK ((`budget` >= 0)),
  CONSTRAINT `chk_event_duration` CHECK ((`duration_hours` > 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!50003 SET @saved_cs_client      = @@character_set_client */ ;
/*!50003 SET @saved_cs_results     = @@character_set_results */ ;
/*!50003 SET @saved_col_connection = @@collation_connection */ ;
/*!50003 SET character_set_client  = utf8mb4 */ ;
/*!50003 SET character_set_results = utf8mb4 */ ;
/*!50003 SET collation_connection  = utf8mb4_0900_ai_ci */ ;
/*!50003 SET @saved_sql_mode       = @@sql_mode */ ;
/*!50003 SET sql_mode              = 'ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION' */ ;
DELIMITER ;;
/*!50003 CREATE*/ /*!50017*/ /*!50003 TRIGGER `trg_event_bi` BEFORE INSERT ON `event` FOR EACH ROW BEGIN
  DECLARE v_role VARCHAR(10);
  SELECT CAST(role AS CHAR) INTO v_role FROM app_user WHERE user_id = NEW.host_id;
  IF v_role IS NULL OR v_role <> 'HOST' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Event host must be a user with the HOST role';
  END IF;
END */;;
DELIMITER ;
/*!50003 SET sql_mode              = @saved_sql_mode */ ;
/*!50003 SET character_set_client  = @saved_cs_client */ ;
/*!50003 SET character_set_results = @saved_cs_results */ ;
/*!50003 SET collation_connection  = @saved_col_connection */ ;
/*!50003 SET @saved_cs_client      = @@character_set_client */ ;
/*!50003 SET @saved_cs_results     = @@character_set_results */ ;
/*!50003 SET @saved_col_connection = @@collation_connection */ ;
/*!50003 SET character_set_client  = utf8mb4 */ ;
/*!50003 SET character_set_results = utf8mb4 */ ;
/*!50003 SET collation_connection  = utf8mb4_0900_ai_ci */ ;
/*!50003 SET @saved_sql_mode       = @@sql_mode */ ;
/*!50003 SET sql_mode              = 'ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION' */ ;
DELIMITER ;;
/*!50003 CREATE*/ /*!50017*/ /*!50003 TRIGGER `trg_event_bu` BEFORE UPDATE ON `event` FOR EACH ROW BEGIN
  DECLARE v_role VARCHAR(10);
  IF NOT (OLD.host_id <=> NEW.host_id) THEN
    SELECT CAST(role AS CHAR) INTO v_role FROM app_user WHERE user_id = NEW.host_id;
    IF v_role IS NULL OR v_role <> 'HOST' THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Event host must be a user with the HOST role';
    END IF;
  END IF;
END */;;
DELIMITER ;
/*!50003 SET sql_mode              = @saved_sql_mode */ ;
/*!50003 SET character_set_client  = @saved_cs_client */ ;
/*!50003 SET character_set_results = @saved_cs_results */ ;
/*!50003 SET collation_connection  = @saved_col_connection */ ;
DROP TABLE IF EXISTS `expense`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `expense` (
  `expense_id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `event_id` bigint unsigned NOT NULL,
  `booking_id` bigint unsigned DEFAULT NULL,
  `description` varchar(255) NOT NULL,
  `amount` decimal(12,2) NOT NULL,
  `expense_date` date DEFAULT NULL,
  PRIMARY KEY (`expense_id`),
  KEY `idx_expense_event` (`event_id`),
  KEY `idx_expense_booking` (`booking_id`),
  CONSTRAINT `fk_expense_booking` FOREIGN KEY (`booking_id`) REFERENCES `booking` (`booking_id`) ON DELETE SET NULL,
  CONSTRAINT `fk_expense_event` FOREIGN KEY (`event_id`) REFERENCES `event` (`event_id`) ON DELETE CASCADE,
  CONSTRAINT `chk_expense_amount` CHECK ((`amount` >= 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `invitation`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `invitation` (
  `invitation_id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `event_id` bigint unsigned NOT NULL,
  `invitee_user_id` bigint unsigned DEFAULT NULL,
  `invitee_name` varchar(120) DEFAULT NULL,
  `invitee_email` varchar(254) NOT NULL,
  `rsvp_status` enum('PENDING','ACCEPTED','DECLINED') NOT NULL DEFAULT 'PENDING',
  `sent_at` datetime DEFAULT NULL,
  `responded_at` datetime DEFAULT NULL,
  `delivery_status` varchar(20) NOT NULL DEFAULT 'PENDING',
  `delivery_error` varchar(255) DEFAULT NULL,
  `reminder_sent_at` timestamp NULL DEFAULT NULL,
  PRIMARY KEY (`invitation_id`),
  UNIQUE KEY `uq_invitation_event_email` (`event_id`,`invitee_email`),
  UNIQUE KEY `uq_invitation_event_user` (`event_id`,`invitee_user_id`),
  KEY `idx_invitation_event_rsvp` (`event_id`,`rsvp_status`),
  KEY `idx_invitation_user` (`invitee_user_id`),
  CONSTRAINT `fk_invitation_event` FOREIGN KEY (`event_id`) REFERENCES `event` (`event_id`) ON DELETE CASCADE,
  CONSTRAINT `fk_invitation_user` FOREIGN KEY (`invitee_user_id`) REFERENCES `app_user` (`user_id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `invitation_send_quota`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `invitation_send_quota` (
  `host_id` bigint unsigned NOT NULL,
  `quota_date` date NOT NULL,
  `send_count` int unsigned NOT NULL DEFAULT '0',
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`host_id`,`quota_date`),
  CONSTRAINT `fk_invitation_quota_host` FOREIGN KEY (`host_id`) REFERENCES `app_user` (`user_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `notification`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `notification` (
  `notification_id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL,
  `message` text NOT NULL,
  `notification_type` varchar(60) NOT NULL,
  `is_read` tinyint(1) NOT NULL DEFAULT '0',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`notification_id`),
  KEY `idx_notification_inbox` (`user_id`,`is_read`,`created_at`),
  CONSTRAINT `fk_notification_user` FOREIGN KEY (`user_id`) REFERENCES `app_user` (`user_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `schema_migration`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `schema_migration` (
  `migration_name` varchar(255) NOT NULL,
  `applied_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`migration_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `v_event_budget_summary`;
/*!50001 DROP VIEW IF EXISTS `v_event_budget_summary`*/;
SET @saved_cs_client     = @@character_set_client;
/*!50503 SET character_set_client = utf8mb4 */;
/*!50001 CREATE VIEW `v_event_budget_summary` AS SELECT 
 1 AS `event_id`,
 1 AS `host_id`,
 1 AS `name`,
 1 AS `budget`,
 1 AS `booking_costs`,
 1 AS `event_level_expenses`,
 1 AS `committed_total`,
 1 AS `budget_remaining`,
 1 AS `is_over_budget`*/;
SET character_set_client = @saved_cs_client;
DROP TABLE IF EXISTS `v_invitee_event`;
/*!50001 DROP VIEW IF EXISTS `v_invitee_event`*/;
SET @saved_cs_client     = @@character_set_client;
/*!50503 SET character_set_client = utf8mb4 */;
/*!50001 CREATE VIEW `v_invitee_event` AS SELECT 
 1 AS `invitation_id`,
 1 AS `invitee_user_id`,
 1 AS `invitee_email`,
 1 AS `rsvp_status`,
 1 AS `event_id`,
 1 AS `event_name`,
 1 AS `event_type`,
 1 AS `event_date`,
 1 AS `start_time`,
 1 AS `duration_hours`*/;
SET character_set_client = @saved_cs_client;
DROP TABLE IF EXISTS `vendor_offering`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `vendor_offering` (
  `offering_id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `vendor_id` bigint unsigned NOT NULL,
  `category` varchar(80) NOT NULL,
  `offering_type` enum('SERVICE','PRODUCT','PACKAGE') NOT NULL,
  `name` varchar(160) NOT NULL,
  `description` text,
  `price` decimal(12,2) DEFAULT NULL,
  `pricing_unit` varchar(40) DEFAULT NULL,
  `min_capacity` int unsigned DEFAULT NULL,
  `max_capacity` int unsigned DEFAULT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT '1',
  PRIMARY KEY (`offering_id`),
  KEY `idx_offering_vendor` (`vendor_id`),
  KEY `idx_offering_search` (`category`,`is_active`),
  CONSTRAINT `fk_offering_vendor` FOREIGN KEY (`vendor_id`) REFERENCES `vendor_profile` (`vendor_id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_offering_cap` CHECK (((`min_capacity` is null) or (`max_capacity` is null) or (`min_capacity` <= `max_capacity`))),
  CONSTRAINT `chk_offering_price` CHECK (((`price` is null) or (`price` >= 0))),
  CONSTRAINT `chk_offering_unit` CHECK (((`price` is null) or (`pricing_unit` is not null)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `vendor_profile`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `vendor_profile` (
  `vendor_id` bigint unsigned NOT NULL,
  `business_name` varchar(160) NOT NULL,
  `description` text,
  `business_location` varchar(255) DEFAULT NULL,
  PRIMARY KEY (`vendor_id`),
  CONSTRAINT `fk_vendor_profile_user` FOREIGN KEY (`vendor_id`) REFERENCES `app_user` (`user_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!50003 SET @saved_cs_client      = @@character_set_client */ ;
/*!50003 SET @saved_cs_results     = @@character_set_results */ ;
/*!50003 SET @saved_col_connection = @@collation_connection */ ;
/*!50003 SET character_set_client  = utf8mb4 */ ;
/*!50003 SET character_set_results = utf8mb4 */ ;
/*!50003 SET collation_connection  = utf8mb4_0900_ai_ci */ ;
/*!50003 SET @saved_sql_mode       = @@sql_mode */ ;
/*!50003 SET sql_mode              = 'ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION' */ ;
DELIMITER ;;
/*!50003 CREATE*/ /*!50017*/ /*!50003 TRIGGER `trg_vendor_profile_bi` BEFORE INSERT ON `vendor_profile` FOR EACH ROW BEGIN
  DECLARE v_role VARCHAR(10);
  SELECT CAST(role AS CHAR) INTO v_role FROM app_user WHERE user_id = NEW.vendor_id;
  IF v_role IS NULL OR v_role <> 'VENDOR' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Vendor profile requires a user with the VENDOR role';
  END IF;
END */;;
DELIMITER ;
/*!50003 SET sql_mode              = @saved_sql_mode */ ;
/*!50003 SET character_set_client  = @saved_cs_client */ ;
/*!50003 SET character_set_results = @saved_cs_results */ ;
/*!50003 SET collation_connection  = @saved_col_connection */ ;
DROP TABLE IF EXISTS `venue`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `venue` (
  `venue_id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `vendor_id` bigint unsigned NOT NULL,
  `name` varchar(160) NOT NULL,
  `address` varchar(500) NOT NULL,
  `capacity` int unsigned NOT NULL,
  `facilities` json DEFAULT NULL,
  `base_price` decimal(12,2) DEFAULT NULL,
  PRIMARY KEY (`venue_id`),
  KEY `idx_venue_vendor` (`vendor_id`),
  KEY `idx_venue_capacity` (`capacity`),
  CONSTRAINT `fk_venue_vendor` FOREIGN KEY (`vendor_id`) REFERENCES `vendor_profile` (`vendor_id`) ON DELETE RESTRICT,
  CONSTRAINT `chk_venue_capacity` CHECK ((`capacity` > 0)),
  CONSTRAINT `chk_venue_price` CHECK (((`base_price` is null) or (`base_price` >= 0)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!50003 DROP PROCEDURE IF EXISTS `sp_assert_booking_confirmable` */;
/*!50003 SET @saved_cs_client      = @@character_set_client */ ;
/*!50003 SET @saved_cs_results     = @@character_set_results */ ;
/*!50003 SET @saved_col_connection = @@collation_connection */ ;
/*!50003 SET character_set_client  = utf8mb4 */ ;
/*!50003 SET character_set_results = utf8mb4 */ ;
/*!50003 SET collation_connection  = utf8mb4_0900_ai_ci */ ;
/*!50003 SET @saved_sql_mode       = @@sql_mode */ ;
/*!50003 SET sql_mode              = 'ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION' */ ;
DELIMITER ;;
CREATE PROCEDURE `sp_assert_booking_confirmable`(
  IN p_booking_id  BIGINT UNSIGNED,
  IN p_event_id    BIGINT UNSIGNED,
  IN p_venue_id    BIGINT UNSIGNED,
  IN p_offering_id BIGINT UNSIGNED,
  IN p_start       DATETIME,
  IN p_end         DATETIME
)
SQL SECURITY INVOKER
BEGIN
  DECLARE v_attendees INT UNSIGNED;
  DECLARE v_min       INT UNSIGNED;
  DECLARE v_max       INT UNSIGNED;
  DECLARE v_count     INT DEFAULT 0;

  SELECT attendee_count INTO v_attendees FROM `event` WHERE event_id = p_event_id;

  IF p_venue_id IS NOT NULL THEN
    SELECT capacity INTO v_max FROM venue WHERE venue_id = p_venue_id;
    IF v_attendees > v_max THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Attendee count exceeds venue capacity';
    END IF;
  ELSE
    SELECT min_capacity, max_capacity INTO v_min, v_max
      FROM vendor_offering WHERE offering_id = p_offering_id;
    IF v_max IS NOT NULL AND v_attendees > v_max THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Attendee count exceeds offering maximum capacity';
    END IF;
    IF v_min IS NOT NULL AND v_attendees < v_min THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Attendee count is below offering minimum capacity';
    END IF;
  END IF;

  SELECT COUNT(*) INTO v_count
    FROM booking
   WHERE venue_id <=> p_venue_id AND offering_id <=> p_offering_id
     AND status = 'CONFIRMED' AND booking_id <> p_booking_id
     AND start_datetime < p_end AND end_datetime > p_start;
  IF v_count > 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Overlaps an existing confirmed booking';
  END IF;

  SELECT COUNT(*) INTO v_count
    FROM availability_slot
   WHERE venue_id <=> p_venue_id AND offering_id <=> p_offering_id
     AND availability_status = 'BLOCKED'
     AND start_datetime < p_end AND end_datetime > p_start;
  IF v_count > 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Requested period overlaps a blocked slot';
  END IF;

  SELECT COUNT(*) INTO v_count
    FROM availability_slot
   WHERE venue_id <=> p_venue_id AND offering_id <=> p_offering_id
     AND availability_status = 'AVAILABLE'
     AND start_datetime <= p_start AND end_datetime >= p_end;
  IF v_count = 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'No available slot covers the requested period';
  END IF;
END ;;
DELIMITER ;
/*!50003 SET sql_mode              = @saved_sql_mode */ ;
/*!50003 SET character_set_client  = @saved_cs_client */ ;
/*!50003 SET character_set_results = @saved_cs_results */ ;
/*!50003 SET collation_connection  = @saved_col_connection */ ;
/*!50003 DROP PROCEDURE IF EXISTS `sp_confirm_booking` */;
/*!50003 SET @saved_cs_client      = @@character_set_client */ ;
/*!50003 SET @saved_cs_results     = @@character_set_results */ ;
/*!50003 SET @saved_col_connection = @@collation_connection */ ;
/*!50003 SET character_set_client  = utf8mb4 */ ;
/*!50003 SET character_set_results = utf8mb4 */ ;
/*!50003 SET collation_connection  = utf8mb4_0900_ai_ci */ ;
/*!50003 SET @saved_sql_mode       = @@sql_mode */ ;
/*!50003 SET sql_mode              = 'ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION' */ ;
DELIMITER ;;
CREATE PROCEDURE `sp_confirm_booking`(
  IN p_booking_id   BIGINT UNSIGNED,
  IN p_agreed_price DECIMAL(12,2)
)
SQL SECURITY INVOKER
BEGIN
  DECLARE v_found    INT DEFAULT 0;
  DECLARE v_status   VARCHAR(20);
  DECLARE v_venue    BIGINT UNSIGNED;
  DECLARE v_offering BIGINT UNSIGNED;
  DECLARE v_current  DECIMAL(12,2);
  DECLARE v_listing  DECIMAL(12,2);
  DECLARE v_price    DECIMAL(12,2);
  DECLARE v_lock     BIGINT UNSIGNED;

  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    ROLLBACK;
    RESIGNAL;
  END;

  START TRANSACTION;

  SELECT COUNT(*), MAX(CAST(status AS CHAR)), MAX(venue_id), MAX(offering_id), MAX(agreed_price)
    INTO v_found, v_status, v_venue, v_offering, v_current
    FROM booking
   WHERE booking_id = p_booking_id
  FOR UPDATE;

  IF v_found = 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Booking not found';
  END IF;
  IF v_status <> 'PENDING' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Only pending bookings can be confirmed';
  END IF;

  IF v_venue IS NOT NULL THEN
    SELECT venue_id, base_price INTO v_lock, v_listing
      FROM venue WHERE venue_id = v_venue FOR UPDATE;
  ELSE
    SELECT offering_id, price INTO v_lock, v_listing
      FROM vendor_offering WHERE offering_id = v_offering FOR UPDATE;
  END IF;

  SET v_price = COALESCE(p_agreed_price, v_current, v_listing);
  IF v_price IS NULL THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'No price available: pass an agreed price or set a listing price';
  END IF;

  UPDATE booking
     SET status = 'CONFIRMED', agreed_price = v_price
   WHERE booking_id = p_booking_id;

  COMMIT;
END ;;
DELIMITER ;
/*!50003 SET sql_mode              = @saved_sql_mode */ ;
/*!50003 SET character_set_client  = @saved_cs_client */ ;
/*!50003 SET character_set_results = @saved_cs_results */ ;
/*!50003 SET collation_connection  = @saved_col_connection */ ;
/*!50001 DROP VIEW IF EXISTS `v_event_budget_summary`*/;
/*!50001 SET @saved_cs_client          = @@character_set_client */;
/*!50001 SET @saved_cs_results         = @@character_set_results */;
/*!50001 SET @saved_col_connection     = @@collation_connection */;
/*!50001 SET character_set_client      = utf8mb4 */;
/*!50001 SET character_set_results     = utf8mb4 */;
/*!50001 SET collation_connection      = utf8mb4_unicode_ci */;
/*!50001 CREATE ALGORITHM=UNDEFINED */
/*!50013 SQL SECURITY INVOKER */
/*!50001 VIEW `v_event_budget_summary` AS select `e`.`event_id` AS `event_id`,`e`.`host_id` AS `host_id`,`e`.`name` AS `name`,`e`.`budget` AS `budget`,coalesce(`bc`.`total`,0) AS `booking_costs`,coalesce(`el`.`total`,0) AS `event_level_expenses`,(coalesce(`bc`.`total`,0) + coalesce(`el`.`total`,0)) AS `committed_total`,(`e`.`budget` - (coalesce(`bc`.`total`,0) + coalesce(`el`.`total`,0))) AS `budget_remaining`,((coalesce(`bc`.`total`,0) + coalesce(`el`.`total`,0)) > `e`.`budget`) AS `is_over_budget` from ((`event` `e` left join (select `costs`.`event_id` AS `event_id`,sum(`costs`.`cost`) AS `total` from (select `b`.`event_id` AS `event_id`,`b`.`booking_id` AS `booking_id`,greatest((case when (`b`.`status` in ('PENDING','CONFIRMED')) then coalesce(`b`.`agreed_price`,`v`.`base_price`,`vo`.`price`,0) else 0 end),coalesce(sum(`x`.`amount`),0)) AS `cost` from (((`booking` `b` left join `venue` `v` on((`v`.`venue_id` = `b`.`venue_id`))) left join `vendor_offering` `vo` on((`vo`.`offering_id` = `b`.`offering_id`))) left join `expense` `x` on((`x`.`booking_id` = `b`.`booking_id`))) group by `b`.`event_id`,`b`.`booking_id`,`b`.`status`,`b`.`agreed_price`,`v`.`base_price`,`vo`.`price`) `costs` group by `costs`.`event_id`) `bc` on((`bc`.`event_id` = `e`.`event_id`))) left join (select `expense`.`event_id` AS `event_id`,sum(`expense`.`amount`) AS `total` from `expense` where (`expense`.`booking_id` is null) group by `expense`.`event_id`) `el` on((`el`.`event_id` = `e`.`event_id`))) */;
/*!50001 SET character_set_client      = @saved_cs_client */;
/*!50001 SET character_set_results     = @saved_cs_results */;
/*!50001 SET collation_connection      = @saved_col_connection */;
/*!50001 DROP VIEW IF EXISTS `v_invitee_event`*/;
/*!50001 SET @saved_cs_client          = @@character_set_client */;
/*!50001 SET @saved_cs_results         = @@character_set_results */;
/*!50001 SET @saved_col_connection     = @@collation_connection */;
/*!50001 SET character_set_client      = utf8mb4 */;
/*!50001 SET character_set_results     = utf8mb4 */;
/*!50001 SET collation_connection      = utf8mb4_0900_ai_ci */;
/*!50001 CREATE ALGORITHM=UNDEFINED */
/*!50013 SQL SECURITY INVOKER */
/*!50001 VIEW `v_invitee_event` AS select `i`.`invitation_id` AS `invitation_id`,`i`.`invitee_user_id` AS `invitee_user_id`,`i`.`invitee_email` AS `invitee_email`,`i`.`rsvp_status` AS `rsvp_status`,`e`.`event_id` AS `event_id`,`e`.`name` AS `event_name`,`e`.`event_type` AS `event_type`,`e`.`event_date` AS `event_date`,`e`.`start_time` AS `start_time`,`e`.`duration_hours` AS `duration_hours` from (`invitation` `i` join `event` `e` on((`e`.`event_id` = `i`.`event_id`))) */;
/*!50001 SET character_set_client      = @saved_cs_client */;
/*!50001 SET character_set_results     = @saved_cs_results */;
/*!50001 SET collation_connection      = @saved_col_connection */;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;

