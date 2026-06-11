/*M!999999\- enable the sandbox mode */ 
-- MariaDB dump 10.19  Distrib 10.11.14-MariaDB, for debian-linux-gnu (x86_64)
--
-- Host: s2934.can1.stableserver.net    Database: alexandr_alexandria
-- ------------------------------------------------------
-- Server version	10.6.27-MariaDB

/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!40101 SET NAMES utf8mb4 */;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;
/*!40103 SET TIME_ZONE='+00:00' */;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;
/*!40111 SET @OLD_SQL_NOTES=@@SQL_NOTES, SQL_NOTES=0 */;

--
-- Table structure for table `author_bids_archive`
--

DROP TABLE IF EXISTS `author_bids_archive`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `author_bids_archive` (
  `id` bigint(20) unsigned NOT NULL DEFAULT 0,
  `author_id` int(10) unsigned NOT NULL,
  `submission_id` bigint(20) unsigned NOT NULL,
  `journal_id` int(10) unsigned NOT NULL,
  `bid_eth` decimal(36,18) NOT NULL,
  `status` enum('open','cancelled','matched','in_review','withdrawn','published') NOT NULL DEFAULT 'open',
  `escrow_ref` varchar(255) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp()
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `author_bids_backup`
--

DROP TABLE IF EXISTS `author_bids_backup`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `author_bids_backup` (
  `id` bigint(20) unsigned NOT NULL DEFAULT 0,
  `author_id` int(10) unsigned NOT NULL,
  `submission_id` bigint(20) unsigned NOT NULL,
  `journal_id` int(10) unsigned NOT NULL,
  `bid_eth` decimal(36,18) NOT NULL,
  `status` enum('open','cancelled','matched','in_review','withdrawn','published') NOT NULL DEFAULT 'open',
  `escrow_ref` varchar(255) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp()
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `author_escrow_transactions`
--

DROP TABLE IF EXISTS `author_escrow_transactions`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `author_escrow_transactions` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `author_id` int(10) unsigned NOT NULL,
  `transaction_at` datetime NOT NULL DEFAULT current_timestamp(),
  `created_by` varchar(64) NOT NULL,
  `transaction_type` varchar(64) NOT NULL,
  `source_table` varchar(64) DEFAULT NULL,
  `source_id` bigint(20) unsigned DEFAULT NULL,
  `debit_eth` decimal(36,18) NOT NULL DEFAULT 0.000000000000000000,
  `credit_eth` decimal(36,18) NOT NULL DEFAULT 0.000000000000000000,
  `gross_eth` decimal(36,18) DEFAULT NULL,
  `gas_eth` decimal(36,18) DEFAULT NULL,
  `lock_delta_eth` decimal(36,18) NOT NULL DEFAULT 0.000000000000000000,
  `running_balance_eth` decimal(36,18) NOT NULL DEFAULT 0.000000000000000000,
  `running_locked_eth` decimal(36,18) NOT NULL DEFAULT 0.000000000000000000,
  `running_available_eth` decimal(36,18) NOT NULL DEFAULT 0.000000000000000000,
  `notes` text DEFAULT NULL,
  `tx_hash` varchar(100) DEFAULT NULL,
  `wallet_address` varchar(128) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_tx_hash` (`tx_hash`),
  KEY `idx_aet_author` (`author_id`),
  KEY `idx_aet_time` (`transaction_at`),
  KEY `idx_aet_type` (`transaction_type`),
  KEY `idx_aet_author_time` (`author_id`,`transaction_at`),
  CONSTRAINT `fk_aet_author` FOREIGN KEY (`author_id`) REFERENCES `authors` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=22 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `author_journal_selections`
--

DROP TABLE IF EXISTS `author_journal_selections`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `author_journal_selections` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `author_id` int(10) unsigned NOT NULL,
  `submission_id` bigint(20) unsigned NOT NULL,
  `journal_id1` int(10) unsigned DEFAULT NULL,
  `journal_id2` int(10) unsigned DEFAULT NULL,
  `journal_id3` int(10) unsigned DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_author_submission_selection` (`author_id`,`submission_id`),
  KEY `idx_author_selection_author` (`author_id`),
  KEY `idx_author_selection_submission` (`submission_id`),
  KEY `idx_author_selection_journal1` (`journal_id1`),
  KEY `idx_author_selection_journal2` (`journal_id2`),
  KEY `idx_author_selection_journal3` (`journal_id3`)
) ENGINE=InnoDB AUTO_INCREMENT=6 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `author_reviewer_bids`
--

DROP TABLE IF EXISTS `author_reviewer_bids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `author_reviewer_bids` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `author_id` int(10) unsigned NOT NULL,
  `submission_id` bigint(20) unsigned NOT NULL,
  `bid_eth` decimal(18,8) NOT NULL,
  `max_gas_price_gwei` decimal(10,2) DEFAULT 50.00,
  `class_code` varchar(16) NOT NULL,
  `division_code` varchar(16) NOT NULL,
  `section_code` varchar(32) DEFAULT NULL,
  `journal_id1` int(10) unsigned DEFAULT NULL,
  `journal_id2` int(10) unsigned DEFAULT NULL,
  `journal_id3` int(10) unsigned DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_author_reviewer_bid_submission` (`submission_id`),
  KEY `idx_author_reviewer_bid_author` (`author_id`),
  KEY `idx_author_reviewer_bid_category` (`class_code`,`division_code`,`section_code`),
  KEY `idx_author_bid_journal1` (`journal_id1`),
  KEY `idx_author_bid_journal2` (`journal_id2`),
  KEY `idx_author_bid_journal3` (`journal_id3`),
  CONSTRAINT `fk_author_reviewer_bid_author` FOREIGN KEY (`author_id`) REFERENCES `authors` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_author_reviewer_bid_submission` FOREIGN KEY (`submission_id`) REFERENCES `submissions` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=23 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `author_reviewer_blacklist`
--

DROP TABLE IF EXISTS `author_reviewer_blacklist`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `author_reviewer_blacklist` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `author_id` int(10) unsigned NOT NULL,
  `reviewer_id` bigint(20) unsigned NOT NULL,
  `submission_id` bigint(20) unsigned NOT NULL,
  `selected_journal_id` bigint(20) unsigned DEFAULT NULL,
  `agreed_eth` decimal(18,8) DEFAULT NULL,
  `status` enum('pending','A_accepted','R_accepted','active','blacklisted') NOT NULL DEFAULT 'pending',
  `status_reason` varchar(255) DEFAULT NULL,
  `is_permanent` tinyint(1) NOT NULL DEFAULT 0,
  `proposal_expires_at` datetime DEFAULT NULL,
  `created_by` enum('author','reviewer','system') DEFAULT NULL,
  `author_accept_token` varchar(64) DEFAULT NULL,
  `author_reject_token` varchar(64) DEFAULT NULL,
  `reviewer_accept_token` varchar(64) DEFAULT NULL,
  `reviewer_reject_token` varchar(64) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `last_status_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_author_reviewer_submission_pair` (`submission_id`,`reviewer_id`),
  UNIQUE KEY `uniq_author_reviewer_submission` (`author_id`,`reviewer_id`,`submission_id`),
  KEY `idx_arb_author` (`author_id`),
  KEY `idx_arb_reviewer` (`reviewer_id`),
  KEY `idx_arb_submission` (`submission_id`),
  KEY `idx_arb_status` (`status`),
  KEY `idx_arb_permanent` (`is_permanent`),
  KEY `idx_author_status` (`author_id`,`status`),
  KEY `idx_reviewer_status` (`reviewer_id`,`status`),
  KEY `idx_pair_status` (`author_id`,`reviewer_id`,`status`),
  KEY `idx_arbl_selected_journal` (`selected_journal_id`),
  CONSTRAINT `fk_arb_author` FOREIGN KEY (`author_id`) REFERENCES `authors` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_arb_reviewer` FOREIGN KEY (`reviewer_id`) REFERENCES `reviewers` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_arb_submission` FOREIGN KEY (`submission_id`) REFERENCES `submissions` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=22 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `author_reviewer_contract_events`
--

DROP TABLE IF EXISTS `author_reviewer_contract_events`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `author_reviewer_contract_events` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `contract_id` bigint(20) unsigned NOT NULL,
  `actor_role` enum('author','reviewer','system') NOT NULL,
  `event_type` enum('revision_requested','revision_uploaded','final_review_uploaded','forwarded_to_journal','cancelled','defaulted','fulfilled') NOT NULL,
  `revision_number` int(11) NOT NULL DEFAULT 0,
  `message` text DEFAULT NULL,
  `file_storage_path` varchar(255) DEFAULT NULL,
  `file_original_name` varchar(255) DEFAULT NULL,
  `file_mime` varchar(100) DEFAULT NULL,
  `file_size_bytes` bigint(20) unsigned DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_arce_contract` (`contract_id`),
  KEY `idx_arce_event_type` (`event_type`)
) ENGINE=InnoDB AUTO_INCREMENT=13 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `author_reviewer_contracts`
--

