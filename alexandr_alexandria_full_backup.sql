/*M!999999\- enable the sandbox mode */ 
-- MariaDB dump 10.19  Distrib 10.11.13-MariaDB, for debian-linux-gnu (x86_64)
--
-- Host: s2934.can1.stableserver.net    Database: alexandr_alexandria
-- ------------------------------------------------------
-- Server version	10.6.25-MariaDB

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
-- Table structure for table `abstracts`
--

DROP TABLE IF EXISTS `abstracts`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `abstracts` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `submission_id` bigint(20) unsigned NOT NULL,
  `abstract_storage_path` varchar(255) NOT NULL,
  `abstract_original_name` varchar(255) NOT NULL,
  `abstract_mime` varchar(100) NOT NULL,
  `abstract_size_bytes` bigint(20) unsigned NOT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_abstracts_submission` (`submission_id`),
  CONSTRAINT `fk_abstracts_submission` FOREIGN KEY (`submission_id`) REFERENCES `submissions` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=2 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `abstracts`
--

LOCK TABLES `abstracts` WRITE;
/*!40000 ALTER TABLE `abstracts` DISABLE KEYS */;
INSERT INTO `abstracts` VALUES
(1,1,'authors/14/submission-1/abstract.pdf','Abstract.pdf','application/pdf',14817,'2025-12-22 02:09:56','2025-12-22 02:09:56');
/*!40000 ALTER TABLE `abstracts` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `author_bids`
--

DROP TABLE IF EXISTS `author_bids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `author_bids` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `author_id` int(10) unsigned NOT NULL,
  `submission_id` bigint(20) unsigned NOT NULL,
  `journal_id` int(10) unsigned NOT NULL,
  `bid_eth` decimal(36,18) NOT NULL,
  `status` enum('open','cancelled','matched','in_review','withdrawn','published') NOT NULL DEFAULT 'open',
  `escrow_ref` varchar(255) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_author_bids_submission` (`submission_id`),
  KEY `idx_author` (`author_id`),
  KEY `idx_journal` (`journal_id`),
  CONSTRAINT `fk_author_bids_author` FOREIGN KEY (`author_id`) REFERENCES `authors` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_author_bids_journal` FOREIGN KEY (`journal_id`) REFERENCES `journals` (`id`) ON UPDATE CASCADE,
  CONSTRAINT `fk_author_bids_submission` FOREIGN KEY (`submission_id`) REFERENCES `submissions` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `author_bids`
--

LOCK TABLES `author_bids` WRITE;
/*!40000 ALTER TABLE `author_bids` DISABLE KEYS */;
/*!40000 ALTER TABLE `author_bids` ENABLE KEYS */;
UNLOCK TABLES;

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
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_author_reviewer_bid_submission` (`submission_id`),
  KEY `idx_author_reviewer_bid_author` (`author_id`),
  KEY `idx_author_reviewer_bid_category` (`class_code`,`division_code`,`section_code`),
  CONSTRAINT `fk_author_reviewer_bid_author` FOREIGN KEY (`author_id`) REFERENCES `authors` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_author_reviewer_bid_submission` FOREIGN KEY (`submission_id`) REFERENCES `submissions` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `author_reviewer_bids`
--

LOCK TABLES `author_reviewer_bids` WRITE;
/*!40000 ALTER TABLE `author_reviewer_bids` DISABLE KEYS */;
/*!40000 ALTER TABLE `author_reviewer_bids` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `authors`
--

DROP TABLE IF EXISTS `authors`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `authors` (
  `id` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `orcid_id` varchar(50) NOT NULL,
  `wallet` varchar(100) NOT NULL,
  `date_registered` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `wallet` (`wallet`),
  UNIQUE KEY `uniq_orcid` (`orcid_id`)
) ENGINE=InnoDB AUTO_INCREMENT=15 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `authors`
--

LOCK TABLES `authors` WRITE;
/*!40000 ALTER TABLE `authors` DISABLE KEYS */;
INSERT INTO `authors` VALUES
(14,'0009-0008-9485-060X','0x1ec4615289f74c8e0abac468e466ae32022e6b5c','2025-09-28 04:00:21');
/*!40000 ALTER TABLE `authors` ENABLE KEYS */;
UNLOCK TABLES;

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
-- Dumping data for table `dewey_class`
--

LOCK TABLES `dewey_class` WRITE;
/*!40000 ALTER TABLE `dewey_class` DISABLE KEYS */;
INSERT INTO `dewey_class` VALUES
('000','Computer science, information & general works'),
('100','Philosophy & psychology'),
('200','Religion'),
('300','Social sciences'),
('400','Language'),
('500','Science'),
('600','Technology'),
('700','Arts & recreation'),
('800','Literature'),
('900','History & geography');
/*!40000 ALTER TABLE `dewey_class` ENABLE KEYS */;
UNLOCK TABLES;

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
-- Dumping data for table `dewey_division`
--

