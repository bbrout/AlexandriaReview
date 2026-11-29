<?php

namespace APP\plugins\generic\alexandriaReview;

use PKP\plugins\GenericPlugin;
use PKP\plugins\Hook;
use PKP\security\Role;
use APP\core\Application;
use APP\facades\Repo;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use PKP\submission\PKPSubmission;

class AlexandriaReviewPlugin extends GenericPlugin
{
    public function register($category, $path, $mainContextId = null)
    {
        if (!parent::register($category, $path, $mainContextId)) {
            return false;
        }

        if ($this->getEnabled($mainContextId)) {
            Hook::add(
                'Schema::get::galley',
                $this->addToSchema(...)
            );

            Hook::add(
                'APIHandler::endpoints::submissions',
                $this->registerSubmissionEndpoints(...)
            );
        }

        return true;
    }

    public function addToSchema(string $hookName, array $args): bool
    {
        $schema = &$args[0];

        $schema->properties->{'pub-id::other::alexandriaReview'} = (object) [
            'type' => 'string',
            'validation' => ['nullable'],
        ];

        return false;
    }

    public function getDisplayName()
    {
        return 'Alexandria Review Integration';
    }

    public function getDescription()
    {
        return 'Provides API extensions for automated peer-reviewed publication through Alexandria Review.';
    }

    public function getContextSpecificPluginSettingsFile()
    {
        return $this->getPluginPath() . '/settings.xml';
    }

    public function registerSubmissionEndpoints($hookName, $controller, $handler)
    {
        // Register AR endpoints only on the main submission controller.
        // Preserve native nested submission routes, including file uploads.
        if ($controller->getHandlerPath() !== 'submissions') {
            return false;
        }

        $controller->requiresSubmissionAccess[] = 'createGalley';
        $controller->requiresPublicationWriteAccess[] = 'createGalley';
        $controller->requiresProductionStageAccess[] = 'createGalley';

        $handler->addRoute(
            'POST',
            '{submissionId}/publications/{publicationId}/ar-galleys',
            $this->createGalley(...),
            'alexandriaReview.createGalley',
            [Role::ROLE_ID_MANAGER]
        );

        $controller->requiresSubmissionAccess[] = 'getGalleyChecksum';
        $controller->requiresProductionStageAccess[] = 'getGalleyChecksum';

        $handler->addRoute(
            'GET',
            '{submissionId}/publications/{publicationId}/ar-galleys/{galleyId}/checksum',
            $this->getGalleyChecksum(...),
            'alexandriaReview.getGalleyChecksum',
            [Role::ROLE_ID_MANAGER]
        );

        $handler->addRoute(
            'GET',
            'ar-capabilities',
            $this->getCapabilities(...),
            'alexandriaReview.capabilities',
            [Role::ROLE_ID_MANAGER]
        );

        return false;
    }

    public function createGalley(Request $request)
    {
        $controller = Application::get()
            ->getRequest()
            ->getRouter()
            ->getHandler()
            ->getApiController();

        $submission = $controller->getAuthorizedContextObject(
            Application::ASSOC_TYPE_SUBMISSION
        );

        $context = Application::get()->getRequest()->getContext();
        $publicationId = (int) $request->route('publicationId');

        $arId = $request->input('ar_identifier');
        $label = $request->input('label');

        if (
            !is_string($arId) ||
            !preg_match('/^[A-Za-z0-9._:-]{1,128}$/D', $arId) ||
            !is_string($label) ||
            trim($label) === '' ||
            mb_strlen($label) > 100
        ) {
            return response()->json([
                'error' => 'Invalid galley identifier or label'
            ], 422);
        }

        if (
            !$submission ||
            !$context ||
            (int) $submission->getData('contextId') !==
                (int) $context->getId()
        ) {
            return response()->json([
                'error' => 'Invalid submission context'
            ], 403);
        }

        return DB::transaction(function () use (
            $submission,
            $context,
            $publicationId,
            $arId,
            $label
        ) {
            $locked = DB::table('publications')
                ->where('publication_id', $publicationId)
                ->where('submission_id', $submission->getId())
                ->lockForUpdate()
                ->first();

            if (!$locked) {
                return response()->json([
                    'error' => 'Publication not found'
                ], 404);
            }

            $publication = Repo::publication()->get($publicationId);

            if (!$publication) {
                return response()->json([
                    'error' => 'Publication not found'
                ], 404);
            }

            $schema = app()->get('schema')->get('galley');

            if (!isset(
                $schema->properties->{'pub-id::other::alexandriaReview'}
            )) {
                return response()->json([
                    'error' => 'AR galley schema unavailable'
                ], 503);
            }

            $galleys = Repo::galley()->getCollector()
                ->filterByPublicationIds([$publicationId])
                ->getMany();

            $matches = [];

            foreach ($galleys as $galley) {
                if (
                    $galley->getStoredPubId(
                        'other::alexandriaReview'
                    ) === $arId
                ) {
                    $matches[] = $galley;
                }
            }

            if (count($matches) > 1) {
                return response()->json([
                    'error' => 'Duplicate AR galley identifiers'
                ], 409);
            }

            if (count($matches) === 1) {
                return response()->json([
                    'galley_id' => $matches[0]->getId(),
                    'publication_id' => $publicationId,
                    'ar_identifier' => $arId,
                    'created' => false
                ], 200);
            }

            if (in_array((int) $locked->status, [
                PKPSubmission::STATUS_PUBLISHED,
                PKPSubmission::STATUS_SCHEDULED
            ], true)) {
                return response()->json([
                    'error' => 'Publication is published or scheduled'
                ], 409);
            }

            $data = [
                'publicationId' => $publicationId,
                'submissionFileId' => null,
                'label' => trim($label),
                'locale' => $publication->getData('locale'),
                'pub-id::other::alexandriaReview' => $arId
            ];

            $errors = Repo::galley()->validate(
                null,
                $data,
                $context->getSupportedSubmissionLocales(),
                $context->getPrimaryLocale()
            );

            // Native OJS creates the galley before attaching its file.
            // Allow only the required-field error for this null file ID.
            if (
                $data['submissionFileId'] === null &&
                isset($errors['submissionFileId']) &&
                is_array($errors['submissionFileId'])
            ) {
                $errors['submissionFileId'] = array_values(
                    array_filter(
                        $errors['submissionFileId'],
                        fn ($message) =>
                            $message !== __('validator.required')
                    )
                );

                if (!$errors['submissionFileId']) {
                    unset($errors['submissionFileId']);
                }
            }

            if ($errors) {
                return response()->json([
                    'error' => 'Galley validation failed',
                    'details' => $errors
                ], 422);
            }

            $galleyId = Repo::galley()->add(
                Repo::galley()->newDataObject($data)
            );

            $saved = Repo::galley()->get(
                $galleyId,
                $publicationId
            );

            if (
                !$saved ||
                $saved->getStoredPubId(
                    'other::alexandriaReview'
                ) !== $arId
            ) {
                throw new \RuntimeException(
                    'AR galley identifier persistence failed'
                );
            }

            return response()->json([
                'galley_id' => $galleyId,
                'publication_id' => $publicationId,
                'ar_identifier' => $arId,
                'created' => true
            ], 201);
        });
    }

