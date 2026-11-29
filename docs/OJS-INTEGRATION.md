# Alexandria Review — OJS Integration

Last updated: 2026-11-27
Development checkpoint: Step 146

## Architectural requirements

- Alexandria Review is independent of any particular journal.
- No hard-coded journal names, URLs, IDs or databases.
- No direct access to external journal databases.
- No modifications to OJS core software.
- Use standard OJS REST API wherever possible.
- Extend missing API functionality through a portable plugin.
- Use native OJS repositories, validation, hooks and events.
- Publication proceeds automatically under delegated journal authority.
- Reviewer classification determines the publication section.
- Financial settlement follows confirmed publication.
- Prevent duplicate publications and duplicate payments.
- Maintain compatibility across OJS versions where possible.

## Current working components

- Reviewer-journal market.
- Author-reviewer market.
- Contract formation and escrow locking.
- Author and reviewer engagement restrictions.
- Revision requests and revised submission uploads.
- Reviewer access to revised documents.
- Final review submission.
- Review PDF and combined publication PDF generation.

## Current test contract

Contract ID: 6
Author ID: 14
Reviewer ID: 16
Submission ID: 10
Journal ID: 7
Agreed amount: 0.07 ETH
Contract status: active
Review outcome: acceptable
Settlement status: not_started

Final review successfully recorded.
Final package generated:
authors/14/submissions/10/final-package.pdf

Do not resubmit the final review.
Resume publication using the existing package.
No settlement has been performed.

## Identified defects

File: backend/routes/reviewerReviewRoutes.js

- Final review handler does not invoke publication procedure.
- Separate ojs-publish route has no identified caller.
- Direct SQL references to alexandr_journal.
- Duplicate issue selection/creation functions.
- Hard-coded journal ID in issue creation.
- Direct SQL galley creation and file association.
- Publication route uses default section regardless of review outcome.
- Several intermediate API responses are not adequately checked.
- Publication recovery and duplicate prevention require verification.
- Publication route authorization requires verification.

Other operational hard-coding:
src/services/ojsApi.js

## Installed OJS version

OJS 3.5.0.1
Release date: 2025-07-09
Installation: /var/www/journal

## Native OJS API capabilities

Available:
- Submission creation.
- Publication metadata updates.
- Submission file uploads.
- Submission validation and submission.
- Editorial decisions.
- Production workflow.
- Issue retrieval.
- Article assignment to issue.
- Article publication.

Missing from inspected standard REST controllers:
- Galley creation.
- Issue creation.
- Issue publication.

Current issue endpoint:
GET /api/v1/issues/current

## OJS source references

All paths relative to /var/www/journal:

lib/pkp/classes/handler/APIHandler.php
lib/pkp/classes/core/PKPBaseController.php
lib/pkp/api/v1/submissions/PKPSubmissionController.php
lib/pkp/api/v1/submissions/PKPSubmissionFileController.php
api/v1/submissions/SubmissionController.php
api/v1/issues/IssueController.php
classes/submissionFile/Repository.php
lib/pkp/classes/submissionFile/Repository.php
controllers/grid/articleGalleys/ArticleGalleyGridHandler.php
controllers/grid/articleGalleys/form/ArticleGalleyForm.php
classes/issue/Repository.php
classes/controllers/grid/issues/IssueGridHandler.php
controllers/grid/issues/form/IssueForm.php

## Galley implementation findings

Native creation:
Repo::galley()->add(Repo::galley()->newDataObject($data))

Galley properties include:
publicationId, label, locale, urlPath, urlRemote.

Create galley before uploading its PDF.

Proof file upload:
fileStage = 10
assocType = 521
assocId = galley ID

OJS submission file repository automatically associates
the uploaded proof file with its galley.

## Plugin architecture

Proposed plugin name: alexandriaReview

Reference plugin:
plugins/generic/googleScholar/

OJS 3.5 generic plugin namespace convention:
APP\plugins\generic\alexandriaReview

Extend GenericPlugin.
Register hooks only when enabled for the journal context.

Candidate API extension hook:
APIHandler::endpoints::submissions

APIHandler provides addRoute() for plugin routes.

Verify authorization policies, context ownership,
submission ownership and publication association.

Plugin hook and endpoint not yet tested.

## Issue management

Use the journal's configured issue or native current issue.
Verify issue belongs to the contracted journal.

Continuous publication uses a suitable published issue.
Periodic publication schedules articles for a future issue.

Defer automatic creation and publication of entire issues.
Publishing an issue can publish unrelated scheduled articles.

## Implementation checklist

- [x] Investigate existing AR publication code.
- [x] Identify hard-coded database operations.
- [x] Investigate native OJS repositories.
- [x] Identify candidate plugin extension mechanism.
- [x] Establish installed OJS version.
- [ ] Examine plugin version and settings declarations.
- [ ] Create portable galley plugin.
- [ ] Test authenticated plugin endpoint.
- [ ] Verify rejection of unauthorized requests.
- [ ] Remove direct journal database operations.
- [ ] Correct journal-specific issue and section selection.
- [ ] Connect final review to automatic publication.
- [ ] Implement durable publication recovery.
- [ ] Prevent duplicate publications and settlements.
- [ ] Publish existing contract 6.
- [ ] Verify settlement and email notifications.
- [ ] Audit remaining operational journal hard-coding.
- [ ] Update journal registration capability checks.
- [ ] Package and document plugin for external journals.
- [ ] Establish OJS upgrade compatibility tests.

## Upgrade compatibility

Keep OJS-specific internal dependencies confined to plugin.
Prefer standard REST endpoints.
Check capabilities during journal registration.
Test plugin compatibility before upgrading production OJS.
Future OJS compatibility cannot be assumed without testing.

## Additional outstanding defects

Separate from immediate OJS integration:

- Escrow activation atomicity and recovery.
- Financial precision and payment idempotency.
- Author In the Money calculation.
- Journal selection removal.
- Minor frontend refresh and debug display issues.

## Next step

Step 147:
Inspect googleScholar/version.xml and settings.xml.
Then construct the initial plugin.

No OJS publication code or journal database changes
were made during the investigation.

## Plugin installation checkpoint — Step 166

- Plugin installed using native OJS installPluginVersion.php.
- Plugin visible in OJS Installed Plugins.
- Plugin enabled successfully through journal administration.
- APIHandler::endpoints::submissions hook confirmed from OJS source.
- Native addRoute interface confirmed.
- Automated plugin installation and activation deferred.
- No plugin management REST endpoint found in the initial source search.
- Future objective: automate activation during AR journal registration where possible.
- Next step: implement authenticated, read-only AR capability endpoint.
- No publication or settlement operations initiated.
- No OJS core files modified.

## Capability endpoint checkpoint — Step 179

- Custom OJS API endpoint operational:
  GET /api/v1/submissions/ar-capabilities
- Hook::run passes expanded arguments, not an argument array.
- Corrected callback signature:
  registerSubmissionEndpoints($hookName, $controller, $handler)
- Unauthenticated request returned HTTP 401.
- Authenticated bearer request returned HTTP 200.
- Protocol version: 1.
- Handshake capability: true.
- Galley creation capability: false.
- Automated publication capability: false.
- Future tests should retrieve journal credentials directly
  from the AR database without displaying tokens.
- Journal-specific role isolation remains to be tested.
- Next objective: native galley creation endpoint.
- No OJS core modifications.
- No publication or financial transactions initiated.