LOCK TABLES `dewey_division` WRITE;
/*!40000 ALTER TABLE `dewey_division` DISABLE KEYS */;
INSERT INTO `dewey_division` VALUES
('000','000','Computer science, information & general works'),
('010','000','Bibliographies'),
('020','000','Library & information sciences'),
('030','000','Encyclopedias & books of facts'),
('040','000','Unassigned'),
('050','000','Magazines, journals & serials'),
('060','000','Associations, organizations & museums'),
('070','000','News media, journalism & publishing'),
('080','000','Quotations'),
('090','000','Manuscripts & rare books'),
('100','100','Philosophy & psychology'),
('110','100','Metaphysics'),
('120','100','Epistemology'),
('130','100','Parapsychology & occultism'),
('140','100','Specific philosophical schools'),
('150','100','Psychology'),
('160','100','Logic'),
('170','100','Ethics'),
('180','100','Ancient, medieval & Eastern philosophy'),
('190','100','Modern Western & other non-Eastern philosophy'),
('200','200','Religion'),
('210','200','Philosophy & theory of religion'),
('220','200','Bible'),
('230','200','Christianity & Christian theology'),
('240','200','Christian practice & observance'),
('250','200','Christian orders & local church'),
('260','200','Social & ecclesiastical theology'),
('270','200','History of Christianity'),
('280','200','Christian denominations'),
('290','200','Other religions'),
('300','300','Social sciences'),
('310','300','Statistics'),
('320','300','Political science'),
('330','300','Economics'),
('340','300','Law'),
('350','300','Public administration & military science'),
('360','300','Social problems & services; associations'),
('370','300','Education'),
('380','300','Commerce, communications & transport'),
('390','300','Customs, etiquette & folklore'),
('400','400','Language'),
('410','400','Linguistics'),
('420','400','English & Old English (Anglo-Saxon)'),
('430','400','Germanic languages; German'),
('440','400','Romance languages; French'),
('450','400','Italian, Romanian & related languages'),
('460','400','Spanish & Portuguese languages'),
('470','400','Italic languages; Latin'),
('480','400','Hellenic languages; Classical Greek'),
('490','400','Other languages'),
('500','500','Science'),
('510','500','Mathematics'),
('520','500','Astronomy'),
('530','500','Physics'),
('540','500','Chemistry'),
('550','500','Earth sciences & geology'),
('560','500','Fossils & prehistoric life'),
('570','500','Life sciences; biology'),
('580','500','Plants (Botany)'),
('590','500','Animals (Zoology)'),
('600','600','Technology'),
('610','600','Medicine & health'),
('620','600','Engineering & allied operations'),
('630','600','Agriculture'),
('640','600','Home & family management'),
('650','600','Management & public relations'),
('660','600','Chemical engineering'),
('670','600','Manufacturing'),
('680','600','Manufacture for specific uses'),
('690','600','Construction of buildings'),
('700','700','Arts & recreation'),
('710','700','Civic & landscape art'),
('720','700','Architecture'),
('730','700','Sculpture, ceramics & metalwork'),
('740','700','Drawing & decorative arts'),
('750','700','Painting'),
('760','700','Graphic arts; printmaking & prints'),
('770','700','Photography & computer art'),
('780','700','Music'),
('790','700','Sports, games & entertainment'),
('800','800','Literature'),
('810','800','American literature in English'),
('820','800','English & Old English (Anglo-Saxon) literatures'),
('830','800','German & related literatures'),
('840','800','French & related literatures'),
('850','800','Italian, Romanian & related literatures'),
('860','800','Spanish & Portuguese literatures'),
('870','800','Latin & Italic literatures'),
('880','800','Classical Greek & Hellenic literatures'),
('890','800','Other literatures'),
('900','900','History & geography'),
('910','900','Geography & travel'),
('920','900','Biography & genealogy'),
('930','900','History of ancient world (to ca. 499)'),
('940','900','History of Europe'),
('950','900','History of Asia'),
('960','900','History of Africa'),
('970','900','History of North America'),
('980','900','History of South America'),
('990','900','History of other areas');
/*!40000 ALTER TABLE `dewey_division` ENABLE KEYS */;
UNLOCK TABLES;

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
-- Dumping data for table `dewey_section`
--