    public function getGalleyChecksum(Request $request)
    {
        $controller = Application::get()->getRequest()
            ->getRouter()->getHandler()->getApiController();

        $submission = $controller->getAuthorizedContextObject(
            Application::ASSOC_TYPE_SUBMISSION
        );

        $context = Application::get()->getRequest()->getContext();
        $publicationId = (int) $request->route('publicationId');
        $galleyId = (int) $request->route('galleyId');

        if (!$submission || !$context ||
            (int) $submission->getData('contextId') !== (int) $context->getId()) {
            return response()->json(['error' => 'Invalid submission context'], 403);
        }

        $publication = Repo::publication()->get($publicationId);

        if (!$publication ||
            (int) $publication->getData('submissionId') !== (int) $submission->getId()) {
            return response()->json(['error' => 'Publication not found'], 404);
        }

        $galley = Repo::galley()->get($galleyId, $publicationId);

        if (!$galley ||
            (int) $galley->getData('publicationId') !== $publicationId ||
            !$galley->getStoredPubId('other::alexandriaReview')) {
            return response()->json(['error' => 'AR galley not found'], 404);
        }

        $submissionFileId = (int) $galley->getData('submissionFileId');

        if (!$submissionFileId) {
            return response()->json(['error' => 'Galley has no attached file'], 409);
        }

        $submissionFile = Repo::submissionFile()->get(
            $submissionFileId,
            $submission->getId()
        );

        if (!$submissionFile ||
            (int) $submissionFile->getData('submissionId') !== (int) $submission->getId() ||
            (int) $submissionFile->getData('assocId') !== $galleyId ||
            (int) $submissionFile->getData('assocType') !== Application::ASSOC_TYPE_REPRESENTATION ||
            (int) $submissionFile->getData('fileStage') !==
                \PKP\submissionFile\SubmissionFile::SUBMISSION_FILE_PROOF) {
            return response()->json(['error' => 'Invalid galley file association'], 409);
        }

        $fileId = (int) $submissionFile->getData('fileId');

        $revision = Repo::submissionFile()
            ->getRevisions($submissionFileId)
            ->first(fn ($r) => (int) $r->fileId === $fileId);

        if (!$revision || !$revision->path ||
            $revision->mimetype !== 'application/pdf') {
            return response()->json(['error' => 'Current PDF revision not found'], 409);
        }

        $stream = null;

        try {
            $fs = app()->get('file')->fs;
            $expectedBytes = $fs->fileSize($revision->path);
            $stream = $fs->readStream($revision->path);

            if (!is_resource($stream)) {
                throw new \RuntimeException('File stream unavailable');
            }

            $hash = hash_init('sha256');
            $bytes = hash_update_stream($hash, $stream);

            if ($bytes === false || !feof($stream) ||
                $bytes !== $expectedBytes || $bytes === 0) {
                throw new \RuntimeException('Incomplete file read');
            }

            $sha256 = hash_final($hash);

        } catch (\Throwable $e) {
            return response()->json([
                'error' => 'Unable to verify PDF integrity'
            ], 500);
        } finally {
            if (is_resource($stream)) {
                fclose($stream);
            }
        }

        return response()->json([
            'publication_id' => $publicationId,
            'galley_id' => $galleyId,
            'ar_identifier' => $galley->getStoredPubId('other::alexandriaReview'),
            'submission_file_id' => $submissionFileId,
            'file_id' => $fileId,
            'bytes' => $bytes,
            'sha256' => $sha256,
        ])->header('Cache-Control', 'no-store');
    }

    public function getCapabilities()
    {
        $schemaService = app()->get('schema');
        $schema = $schemaService->get('galley');

        $arIdentifierAvailable = isset(
            $schema->properties->{'pub-id::other::alexandriaReview'}
        );

        return response()->json([
            'integration' => 'alexandriaReview',
            'protocol_version' => 1,
            'capabilities' => [
                'handshake' => true,
                'galley_schema_extension' => $arIdentifierAvailable,
                'galley_creation' => false,
                'automated_publication' => false
            ]
        ]);
    }
}
