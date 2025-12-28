mysqldump -h s2934.can1.stableserver.net -u alexandr_bbrout -p   --single-transaction --routines --events --triggers   alexandr_alexandria > alexandr_alexandria_full_backup.sql
mysqldump -h s2934.can1.stableserver.net -u alexandr_bbrout -p --no-data --routines --events --triggers alexandr_alexandria > alexandr_alexandria_schema.sql