LOCK TABLES `dewey_section` WRITE;
/*!40000 ALTER TABLE `dewey_section` DISABLE KEYS */;
INSERT INTO `dewey_section` VALUES
('000','000','Computer science, information & general works'),
('001','000','Knowledge'),
('002','000','The book'),
('003','000','Systems'),
('004','000','Data processing & computer science'),
('005','000','Computer programming, programs & data'),
('006','000','Special computer methods'),
('007','000','[Unassigned]'),
('008','000','[Unassigned]'),
('009','000','[Unassigned]'),
('010','010','Bibliography'),
('011','010','Bibliographies'),
('012','010','Bibliographies of individuals'),
('013','010','Bibliographies of works by specific classes of authors'),
('014','010','Bibliographies of anonymous & pseudonymous works'),
('015','010','Bibliographies of works from specific places'),
('016','010','Bibliographies of works on specific subjects'),
('017','010','General subject catalogs'),
('018','010','Catalogs arranged by author, date, etc.'),
('019','010','Dictionaries of bibliographies'),
('020','020','Library & information sciences'),
('021','020','Library relationships (Administration, policy)'),
('022','020','Administration of physical plant'),
('023','020','Personnel management'),
('024','020','[Unassigned]'),
('025','020','Library operations'),
('026','020','Libraries devoted to specific subjects'),
('027','020','General libraries'),
('028','020','Reading, use of other information media'),
('029','020','[Unassigned]'),
('030','030','Encyclopedias & books of facts'),
('031','030','General encyclopedic works in American English'),
('032','030','General encyclopedic works in English'),
('033','030','General encyclopedic works in other Germanic languages'),
('034','030','General encyclopedic works in French, Occitan, Catalan'),
('035','030','General encyclopedic works in Italian, Romanian & related languages'),
('036','030','General encyclopedic works in Spanish & Portuguese'),
('037','030','General encyclopedic works in Slavic languages'),
('038','030','General encyclopedic works in Scandinavian languages'),
('039','030','General encyclopedic works in other languages'),
('040','040','[Unassigned]'),
('041','040','[Unassigned]'),
('042','040','[Unassigned]'),
('043','040','[Unassigned]'),
('044','040','[Unassigned]'),
('045','040','[Unassigned]'),
('046','040','[Unassigned]'),
('047','040','[Unassigned]'),
('048','040','[Unassigned]'),
('049','040','[Unassigned]'),
('050','050','Magazines, journals & serials'),
('051','050','Serials in American English'),
('052','050','Serials in English'),
('053','050','Serials in other Germanic languages'),
('054','050','Serials in French, Occitan, Catalan'),
('055','050','Serials in Italian, Romanian & related languages'),
('056','050','Serials in Spanish & Portuguese'),
('057','050','Serials in Slavic languages'),
('058','050','Serials in Scandinavian languages'),
('059','050','Serials in other languages'),
('060','060','Associations, organizations & museums'),
('061','060','Organizations in North America'),
('062','060','Organizations in British Isles; in England'),
('063','060','Organizations in central Europe; in Germany'),
('064','060','Organizations in France & Monaco'),
('065','060','Organizations in Italy & adjacent islands'),
('066','060','Organizations in Iberian Peninsula & adjacent islands'),
('067','060','Organizations in eastern Europe; in Russia'),
('068','060','Organizations in other geographic areas'),
('069','060','Museums'),
('070','070','News media, journalism & publishing'),
('071','070','Newspapers in North America'),
('072','070','Newspapers in British Isles'),
('073','070','Newspapers in central Europe; Germany'),
('074','070','Newspapers in France & Monaco'),
('075','070','Newspapers in Italy & adjacent islands'),
('076','070','Newspapers in Iberian Peninsula & adjacent islands'),
('077','070','Newspapers in eastern Europe; in Russia'),
('078','070','Newspapers in Scandinavia'),
('079','070','Newspapers in other geographic areas'),
('080','080','General collections (Anthologies)'),
('081','080','Collections in American English'),
('082','080','Collections in English'),
('083','080','Collections in other Germanic languages'),
('084','080','Collections in French, Occitan, Catalan'),
('085','080','Collections in Italian, Romanian & related languages'),
('086','080','Collections in Spanish & Portuguese'),
('087','080','Collections in Slavic languages'),
('088','080','Collections in Scandinavian languages'),
('089','080','Collections in other languages'),
('090','090','Manuscripts & rare books'),
('091','090','Manuscripts'),
('092','090','Block books'),
('093','090','Incunabula (books printed before 1501)'),
('094','090','Printed books'),
('095','090','Books notable for bindings'),
('096','090','Books notable for illustrations'),
('097','090','Books notable for ownership or origin'),
('098','090','Prohibited works, forgeries, hoaxes'),
('099','090','Books notable for format'),
('100','100','Philosophy & psychology'),
('101','100','Theory of philosophy'),
('102','100','Miscellany of philosophy'),
('103','100','Dictionaries & encyclopedias of philosophy'),
('104','100','[Unassigned]'),
('105','100','Serial publications of philosophy'),
('106','100','Organizations & management of philosophy'),
('107','100','Education, research, related topics of philosophy'),
('108','100','Groups of people in philosophy'),
('109','100','History & collected biography in philosophy'),
('110','110','Metaphysics'),
('111','110','Ontology'),
('112','110','[Unassigned]'),
('113','110','Cosmology (philosophy of nature)'),
('114','110','Space (philosophical treatment)'),
('115','110','Time (philosophical treatment)'),
('116','110','Change'),
('117','110','Structure'),
('118','110','Force & energy (philosophical treatment)'),
('119','110','Number & quantity (philosophical treatment)'),
('120','120','Epistemology, causation & humankind'),
('121','120','Epistemology (theory of knowledge)'),
('122','120','Causation'),
('123','120','Determinism & indeterminism'),
('124','120','Teleology'),
('125','120','[Unassigned]'),
('126','120','The self'),
('127','120','The unconscious & the subconscious'),
('128','120','Humankind'),
('129','120','Origin & destiny of individual souls'),
('130','130','Parapsychology & occultism'),
('131','130','Parapsychological & occult methods for well-being, happiness, success'),
('132','130','[Unassigned]'),
('133','130','Specific topics in parapsychology & occultism'),
('134','130','[Unassigned]'),
('135','130','Dreams & mysteries'),
('136','130','[Unassigned]'),
('137','130','Divinatory graphology'),
('138','130','Physiognomy'),
('139','130','Phrenology'),
('140','140','Philosophical schools of thought'),
('141','140','Idealism & related systems'),
('142','140','Critical philosophy'),
('143','140','Bergsonism & intuitionism'),
('144','140','Humanism & related systems'),
('145','140','Sensationalism'),
('146','140','Naturalism & related systems'),
('147','140','Pantheism & related systems'),
('148','140','Dogmatism, eclecticism, liberalism, syncretism, traditionalism'),
('149','140','Other philosophical systems'),
('150','150','Psychology'),
('151','150','[Unassigned]'),
('152','150','Perception, movement, emotions & physiological drives'),
('153','150','Mental processes & intelligence'),
('154','150','Subconscious & altered states'),
('155','150','Differential & developmental psychology'),
('156','150','Comparative psychology'),
('157','150','[Unassigned]'),
('158','150','Applied psychology'),
('159','150','[Unassigned]'),
('160','160','Logic'),
('161','160','Induction'),
('162','160','Deduction'),
('163','160','[Unassigned]'),
('164','160','[Unassigned]'),
('165','160','Fallacies & sources of error'),
('166','160','Syllogisms'),
('167','160','Hypotheses'),
('168','160','Argument & persuasion'),
('169','160','Analogy'),
('170','170','Ethics (moral philosophy)'),
('171','170','Ethical systems'),
('172','170','Political ethics'),
('173','170','Ethics of family relationships'),
('174','170','Occupational ethics'),
('175','170','Ethics of recreation, leisure, public performances, communication'),
('176','170','Ethics of sex & reproduction'),
('177','170','Ethics of social relations'),
('178','170','Ethics of consumption'),
('179','170','Other ethical norms'),
('180','180','Ancient, medieval & Eastern philosophy'),
('181','180','Eastern philosophy'),
('182','180','Pre-Socratic Greek philosophies'),
('183','180','Sophistic, Socratic & related Greek philosophies'),
('184','180','Platonic philosophy'),
('185','180','Aristotelian philosophy'),
('186','180','Skeptic & Neoplatonic philosophies'),
('187','180','Epicurean philosophy'),
('188','180','Stoic philosophy'),
('189','180','Medieval Western philosophy'),
('190','190','Modern Western philosophy'),
('191','190','Philosophy of the United States & Canada'),
('192','190','Philosophy of the British Isles'),
('193','190','Philosophy of Germany & Austria'),
('194','190','Philosophy of France'),
('195','190','Philosophy of Italy'),
('196','190','Philosophy of Spain & Portugal'),
('197','190','Philosophy of Russia'),
('198','190','Philosophy of Scandinavia & Finland'),
('199','190','Philosophy in other geographic areas'),
('200','200','Religion'),
('201','200','Religious mythology & social theology'),
('202','200','Doctrines'),
('203','200','Public worship & other practices'),
('204','200','Religious experience, life, practice'),
('205','200','Religious ethics'),
('206','200','Leaders and organization'),
('207','200','Missions and religious education'),
('208','200','Sources'),
('209','200','Sects and reform movements'),
('210','210','Philosophy and theory of religion'),
('211','210','Concepts of God'),
('212','210','Existence, knowability & attributes of God'),
('213','210','Creation'),
('214','210','Theodicy'),
('215','210','Science and religion'),
('216','210','[Unassigned]'),
('217','210','[Unassigned]'),
('218','210','Humankind'),
('219','210','[Unassigned]'),
('220','220','Bible'),
('221','220','Old Testament (Tanakh)'),
('222','220','Historical books of Old Testament'),
('223','220','Poetic books of Old Testament'),
('224','220','Prophetic books of Old Testament'),
('225','220','New Testament'),
('226','220','Gospels and Acts'),
('227','220','Epistles'),
('228','220','Revelation (Apocalypse)'),
('229','220','Apocrypha and pseudepigrapha'),
('230','230','Christianity'),
('231','230','God'),
('232','230','Jesus Christ and his family'),
('233','230','Humankind'),
('234','230','Salvation and grace'),
('235','230','Spiritual beings'),
('236','230','Eschatology'),
('237','230','[Unassigned]'),
('238','230','Creeds & catechisms'),
('239','230','Apologetics and polemics'),
('240','240','Christian moral and devotional theology'),
('241','240','Christian ethics'),
('242','240','Devotional literature'),
('243','240','Evangeli​stic writings for individuals'),
('244','240','[Unassigned]'),
('245','240','[Unassigned]'),
('246','240','Use of art in Christianity'),
('247','240','Church furnishings and related articles'),
('248','240','Christian experience, practice, life'),
('249','240','Christian observances in family life'),
('250','250','Local Christian church and religious orders'),
('251','250','Preaching (Homiletics)'),
('252','250','Texts of sermons'),
('253','250','Pastoral work (Pastoral theology)'),
('254','250','Local church administration'),
('255','250','Religious congregations and orders'),
('256','250','[Unassigned]'),
('257','250','[Unassigned]'),
('258','250','[Unassigned]'),
('259','250','Pastoral care of families & groups of people'),
('260','260','Christian social and ecclesiastical theology'),
('261','260','Social theology and interreligious relations'),
('262','260','Ecclesiology'),
('263','260','Days, times, places of religious observance'),
('264','260','Public worship'),
('265','260','Sacraments, other rites and acts'),
('266','260','Missions'),
('267','260','Associations for religious work'),
('268','260','Religious education'),
('269','260','Spiritual renewal'),
('270','270','History, geographic treatment, biography (Christianity)'),
('271','270','Religious orders in church history'),
('272','270','Persecutions in general church history'),
('273','270','Doctrinal controversies & heresies'),
('274','270','History of Christianity in Europe'),
('275','270','History of Christianity in Asia'),
('276','270','History of Christianity in Africa'),
('277','270','History of Christianity in North America'),
('278','270','History of Christianity in South America'),
('279','270','History of Christianity in other areas'),
('280','280','Denominations & sects of Christian church'),
('281','280','Early church and Eastern churches'),
('282','280','Roman Catholic Church'),
('283','280','Anglican churches'),
('284','280','Protestants of Continental origin'),
('285','280','Presbyterian, Reformed & Congregational'),
('286','280','Baptist, Restoration & Adventist'),
('287','280','Methodist and related churches'),
('288','280','[Unassigned]'),
('289','280','Other denominations and sects'),
('290','290','Other religions'),
('291','290','[Unassigned]'),
('292','290','Classical religion (Greek & Roman religion)'),
('293','290','Germanic religion'),
('294','290','Religions of Indic origin'),
('295','290','Zoroastrianism (Mazdaism, Parseesim)'),
('296','290','Judaism'),
('297','290','Islam, Babism & Bahá’í Faith'),
('298','290','(Optional number)'),
('299','290','Religions not provided for elsewhere'),
('300','300','Social sciences'),
('301','300','Sociology & anthropology'),
('302','300','Social interaction'),
('303','300','Social processes'),
('304','300','Factors affecting social behavior'),
('305','300','Groups of people'),
('306','300','Culture & institutions'),
('307','300','Communities'),
('308','300','No longer used — formerly Polygraphy'),
('309','300','No longer used — formerly History of sociology'),
('310','310','Collections of general statistics'),
('311','310','No longer used — formerly Theory & methods'),
('312','310','No longer used — formerly Population'),
('313','310','No longer used — formerly Special topics'),
('314','310','General statistics of Europe'),
('315','310','General statistics of Asia'),
('316','310','General statistics of Africa'),
('317','310','General statistics of North America'),
('318','310','General statistics of South America'),
('319','310','General statistics of Australasia, Pacific & Atlantic islands, Arctic islands, Antarctica'),
('320','320','Political science (Politics & government)'),
('321','320','Systems of governments & states'),
('322','320','Relation of state to organized groups & members'),
('323','320','Civil & political rights'),
('324','320','The political process'),
('325','320','International migration & colonization'),
('326','320','Slavery & emancipation'),
('327','320','International relations'),
('328','320','The legislative process'),
('329','320','No longer used — formerly Political parties'),
('330','330','Economics'),
('331','330','Labor economics'),
('332','330','Financial economics'),
('333','330','Economics of land & energy'),
('334','330','Cooperatives'),
('335','330','Socialism & related systems'),
('336','330','Public finance'),
('337','330','International economics'),
('338','330','Production'),
('339','330','Macroeconomics & related topics'),
('340','340','Law'),
('341','340','Law of nations'),
('342','340','Constitutional & administrative law'),
('343','340','Military, defense, public property, public finance, tax, commerce, industrial law'),
('344','340','Labor, social service, education, cultural law'),
('345','340','Criminal law'),
('346','340','Private law'),
('347','340','Procedure & courts'),
('348','340','Laws, regulations, cases'),
('349','340','Law of specific jurisdictions & regions'),
('350','350','Public administration & military science'),
('351','350','Public administration'),
('352','350','General considerations of public administration'),
('353','350','Specific fields of public administration'),
('354','350','Public administration of economy & environment'),
('355','350','Military science'),
('356','350','Foot forces & warfare'),
('357','350','Mounted forces & warfare'),
('358','350','Air & other specialized forces; engineering & related services'),
('359','350','Sea forces & warfare'),
('360','360','Social problems & social services; associations'),
('361','360','Social problems & services'),
('362','360','Social problems of & services to groups of people'),
('363','360','Other social problems & services'),
('364','360','Criminology'),
('365','360','Penal & related institutions'),
('366','360','Secret associations & societies'),
('367','360','General clubs'),
('368','360','Insurance'),
('369','360','Associations'),
('370','370','Education'),
('371','370','Schools & their activities; special education'),
('372','370','Primary (elementary) education'),
('373','370','Secondary education'),
('374','370','Adult education'),
('375','370','Curriculum'),
('376','370','No longer used — formerly Education of women'),
('377','370','No longer used — formerly Ethical education'),
('378','370','Higher (tertiary) education'),
('379','370','Public policy issues in education'),
('380','380','Commerce, communications & transportation'),
('381','380','Commerce (trade)'),
('382','380','International commerce (foreign trade)'),
('383','380','Postal communication'),
('384','380','Communications'),
('385','380','Railroad transportation'),
('386','380','Inland waterway & ferry transportation'),
('387','380','Water, air & space transportation'),
('388','380','Transportation'),
('389','380','Metrology & standardization'),
('390','390','Customs, etiquette & folklore'),
('391','390','Costume & personal appearance'),
('392','390','Customs of life cycle & domestic life'),
('393','390','Death customs'),
('394','390','General customs'),
('395','390','Etiquette (manners)'),
('396','390','No longer used — formerly Women’s position & treatment'),
('397','390','No longer used — formerly Outcast studies'),
('398','390','Folklore'),
('399','390','Customs of war & diplomacy'),
('400','400','Language'),
('401','400','Philosophy & theory of language'),
('402','400','Miscellany of language'),
('403','400','Dictionaries, encyclopedias & concordances of language'),
('404','400','Special topics of language'),
('405','400','Serial publications of language'),
('406','400','Organizations & management of language'),
('407','400','Education, research, related topics of language'),
('408','400','Groups of people in language study'),
('409','400','Geographic & persons treatment of language'),
('410','410','Linguistics'),
('411','410','Writing systems (orthography)'),
('412','410','Etymology'),
('413','410','Dictionaries (lexicography)'),
('414','410','Phonology & phonetics'),
('415','410','Grammar'),
('416','410','No longer used'),
('417','410','Dialectology & historical linguistics'),
('418','410','Applied linguistics (usage)'),
('419','410','Sign languages'),
('420','420','English & Old English (Anglo-Saxon)'),
('421','420','English writing system & phonology'),
('422','420','English etymology'),
('423','420','English dictionaries'),
('424','420','No longer used'),
('425','420','English grammar'),
('426','420','No longer used'),
('427','420','English language variations'),
('428','420','Standard English usage; applied linguistics'),
('429','420','Old English (Anglo-Saxon)'),
('430','430','Germanic languages; German'),
('431','430','German writing system & phonology'),
('432','430','German etymology'),
('433','430','German dictionaries'),
('434','430','No longer used'),
('435','430','German grammar'),
('436','430','No longer used'),
('437','430','German language variations'),
('438','430','Standard German usage; applied linguistics'),
('439','430','Other Germanic languages'),
('440','440','Romance languages; French'),
('441','440','French writing system & phonology'),
('442','440','French etymology'),
('443','440','French dictionaries'),
('444','440','No longer used'),
('445','440','French grammar'),
('446','440','No longer used'),
('447','440','French language variations'),
('448','440','Standard French usage; applied linguistics'),
('449','440','Occitan (Provençal) & Catalan'),
('450','450','Italian, Romanian & related languages'),
('451','450','Italian writing system & phonology'),
('452','450','Italian etymology'),
('453','450','Italian dictionaries'),
('454','450','No longer used'),
('455','450','Italian grammar'),
('456','450','No longer used'),
('457','450','Italian language variations'),
('458','450','Standard Italian usage; applied linguistics'),
('459','450','Romanian & related languages'),
('460','460','Spanish & Portuguese languages'),
('461','460','Spanish writing system & phonology'),
('462','460','Spanish etymology'),
('463','460','Spanish dictionaries'),
('464','460','No longer used'),
('465','460','Spanish grammar'),
('466','460','No longer used'),
('467','460','Spanish language variations'),
('468','460','Standard Spanish usage; applied linguistics'),
('469','460','Portuguese'),
('470','470','Italic languages; Latin'),
('471','470','Classical Latin writing system & phonology'),
('472','470','Classical Latin etymology'),
('473','470','Classical Latin dictionaries'),
('474','470','No longer used'),
('475','470','Classical Latin grammar'),
('476','470','No longer used'),
('477','470','Classical Latin language variations'),
('478','470','Classical Latin usage; applied linguistics'),
('479','470','Other Italic languages'),
('480','480','Hellenic languages; Classical Greek'),
('481','480','Classical Greek writing system & phonology'),
('482','480','Classical Greek etymology'),
('483','480','Classical Greek dictionaries'),
('484','480','No longer used'),
('485','480','Classical Greek grammar'),
('486','480','No longer used'),
('487','480','Classical Greek language variations'),
('488','480','Classical Greek usage; applied linguistics'),
('489','480','Other Hellenic languages'),
('490','490','Other languages'),
('491','490','East Indo-European & Celtic languages'),
('492','490','Afro-Asiatic (Semitic) languages'),
('493','490','Non-Semitic Afro-Asiatic languages (e.g., Egyptian)'),
('494','490','Uralic & other non-Indo-European languages (incl. Basque)'),
('495','490','Languages of East & Southeast Asia (e.g., Chinese, Japanese, Korean)'),
('496','490','African languages'),
('497','490','Native languages of North America'),
('498','490','Native languages of South America'),
('499','490','Austronesian & other languages'),
('500','500','Science'),
('501','500','Philosophy & theory of science'),
('502','500','Miscellany of science'),
('503','500','Dictionaries, encyclopedias & concordances of science'),
('504','500','Not assigned or no longer used'),
('505','500','Serial publications of science'),
('506','500','Organizations & management of science'),
('507','500','Education, research, related topics of science'),
('508','500','Natural history'),
('509','500','History, geographic treatment, biography (science)'),
('510','510','Mathematics'),
('511','510','General principles of mathematics'),
('512','510','Algebra'),
('513','510','Arithmetic'),
('514','510','Topology'),
('515','510','Analysis'),
('516','510','Geometry'),
('517','510','Not assigned or no longer used'),
('518','510','Numerical analysis'),
('519','510','Probabilities & applied mathematics'),
('520','520','Astronomy'),
('521','520','Celestial mechanics'),
('522','520','Techniques, apparatus, equipment & materials (astronomy)'),
('523','520','Specific celestial bodies & phenomena'),
('524','520','Not assigned or no longer used'),
('525','520','Earth (astronomical geography)'),
('526','520','Mathematical geography'),
('527','520','Celestial navigation'),
('528','520','Ephemerides'),
('529','520','Chronology'),
('530','530','Physics'),
('531','530','Classical mechanics (solid mechanics)'),
('532','530','Fluid mechanics (liquids)'),
('533','530','Gas mechanics'),
('534','530','Sound & related vibrations'),
('535','530','Light & optics'),
('536','530','Heat'),
('537','530','Electricity & electronics'),
('538','530','Magnetism'),
('539','530','Modern physics'),
('540','540','Chemistry'),
('541','540','Physical chemistry'),
('542','540','Techniques, apparatus, equipment & materials (chemistry)'),
('543','540','Analytical chemistry'),
('544','540','Not assigned or no longer used'),
('545','540','Quantitative chemical analysis'),
('546','540','Inorganic chemistry'),
('547','540','Organic chemistry'),
('548','540','Crystallography'),
('549','540','Mineralogy'),
('550','550','Earth sciences & geology'),
('551','550','Geology, hydrology, meteorology'),
('552','550','Petrology'),
('553','550','Economic geology'),
('554','550','Earth sciences of Europe'),
('555','550','Earth sciences of Asia'),
('556','550','Earth sciences of Africa'),
('557','550','Earth sciences of North America'),
('558','550','Earth sciences of South America'),
('559','550','Earth sciences of other areas'),
('560','560','Fossils & prehistoric life (Paleontology)'),
('561','560','Paleobotany'),
('562','560','Fossil invertebrates'),
('563','560','Fossil marine & seashore invertebrates'),
('564','560','Fossil mollusks & molluscoids'),
('565','560','Other fossil invertebrates (e.g., arthropods)'),
('566','560','Fossil chordates'),
('567','560','Fossil cold-blooded vertebrates'),
('568','560','Fossil birds'),
('569','560','Fossil mammals'),
('570','570','Life sciences; biology'),
('571','570','Physiology & related topics'),
('572','570','Biochemistry'),
('573','570','Specific physiological systems in animals'),
('574','570','Biology of microorganisms'),
('575','570','Evolution'),
('576','570','Genetics'),
('577','570','Ecology'),
('578','570','Natural history of organisms'),
('579','570','Microorganisms, fungi & algae'),
('580','580','Plants (Botany)'),
('581','580','Specific topics in natural history of plants'),
('582','580','Plants noted for characteristics & flowers'),
('583','580','Dicotyledons'),
('584','580','Monocotyledons'),
('585','580','Gymnosperms'),
('586','580','Seedless plants'),
('587','580','Pteridophytes (ferns & allies)'),
('588','580','Bryophytes (mosses & liverworts)'),
('589','580','Not assigned or no longer used'),
('590','590','Animals (Zoology)'),
('591','590','Specific topics in natural history of animals (Animal behavior, etc.)'),
('592','590','Invertebrates'),
('593','590','Marine & seashore invertebrates'),
('594','590','Mollusks'),
('595','590','Arthropods'),
('596','590','Vertebrates'),
('597','590','Cold-blooded vertebrates; fishes'),
('598','590','Birds'),
('599','590','Mammals'),
('600','600','Technology'),
('601','600','Philosophy & theory (technology)'),
('602','600','Miscellany (technology)'),
('603','600','Dictionaries, encyclopedias, concordances (technology)'),
('604','600','Special topics (technology)'),
('605','600','Serial publications (technology)'),
('606','600','Organizations (technology)'),
('607','600','Education, research, related topics (technology)'),
('608','600','Patents'),
('609','600','History, geographic treatment, biography (technology)'),
('610','610','Medicine & health'),
('611','610','Human anatomy'),
('612','610','Human physiology'),
('613','610','Personal health & safety'),
('614','610','Incidence & prevention of disease; public health'),
('615','610','Pharmacology & therapeutics'),
('616','610','Diseases'),
('617','610','Surgery & related medical specialties'),
('618','610','Gynecology, obstetrics, pediatrics & geriatrics'),
('619','610','Experimental medicine'),
('620','620','Engineering & allied operations'),
('621','620','Applied physics (general engineering)'),
('622','620','Mining & related operations'),
('623','620','Military & naval engineering'),
('624','620','Civil engineering'),
('625','620','Road & railroad engineering'),
('626','620','[Unassigned]'),
('627','620','Hydraulic engineering'),
('628','620','Sanitary & municipal engineering (Environmental engineering)'),
('629','620','Other branches of engineering (e.g., automotive, aerospace)'),
('630','630','Agriculture'),
('631','630','Techniques, equipment, materials'),
('632','630','Plant injuries, diseases & pests'),
('633','630','Field & plantation crops'),
('634','630','Orchards, fruits & forestry'),
('635','630','Garden crops (Horticulture)'),
('636','630','Animal husbandry'),
('637','630','Processing dairy & related products'),
('638','630','Insect culture (Apiculture, sericulture)'),
('639','630','Hunting, fishing & conservation'),
('640','640','Home & family management'),
('641','640','Food & drink'),
('642','640','Meals & table service'),
('643','640','Housing & household equipment'),
('644','640','Household utilities (plumbing, heating, etc.)'),
('645','640','Household furnishings'),
('646','640','Sewing, clothing, personal living'),
('647','640','Management of public households'),
('648','640','Housekeeping'),
('649','640','Child rearing; home care of people'),
('650','650','Management & public relations'),
('651','650','Office services'),
('652','650','Processes of written communication'),
('653','650','Shorthand'),
('654','650','[Unassigned]'),
('655','650','Publishing'),
('656','650','[Unassigned]'),
('657','650','Accounting'),
('658','650','General management'),
('659','650','Advertising & public relations'),
('660','660','Chemical engineering & related technologies'),
('661','660','Industrial chemicals'),
('662','660','Explosives, fuels & related products'),
('663','660','Beverage technology'),
('664','660','Food technology'),
('665','660','Industrial oils, fats, waxes & gases'),
('666','660','Ceramic & allied technologies'),
('667','660','Cleaning, color, coating technologies'),
('668','660','Other organic product technologies (e.g., plastics)'),
('669','660','Metallurgy'),
('670','670','Manufacturing'),
('671','670','Metalworking & primary metal manufacture'),
('672','670','Iron, steel & other ferrous metals'),
('673','670','Nonferrous metals'),
('674','670','Lumber processing, wood products & cork'),
('675','670','Leather & fur processing'),
('676','670','Pulp & paper technology'),
('677','670','Textiles'),
('678','670','Elastomers & elastomer products (plastics, rubber)'),
('679','670','Other products of specific materials'),
('680','680','Manufacture for specific uses'),
('681','680','Precision instruments & other devices'),
('682','680','Small forge work (blacksmithing)'),
('683','680','Hardware, household appliances & metalware'),
('684','680','Furniture & home workshops'),
('685','680','Leather, fur & related products'),
('686','680','Printing & related activities'),
('687','680','Clothing & accessories'),
('688','680','Other final products & packaging'),
('689','680','[Unassigned]'),
('690','690','Construction of buildings'),
('691','690','Building materials'),
('692','690','Auxiliary construction practices'),
('693','690','Construction in specific materials & purposes (Masonry)'),
('694','690','Wood construction; carpentry'),
('695','690','Roof covering'),
('696','690','Utilities (plumbing, HVAC, electrical)'),
('697','690','Heating, ventilating & air-conditioning'),
('698','690','Finish work'),
('699','690','[Unassigned]'),
('900','900','History & geography'),
('901','900','Philosophy & theory of history'),
('902','900','Miscellany of history'),
('903','900','Dictionaries, encyclopedias of history'),
('904','900','Collected accounts of events'),
('905','900','Serial publications of history'),
('906','900','Organizations & management of history'),
('907','900','Education, research, related topics of history'),
('908','900','History with respect to groups of people & places'),
('909','900','World history'),
('910','910','Geography & travel'),
('911','910','Historical geography'),
('912','910','Atlases, maps, charts, plans'),
('913','910','Geography of & travel in the ancient world'),
('914','910','Geography of & travel in Europe'),
('915','910','Geography of & travel in Asia'),
('916','910','Geography of & travel in Africa'),
('917','910','Geography of & travel in North America'),
('918','910','Geography of & travel in South America'),
('919','910','Geography of & travel in other areas (Oceania, polar regions, etc.)'),
('920','920','Biography, genealogy, insignia'),
('921','920','[Unassigned]'),
('922','920','[Unassigned]'),
('923','920','[Unassigned]'),
('924','920','[Unassigned]'),
('925','920','[Unassigned]'),
('926','920','[Unassigned]'),
('927','920','[Unassigned]'),
('928','920','[Unassigned]'),
('929','920','Genealogy, names, insignia'),
('930','930','History of the ancient world (to ca. 499)'),
('931','930','China to 420'),
('932','930','Egypt to 640'),
('933','930','Palestine to 70'),
('934','930','India to 647'),
('935','930','Mesopotamia & Iranian Plateau to 637'),
('936','930','Europe north & west of Italy to ca. 499'),
('937','930','Italy & adjacent territories to 476'),
('938','930','Greece to 323'),
('939','930','Other parts of the ancient world'),
('940','940','History of Europe'),
('941','940','British Isles'),
('942','940','England & Wales'),
('943','940','Central Europe; Germany'),
('944','940','France & Monaco'),
('945','940','Italy, San Marino, Vatican City'),
('946','940','Iberian Peninsula & adjacent islands'),
('947','940','Eastern Europe; Russia'),
('948','940','Scandinavia'),
('949','940','Other parts of Europe'),
('950','950','History of Asia'),
('951','950','China & adjacent areas'),
('952','950','Japan'),
('953','950','Arabian Peninsula & adjacent areas'),
('954','950','India & South Asia'),
('955','950','Iran'),
('956','950','Middle East (Southwest Asia)'),
('957','950','Siberia (Asiatic Russia)'),
('958','950','Central Asia'),
('959','950','Southeast Asia'),
('960','960','History of Africa'),
('961','960','Tunisia & Libya'),
('962','960','Egypt & Sudan'),
('963','960','Ethiopia & Eritrea'),
('964','960','Morocco & nearby areas'),
('965','960','Algeria'),
('966','960','West Africa & offshore islands'),
('967','960','Central Africa & offshore islands'),
('968','960','Southern Africa'),
('969','960','South Indian Ocean islands (e.g., Madagascar)'),
('970','970','History of North America'),
('971','970','Canada'),
('972','970','Mexico, Central America, West Indies, Bermuda'),
('973','970','United States'),
('974','970','Northeastern United States'),
('975','970','Southeastern United States'),
('976','970','South central United States'),
('977','970','North central United States'),
('978','970','Western United States'),
('979','970','Great Basin & Pacific Slope region'),
('980','980','History of South America'),
('981','980','Brazil'),
('982','980','Argentina'),
('983','980','Chile'),
('984','980','Bolivia'),
('985','980','Peru'),
('986','980','Colombia & Ecuador'),
('987','980','Venezuela'),
('988','980','Guiana'),
('989','980','Paraguay & Uruguay'),
('990','990','History of other areas'),
('991','990','[Unassigned]'),
('992','990','[Unassigned]'),
('993','990','New Zealand'),
('994','990','Australia'),
('995','990','Melanesia'),
('996','990','Polynesia & Micronesia'),
('997','990','Atlantic Ocean islands'),
('998','990','Arctic & Antarctic regions'),
('999','990','Extraterrestrial worlds');
/*!40000 ALTER TABLE `dewey_section` ENABLE KEYS */;
UNLOCK TABLES;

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
-- Dumping data for table `dewey_source_meta`
--