DROP TABLE IF EXISTS `author_reviewer_contracts`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `author_reviewer_contracts` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `author_id` int(10) unsigned NOT NULL,
  `reviewer_id` bigint(20) unsigned NOT NULL,
  `submission_id` bigint(20) unsigned NOT NULL,
  `selected_journal_id` bigint(20) unsigned DEFAULT NULL,
  `agreed_eth` decimal(18,8) NOT NULL,
  `turnaround_days` int(11) DEFAULT NULL,
  `max_revisions` int(11) DEFAULT NULL,
  `contract_status` enum('active','fulfilled','defaulted','cancelled') NOT NULL DEFAULT 'active',
  `review_outcome` enum('acceptable','unacceptable') DEFAULT NULL,
  `created_from_blacklist_id` bigint(20) unsigned NOT NULL,
  `escrow_locked` tinyint(1) NOT NULL DEFAULT 0,
  `escrow_locked_at` datetime DEFAULT NULL,
  `activated_at` datetime DEFAULT NULL,
  `review_due_at` datetime DEFAULT NULL,
  `current_revision` int(11) NOT NULL DEFAULT 0,
  `reviewer_submission_token` varchar(64) DEFAULT NULL,
  `fulfilled_at` datetime DEFAULT NULL,
  `defaulted_at` datetime DEFAULT NULL,
  `cancelled_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `reviewer_abstract_token` varchar(64) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_author_reviewer_contract_from_blacklist` (`created_from_blacklist_id`),
  KEY `idx_arc_author` (`author_id`),
  KEY `idx_arc_reviewer` (`reviewer_id`),
  KEY `idx_arc_submission` (`submission_id`),
  KEY `idx_arc_status` (`contract_status`),
  KEY `idx_arc_selected_journal` (`selected_journal_id`),
  CONSTRAINT `fk_arc_author` FOREIGN KEY (`author_id`) REFERENCES `authors` (`id`),
  CONSTRAINT `fk_arc_blacklist` FOREIGN KEY (`created_from_blacklist_id`) REFERENCES `author_reviewer_blacklist` (`id`),
  CONSTRAINT `fk_arc_reviewer` FOREIGN KEY (`reviewer_id`) REFERENCES `reviewers` (`id`),
  CONSTRAINT `fk_arc_submission` FOREIGN KEY (`submission_id`) REFERENCES `submissions` (`id`)
) ENGINE=InnoDB AUTO_INCREMENT=6 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `author_terms`
--

