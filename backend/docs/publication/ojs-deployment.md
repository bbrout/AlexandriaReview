# Alexandria Review OJS Deployment

## Architecture

Alexandria Review extends OJS through its generic plugin.
Do not modify OJS core code.

The AR backend communicates with the journal through
authenticated journal API endpoints. Direct journal
database access is restricted to journal-side operations
and administrative maintenance.

## Controlled migration utility

From the OJS installation directory, execute as the
OJS service user:

    php plugins/generic/alexandriaReview/migrate.php --apply

Independently verify:

    php plugins/generic/alexandriaReview/migrate.php --check

Both commands must return exit status zero and verified
JSON evidence.

The check operation does not execute schema migrations.

## Deployment sequence

1. Establish a maintenance window and prevent concurrent
   editorial and Alexandria Review operations.
2. Preserve the existing plugin release and obtain a
   verified journal database backup.
3. Validate candidate source and execute regression tests.
4. Deploy candidate plugin files with correct ownership
   and permissions.
5. Execute the controlled migration.
6. Independently verify the installed schema.
7. Register the release version only after successful
   migration and verification.
8. Verify authenticated API capabilities and recovery
   of existing submissions.
9. Restore service.

## Failure handling

Stop deployment on any migration or verification failure.

Do not automatically remove identity records, reverse
schema changes, delete stored PDFs or reset submissions.

The migration is forward-only and idempotent.

Partial or incompatible identity schemas require explicit
operator reconciliation.

Native OJS plugin upgrade replaces existing plugin files
before migration succeeds. The native version installation
CLI registers the version before applying the migration.

The native VersionDAO also clears the previous current
version flag before inserting a new version. These
operations are not internally enclosed in an explicit
transaction.

Neither native mechanism alone provides the required
controlled deployment guarantees.

## Verified migration coverage

- Fresh installation.
- Legacy schema upgrade.
- Missing storage path index creation.
- Repeated migration.
- Actual identity uniqueness enforcement.
- Column types, signedness and nullability.
- Identifier collation.
- Relevant defaults and auto-increment.
- InnoDB storage engines.
- Active transaction protection.
- Production record preservation.

Negative schema tests independently establish that each
incompatible alteration actually occurred before testing
its rejection.

MariaDB timestamp default regression tests must use
MODIFY COLUMN rather than relying on ALTER COLUMN
SET DEFAULT.

## Verified checkpoint

337C-5E-8M-9B

- 102 isolated migration checks.
- 56 isolated schema verification checks.
- 24 consolidated JavaScript regression suites.
- 1276 internal JavaScript regression tests.
- Production schema and records unchanged.
- Registered plugin version remains 1.0.0.0.

## Outstanding release work

Atomic version registration and complete packaged plugin
installation and upgrade testing remain outstanding.

The controlled migration utility does not register a
release version or manage maintenance mode.

These operations must be completed before general
production distribution.