LOCK TABLES `dewey_source_meta` WRITE;
/*!40000 ALTER TABLE `dewey_source_meta` DISABLE KEYS */;
/*!40000 ALTER TABLE `dewey_source_meta` ENABLE KEYS */;
UNLOCK TABLES;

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
-- Dumping data for table `email_verifications`
--

LOCK TABLES `email_verifications` WRITE;
/*!40000 ALTER TABLE `email_verifications` DISABLE KEYS */;
/*!40000 ALTER TABLE `email_verifications` ENABLE KEYS */;
UNLOCK TABLES;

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
-- Dumping data for table `journal_market_asks`
--

LOCK TABLES `journal_market_asks` WRITE;
/*!40000 ALTER TABLE `journal_market_asks` DISABLE KEYS */;
/*!40000 ALTER TABLE `journal_market_asks` ENABLE KEYS */;
UNLOCK TABLES;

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
-- Dumping data for table `journal_market_stats`
--

LOCK TABLES `journal_market_stats` WRITE;
/*!40000 ALTER TABLE `journal_market_stats` DISABLE KEYS */;
/*!40000 ALTER TABLE `journal_market_stats` ENABLE KEYS */;
UNLOCK TABLES;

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
-- Dumping data for table `journal_terms`
--

LOCK TABLES `journal_terms` WRITE;
/*!40000 ALTER TABLE `journal_terms` DISABLE KEYS */;
INSERT INTO `journal_terms` VALUES
(2,7,1,15.00,'500','520',NULL,NULL,NULL,NULL,NULL,50.00,'2025-11-16 02:21:52');
/*!40000 ALTER TABLE `journal_terms` ENABLE KEYS */;
UNLOCK TABLES;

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
-- Dumping data for table `journals`
--