DROP TABLE IF EXISTS `author_terms`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `author_terms` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `author_id` int(10) unsigned NOT NULL,
  `default_opening_bid_eth` decimal(36,18) NOT NULL DEFAULT 0.000000000000000000,
  `max_deposit_gas_eth` decimal(36,18) NOT NULL DEFAULT 0.000000000000000000,
  `max_withdrawal_gas_eth` decimal(36,18) NOT NULL DEFAULT 0.000000000000000000,
  `active` tinyint(1) NOT NULL DEFAULT 1,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_author_terms_author` (`author_id`),
  KEY `idx_author_terms_active` (`active`)
) ENGINE=InnoDB AUTO_INCREMENT=5 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `authors`
--

DROP TABLE IF EXISTS `authors`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `authors` (
  `id` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `orcid_id` varchar(50) NOT NULL,
  `author_email` varchar(255) DEFAULT NULL,
  `email_verify_token` varchar(64) DEFAULT NULL,
  `email_verified` tinyint(1) NOT NULL DEFAULT 0,
  `email_verified_at` datetime DEFAULT NULL,
  `wallet` varchar(100) NOT NULL,
  `date_registered` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `wallet` (`wallet`),
  UNIQUE KEY `uniq_orcid` (`orcid_id`),
  UNIQUE KEY `uq_authors_author_email` (`author_email`)
) ENGINE=InnoDB AUTO_INCREMENT=42 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `dewey_class`
--

DROP TABLE IF EXISTS `dewey_class`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `dewey_class` (
  `code` varchar(16) NOT NULL,
  `name` varchar(255) NOT NULL,
  PRIMARY KEY (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `dewey_division`
--

DROP TABLE IF EXISTS `dewey_division`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `dewey_division` (
  `code` varchar(16) NOT NULL,
  `parent_class_code` varchar(16) NOT NULL,
  `name` varchar(255) NOT NULL,
  PRIMARY KEY (`code`),
  KEY `idx_division_parent_class` (`parent_class_code`),
  CONSTRAINT `fk_division_class` FOREIGN KEY (`parent_class_code`) REFERENCES `dewey_class` (`code`) ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `dewey_section`
--

DROP TABLE IF EXISTS `dewey_section`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `dewey_section` (
  `code` varchar(32) NOT NULL,
  `parent_division_code` varchar(16) NOT NULL,
  `name` varchar(255) NOT NULL,
  PRIMARY KEY (`code`),
  KEY `idx_section_parent_division` (`parent_division_code`),
  CONSTRAINT `fk_section_division` FOREIGN KEY (`parent_division_code`) REFERENCES `dewey_division` (`code`) ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `dewey_source_meta`
--

DROP TABLE IF EXISTS `dewey_source_meta`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `dewey_source_meta` (
  `id` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `source_name` varchar(255) NOT NULL,
  `source_url` varchar(512) DEFAULT NULL,
  `source_version` varchar(128) DEFAULT NULL,
  `loaded_at` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `email_verifications`
--

DROP TABLE IF EXISTS `email_verifications`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `email_verifications` (
  `id` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `account_id` int(10) unsigned NOT NULL,
  `token_hash` varchar(255) NOT NULL,
  `expires_at` datetime NOT NULL,
  `consumed_at` datetime DEFAULT NULL,
  `used_at` datetime DEFAULT NULL,
  `created_at` datetime DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_email_verif_account` (`account_id`),
  KEY `idx_verif_lookup` (`account_id`,`token_hash`,`consumed_at`,`expires_at`),
  CONSTRAINT `fk_email_verif_account` FOREIGN KEY (`account_id`) REFERENCES `library_accounts` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=6 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `journal_market_asks`