LOCK TABLES `journals` WRITE;
/*!40000 ALTER TABLE `journals` DISABLE KEYS */;
INSERT INTO `journals` VALUES
(7,1,'Alexandria Review Journal','alexandria-review-journal','active','admin@alexandriareview.org','0x1ec4615289f74c8e0abac468e466ae32022e6b5c','2025-11-16 02:21:01','2025-12-17 02:54:15','https://journal.alexandriareview.org/index.php/arj','3.5.0.1','bearer','eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.WyIxYWFiYjgzOGZmMjliY2U2NGE4MTI4Mjk0MmRjZGNkM2IxN2I3NzYxIl0.qJ_ptIyq0TogCFepYqKKBoyWe_pv1dYVy6mWX2bmkQc',1,3,'continuous',NULL,'PDF',1,15000,'admin@alexandriareview.org',NULL,'2025-11-16 02:21:10','ok','bearer');
/*!40000 ALTER TABLE `journals` ENABLE KEYS */;
UNLOCK TABLES;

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
-- Dumping data for table `libraries`
--

LOCK TABLES `libraries` WRITE;
/*!40000 ALTER TABLE `libraries` DISABLE KEYS */;
INSERT INTO `libraries` VALUES
(1,'Alexandria Review','alexandria-review','active','admin@alexandriareview.org','Alexandria Review','Alexandria','https://alexandriareview.org/AlexandriaReviewLogo.jpg','alexandriareview.org',NULL,NULL,NULL,NULL,NULL,NULL,'2025-11-16 02:10:06','2025-11-16 02:12:57',NULL),
(3,'Kisima Library','kisima-library','active','kevin@kisima.studio',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,'2025-11-16 02:42:18','2025-11-16 02:42:18',NULL);
/*!40000 ALTER TABLE `libraries` ENABLE KEYS */;
UNLOCK TABLES;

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
-- Dumping data for table `library_accounts`
--

LOCK TABLES `library_accounts` WRITE;
/*!40000 ALTER TABLE `library_accounts` DISABLE KEYS */;
INSERT INTO `library_accounts` VALUES
(1,'brucerout@gmail.com','$2b$10$8kPNgP7Jhd2IHt6AvMQbGOrrLwUnOh0q3NObwsIPHv3phyVfuV5Mi','active','2025-11-16 02:01:47',NULL,NULL,1,'owner','2025-11-16 02:01:22','2025-11-16 02:10:06'),
(3,'kevin@kisima.studio','$2b$10$YJy5cGaxgAZ89lDlqX2NGexExzwBMNM4G3Jps/JA5G.H0uJ4mTXoa','active','2025-11-16 02:40:53',NULL,NULL,3,'owner','2025-11-16 02:39:30','2025-11-16 02:42:18');
/*!40000 ALTER TABLE `library_accounts` ENABLE KEYS */;
UNLOCK TABLES;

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
) ENGINE=InnoDB AUTO_INCREMENT=4 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `reviewer_author_asks`
--

LOCK TABLES `reviewer_author_asks` WRITE;
/*!40000 ALTER TABLE `reviewer_author_asks` DISABLE KEYS */;
INSERT INTO `reviewer_author_asks` VALUES
(3,16,0.01000000,50.00,14,3,'500','520','520','521','523',NULL,NULL,'2026-03-19 03:19:03','2026-03-19 03:19:14');
/*!40000 ALTER TABLE `reviewer_author_asks` ENABLE KEYS */;
UNLOCK TABLES;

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
-- Dumping data for table `reviewer_journal_blacklist`
--