--

DROP TABLE IF EXISTS `journal_market_asks`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `journal_market_asks` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `journal_id` int(10) unsigned NOT NULL,
  `percent_to_journal` decimal(5,2) NOT NULL,
  `max_gas_price_gwei` decimal(10,2) DEFAULT NULL,
  `class_code` varchar(16) NOT NULL,
  `division_code` varchar(16) NOT NULL,
  `section_code1` varchar(32) DEFAULT NULL,
  `section_code2` varchar(32) DEFAULT NULL,
  `section_code3` varchar(32) DEFAULT NULL,
  `section_code4` varchar(32) DEFAULT NULL,
  `section_code5` varchar(32) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_journal_ask` (`journal_id`),
  KEY `idx_jma_subject` (`class_code`,`division_code`),
  CONSTRAINT `fk_jma_journal` FOREIGN KEY (`journal_id`) REFERENCES `journals` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=67 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `journal_market_stats`
--

DROP TABLE IF EXISTS `journal_market_stats`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `journal_market_stats` (
  `journal_id` int(10) unsigned NOT NULL,
  `active_matches` int(10) unsigned NOT NULL DEFAULT 0,
  `total_proposals` int(10) unsigned NOT NULL DEFAULT 0,
  `proposals_rejected` int(10) unsigned NOT NULL DEFAULT 0,
  `proposals_expired` int(10) unsigned NOT NULL DEFAULT 0,
  `blacklists_initiated` int(10) unsigned NOT NULL DEFAULT 0,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`journal_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `journal_terms`
--

DROP TABLE IF EXISTS `journal_terms`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `journal_terms` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `journal_id` int(10) unsigned NOT NULL,
  `version` int(10) unsigned NOT NULL DEFAULT 1,
  `initial_ask_percent` decimal(5,2) NOT NULL,
  `class_code` varchar(16) NOT NULL,
  `division_code` varchar(16) NOT NULL,
  `section_code1` varchar(32) DEFAULT NULL,
  `section_code2` varchar(32) DEFAULT NULL,
  `section_code3` varchar(32) DEFAULT NULL,
  `section_code4` varchar(32) DEFAULT NULL,
  `section_code5` varchar(32) DEFAULT NULL,
  `max_gas_price_gwei` decimal(10,2) DEFAULT 50.00,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_journal_terms_journal_version` (`journal_id`,`version`),
  KEY `idx_journal_terms_journal` (`journal_id`),
  KEY `idx_journal_terms_class_division` (`class_code`,`division_code`),
  KEY `idx_journal_terms_section1` (`section_code1`),
  KEY `idx_journal_terms_section2` (`section_code2`),
  KEY `idx_journal_terms_section3` (`section_code3`),
  KEY `idx_journal_terms_section4` (`section_code4`),
  KEY `idx_journal_terms_section5` (`section_code5`),
  CONSTRAINT `fk_journal_terms_journal` FOREIGN KEY (`journal_id`) REFERENCES `journals` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=3 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `journals`
--

DROP TABLE IF EXISTS `journals`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `journals` (
  `id` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `library_id` int(10) unsigned NOT NULL,
  `name` varchar(200) NOT NULL,
  `slug` varchar(200) NOT NULL,
  `status` enum('draft','active','archived') NOT NULL DEFAULT 'draft',
  `contact_email` varchar(255) DEFAULT NULL,
  `wallet_address` varchar(42) NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `ojs_base_url` varchar(255) DEFAULT NULL,
  `ojs_version_reported` varchar(20) DEFAULT NULL,
  `ojs_auth_method` enum('bearer','x-api-key','cookie') DEFAULT NULL,
  `ojs_api_token` text DEFAULT NULL,
  `ojs_section_default_id` int(11) DEFAULT NULL,
  `ojs_section_unacceptable_id` int(11) DEFAULT NULL,
  `ojs_publish_mode` enum('continuous','issue') DEFAULT NULL,
  `ojs_issue_default_id` int(11) DEFAULT NULL,
  `ojs_galley_label_default` varchar(50) DEFAULT NULL,
  `ojs_enabled` tinyint(1) NOT NULL DEFAULT 0,
  `ojs_timeout_ms` int(11) DEFAULT NULL,
  `ojs_contact_email` varchar(255) DEFAULT NULL,
  `ojs_notes` text DEFAULT NULL,
  `ojs_last_handshake_at` datetime DEFAULT NULL,
  `ojs_last_handshake_status` varchar(32) DEFAULT NULL,
  `ojs_detected_auth_method` enum('bearer','x-api-key','cookie') DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_journals_lib_slug` (`library_id`,`slug`),
  KEY `idx_journals_library_id` (`library_id`),
  KEY `idx_journals_wallet` (`wallet_address`),
  CONSTRAINT `fk_journals_library` FOREIGN KEY (`library_id`) REFERENCES `libraries` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=8 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `libraries`
--