LOCK TABLES `reviewer_journal_blacklist` WRITE;
/*!40000 ALTER TABLE `reviewer_journal_blacklist` DISABLE KEYS */;
INSERT INTO `reviewer_journal_blacklist` VALUES
(57,16,7,'active',15.00,'2025-12-18 02:53:02','system',NULL,'2025-12-17 02:53:02','2025-12-17 02:54:16',NULL,NULL,NULL,NULL);
/*!40000 ALTER TABLE `reviewer_journal_blacklist` ENABLE KEYS */;
UNLOCK TABLES;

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
-- Dumping data for table `reviewer_journal_contracts`
--

LOCK TABLES `reviewer_journal_contracts` WRITE;
/*!40000 ALTER TABLE `reviewer_journal_contracts` DISABLE KEYS */;
INSERT INTO `reviewer_journal_contracts` VALUES
(12,16,7,15.00,'{\"class_code\":\"500\",\"division_code\":\"520\",\"section_codes\":[\"520\",\"521\",\"523\"],\"source\":\"proposalsRoutes.ensureContractFromBlacklist\",\"reviewer_terms_id\":2,\"journal_terms_id\":2,\"computed_at\":\"2025-12-17T02:54:16.005Z\"}',NULL,'active','2025-12-17 02:54:15',NULL,57,'2025-12-17 02:54:15','2025-12-17 02:54:16');
/*!40000 ALTER TABLE `reviewer_journal_contracts` ENABLE KEYS */;
UNLOCK TABLES;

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
-- Dumping data for table `reviewer_market_bids`
--