DROP TABLE IF EXISTS `libraries`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `libraries` (
  `id` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `name` varchar(255) NOT NULL,
  `slug` varchar(255) NOT NULL,
  `status` enum('draft','active','suspended','archived') NOT NULL DEFAULT 'active',
  `admin_email` varchar(255) NOT NULL,
  `display_name` varchar(255) DEFAULT NULL,
  `tagline` varchar(255) DEFAULT NULL,
  `logo_url` varchar(512) DEFAULT NULL,
  `website_url` varchar(512) DEFAULT NULL,
  `policy_url` varchar(512) DEFAULT NULL,
  `terms_url` varchar(512) DEFAULT NULL,
  `privacy_url` varchar(512) DEFAULT NULL,
  `theme` varchar(255) DEFAULT NULL,
  `settings_json` text DEFAULT NULL,
  `billing_json` text DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `deleted_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_libraries_slug` (`slug`),
  UNIQUE KEY `uq_libraries_admin_email` (`admin_email`)
) ENGINE=InnoDB AUTO_INCREMENT=4 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `library_accounts`
--

DROP TABLE IF EXISTS `library_accounts`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `library_accounts` (
  `id` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `email` varchar(255) NOT NULL,
  `password_hash` varchar(255) NOT NULL,
  `status` enum('pending','active','suspended') NOT NULL DEFAULT 'pending',
  `email_verified_at` datetime DEFAULT NULL,
  `verify_token` varchar(255) DEFAULT NULL,
  `verify_token_expires` datetime DEFAULT NULL,
  `library_id` int(10) unsigned DEFAULT NULL,
  `role` enum('owner','admin','staff') NOT NULL DEFAULT 'owner',
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_library_accounts_email` (`email`),
  UNIQUE KEY `uq_library_accounts_library_id` (`library_id`),
  CONSTRAINT `fk_library_accounts_library` FOREIGN KEY (`library_id`) REFERENCES `libraries` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=4 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `reviewer_author_asks`
--

DROP TABLE IF EXISTS `reviewer_author_asks`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `reviewer_author_asks` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `reviewer_id` bigint(20) unsigned NOT NULL,
  `starting_ask_eth` decimal(18,8) NOT NULL,
  `max_gas_price_gwei` decimal(10,2) DEFAULT 50.00,
  `turnaround_days` int(10) unsigned NOT NULL,
  `max_revisions` int(10) unsigned NOT NULL DEFAULT 1,
  `class_code` varchar(16) NOT NULL,
  `division_code` varchar(16) NOT NULL,
  `section_code1` varchar(32) DEFAULT NULL,
  `section_code2` varchar(32) DEFAULT NULL,
  `section_code3` varchar(32) DEFAULT NULL,
  `section_code4` varchar(32) DEFAULT NULL,
  `section_code5` varchar(32) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_reviewer_author_ask_reviewer` (`reviewer_id`),
  KEY `idx_reviewer_author_ask_reviewer` (`reviewer_id`),
  KEY `idx_reviewer_author_ask_class_division` (`class_code`,`division_code`),
  KEY `idx_reviewer_author_ask_section1` (`section_code1`),
  KEY `idx_reviewer_author_ask_section2` (`section_code2`),
  KEY `idx_reviewer_author_ask_section3` (`section_code3`),
  KEY `idx_reviewer_author_ask_section4` (`section_code4`),
  KEY `idx_reviewer_author_ask_section5` (`section_code5`)
) ENGINE=InnoDB AUTO_INCREMENT=28 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `reviewer_journal_blacklist`
--

DROP TABLE IF EXISTS `reviewer_journal_blacklist`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `reviewer_journal_blacklist` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `reviewer_id` bigint(20) unsigned NOT NULL,
  `journal_id` int(10) unsigned NOT NULL,
  `status` enum('pending','R_accepted','J_accepted','active','blacklisted') NOT NULL DEFAULT 'pending',
  `agreed_percent` decimal(5,2) DEFAULT NULL,
  `proposal_expires_at` datetime DEFAULT NULL,
  `created_by` enum('reviewer','journal','system') DEFAULT NULL,
  `status_reason` varchar(255) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `last_status_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `reviewer_accept_token` varchar(64) DEFAULT NULL,
  `reviewer_reject_token` varchar(64) DEFAULT NULL,
  `journal_accept_token` varchar(64) DEFAULT NULL,
  `journal_reject_token` varchar(64) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_reviewer_journal` (`reviewer_id`,`journal_id`),
  KEY `idx_reviewer` (`reviewer_id`),
  KEY `idx_journal` (`journal_id`)
) ENGINE=InnoDB AUTO_INCREMENT=58 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `reviewer_journal_contracts`
--

DROP TABLE IF EXISTS `reviewer_journal_contracts`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `reviewer_journal_contracts` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `reviewer_id` bigint(20) unsigned NOT NULL,
  `journal_id` int(10) unsigned NOT NULL,
  `agreed_percent` decimal(5,2) NOT NULL,
  `categories_json` longtext DEFAULT NULL CHECK (json_valid(`categories_json`)),
  `notes` mediumtext DEFAULT NULL,
  `contract_status` enum('active','completed','terminated') NOT NULL DEFAULT 'active',
  `started_at` datetime NOT NULL DEFAULT current_timestamp(),
  `ended_at` datetime DEFAULT NULL,
  `created_from_blacklist_id` bigint(20) unsigned DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `fk_contract_reviewer` (`reviewer_id`),
  KEY `fk_contract_journal` (`journal_id`),
  CONSTRAINT `fk_contract_journal` FOREIGN KEY (`journal_id`) REFERENCES `journals` (`id`),
  CONSTRAINT `fk_contract_reviewer` FOREIGN KEY (`reviewer_id`) REFERENCES `reviewers` (`id`)
) ENGINE=InnoDB AUTO_INCREMENT=13 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `reviewer_market_bids`
--

DROP TABLE IF EXISTS `reviewer_market_bids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `reviewer_market_bids` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `reviewer_id` bigint(20) unsigned NOT NULL,
  `percent_to_journal` decimal(5,2) NOT NULL,
  `max_gas_price_gwei` decimal(10,2) DEFAULT NULL,
  `class_code` varchar(16) NOT NULL,
  `division_code` varchar(16) NOT NULL,
  `section_code1` varchar(32) DEFAULT NULL,
  `section_code2` varchar(32) DEFAULT NULL,
  `section_code3` varchar(32) DEFAULT NULL,
  `section_code4` varchar(32) DEFAULT NULL,
  `section_code5` varchar(32) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_reviewer_bid` (`reviewer_id`),
  KEY `idx_rmb_subject` (`class_code`,`division_code`),
  CONSTRAINT `fk_rmb_reviewer` FOREIGN KEY (`reviewer_id`) REFERENCES `reviewers` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=74 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `reviewer_market_stats`
--