LOCK TABLES `reviewer_market_bids` WRITE;
/*!40000 ALTER TABLE `reviewer_market_bids` DISABLE KEYS */;
/*!40000 ALTER TABLE `reviewer_market_bids` ENABLE KEYS */;
UNLOCK TABLES;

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
-- Dumping data for table `reviewer_market_stats`
--

LOCK TABLES `reviewer_market_stats` WRITE;
/*!40000 ALTER TABLE `reviewer_market_stats` DISABLE KEYS */;
/*!40000 ALTER TABLE `reviewer_market_stats` ENABLE KEYS */;
UNLOCK TABLES;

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
) ENGINE=InnoDB AUTO_INCREMENT=3 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `reviewer_terms`
--

LOCK TABLES `reviewer_terms` WRITE;
/*!40000 ALTER TABLE `reviewer_terms` DISABLE KEYS */;
INSERT INTO `reviewer_terms` VALUES
(2,16,1,10.00,14,3,0.10000000,'500','520','520','521','523',NULL,NULL,50.00,'2025-11-14 03:44:19');
/*!40000 ALTER TABLE `reviewer_terms` ENABLE KEYS */;
UNLOCK TABLES;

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
  `wallet_address` char(42) NOT NULL,
  `orcid_id` char(19) NOT NULL,
  `registered_at` datetime NOT NULL DEFAULT current_timestamp(),
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_reviewers_nickname` (`nickname`),
  UNIQUE KEY `uq_reviewers_wallet` (`wallet_address`),
  UNIQUE KEY `uq_reviewers_orcid` (`orcid_id`)
) ENGINE=InnoDB AUTO_INCREMENT=17 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `reviewers`
--

LOCK TABLES `reviewers` WRITE;
/*!40000 ALTER TABLE `reviewers` DISABLE KEYS */;
INSERT INTO `reviewers` VALUES
(16,'Prof','brucerout@gmail.com','0x1ec4615289f74c8e0abac468e466ae32022e6b5c','0009-0008-9485-060X','2025-11-07 22:58:28',1);
/*!40000 ALTER TABLE `reviewers` ENABLE KEYS */;
UNLOCK TABLES;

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
  `zip_storage_path` varchar(255) DEFAULT NULL,
  `zip_original_name` varchar(255) DEFAULT NULL,
  `zip_mime` varchar(100) DEFAULT NULL,
  `zip_size_bytes` bigint(20) unsigned DEFAULT NULL,
  `status` enum('uploaded','submitted','under_review','reviewed') NOT NULL DEFAULT 'uploaded',
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_submissions_author` (`author_id`),
  KEY `idx_submissions_category` (`class_code`,`division_code`,`section_code`),
  CONSTRAINT `fk_submissions_author` FOREIGN KEY (`author_id`) REFERENCES `authors` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=2 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `submissions`
--

LOCK TABLES `submissions` WRITE;
/*!40000 ALTER TABLE `submissions` DISABLE KEYS */;
INSERT INTO `submissions` VALUES
(1,14,'500','520','520','authors/14/submission-1/paper.pdf','spiralstructure.pdf','application/pdf',2598977,NULL,NULL,NULL,NULL,'uploaded','2025-12-22 02:09:56','2025-12-22 02:09:56');
/*!40000 ALTER TABLE `submissions` ENABLE KEYS */;
UNLOCK TABLES;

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

-- Dump completed on 2026-03-20  3:50:31