DROP TABLE IF EXISTS `reviewer_market_stats`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `reviewer_market_stats` (
  `reviewer_id` int(10) unsigned NOT NULL,
  `active_matches` int(10) unsigned NOT NULL DEFAULT 0,
  `total_proposals` int(10) unsigned NOT NULL DEFAULT 0,
  `proposals_rejected` int(10) unsigned NOT NULL DEFAULT 0,
  `proposals_expired` int(10) unsigned NOT NULL DEFAULT 0,
  `blacklists_initiated` int(10) unsigned NOT NULL DEFAULT 0,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`reviewer_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `reviewer_terms`
--

DROP TABLE IF EXISTS `reviewer_terms`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `reviewer_terms` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `reviewer_id` bigint(20) unsigned NOT NULL,
  `version` int(10) unsigned NOT NULL DEFAULT 1,
  `percent_to_journal` decimal(5,2) NOT NULL,
  `turnaround_days` int(10) unsigned NOT NULL,
  `max_revisions` int(10) unsigned DEFAULT 1,
  `starting_ask_eth` decimal(18,8) NOT NULL,
  `class_code` varchar(16) NOT NULL,
  `division_code` varchar(16) NOT NULL,
  `section_code1` varchar(32) DEFAULT NULL,
  `section_code2` varchar(32) DEFAULT NULL,
  `section_code3` varchar(32) DEFAULT NULL,
  `section_code4` varchar(32) DEFAULT NULL,
  `section_code5` varchar(32) DEFAULT NULL,
  `max_gas_price_gwei` decimal(10,2) DEFAULT 50.00,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_terms_reviewer_version` (`reviewer_id`,`version`),
  KEY `idx_terms_reviewer` (`reviewer_id`),
  KEY `idx_terms_dewey_class_division` (`class_code`,`division_code`),
  KEY `idx_terms_section_code1` (`section_code1`),
  KEY `idx_terms_section_code2` (`section_code2`),
  KEY `idx_terms_section_code3` (`section_code3`),
  KEY `idx_terms_section_code4` (`section_code4`),
  KEY `idx_terms_section_code5` (`section_code5`),
  CONSTRAINT `fk_terms_section_code1` FOREIGN KEY (`section_code1`) REFERENCES `dewey_section` (`code`) ON UPDATE CASCADE,
  CONSTRAINT `fk_terms_section_code2` FOREIGN KEY (`section_code2`) REFERENCES `dewey_section` (`code`) ON UPDATE CASCADE,
  CONSTRAINT `fk_terms_section_code3` FOREIGN KEY (`section_code3`) REFERENCES `dewey_section` (`code`) ON UPDATE CASCADE,
  CONSTRAINT `fk_terms_section_code4` FOREIGN KEY (`section_code4`) REFERENCES `dewey_section` (`code`) ON UPDATE CASCADE,
  CONSTRAINT `fk_terms_section_code5` FOREIGN KEY (`section_code5`) REFERENCES `dewey_section` (`code`) ON UPDATE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=4 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `reviewers`
--

DROP TABLE IF EXISTS `reviewers`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `reviewers` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `nickname` varchar(64) NOT NULL,
  `email` varchar(255) DEFAULT NULL,
  `email_verify_token` varchar(64) DEFAULT NULL,
  `email_verified` tinyint(1) NOT NULL DEFAULT 0,
  `email_verified_at` datetime DEFAULT NULL,
  `wallet_address` char(42) NOT NULL,
  `orcid_id` char(19) NOT NULL,
  `registered_at` datetime NOT NULL DEFAULT current_timestamp(),
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_reviewers_nickname` (`nickname`),
  UNIQUE KEY `uq_reviewers_wallet` (`wallet_address`),
  UNIQUE KEY `uq_reviewers_orcid` (`orcid_id`),
  UNIQUE KEY `uq_reviewers_email` (`email`)
) ENGINE=InnoDB AUTO_INCREMENT=24 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `submissions`
--

DROP TABLE IF EXISTS `submissions`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `submissions` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `author_id` int(10) unsigned NOT NULL,
  `class_code` varchar(10) NOT NULL,
  `division_code` varchar(10) NOT NULL,
  `section_code` varchar(10) DEFAULT NULL,
  `paper_storage_path` varchar(255) NOT NULL,
  `paper_original_name` varchar(255) NOT NULL,
  `paper_mime` varchar(100) NOT NULL,
  `paper_size_bytes` bigint(20) unsigned NOT NULL,
  `title_storage_path` varchar(255) DEFAULT NULL,
  `title_original_name` varchar(255) DEFAULT NULL,
  `title_mime` varchar(100) DEFAULT NULL,
  `title_size_bytes` bigint(20) unsigned DEFAULT NULL,
  `abstract_storage_path` varchar(255) DEFAULT NULL,
  `abstract_original_name` varchar(255) DEFAULT NULL,
  `abstract_mime` varchar(100) DEFAULT NULL,
  `abstract_size_bytes` bigint(20) unsigned DEFAULT NULL,
  `names_storage_path` varchar(255) DEFAULT NULL,
  `names_original_name` varchar(255) DEFAULT NULL,
  `names_mime` varchar(100) DEFAULT NULL,
  `names_size_bytes` bigint(20) unsigned DEFAULT NULL,
  `status` enum('uploaded','submitted','under_review','reviewed') NOT NULL DEFAULT 'uploaded',
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_submissions_author` (`author_id`),
  KEY `idx_submissions_category` (`class_code`,`division_code`,`section_code`),
  CONSTRAINT `fk_submissions_author` FOREIGN KEY (`author_id`) REFERENCES `authors` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=7 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping events for database 'alexandr_alexandria'
--

--
-- Dumping routines for database 'alexandr_alexandria'
--
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;

-- Dump completed on 2026-06-10 17:45:58
