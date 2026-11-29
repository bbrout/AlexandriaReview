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

        $controller->requiresSubmissionAccess[] = 'attachGalleyPdf';
        $controller->requiresPublicationWriteAccess[] = 'attachGalleyPdf';
        $controller->requiresProductionStageAccess[] = 'attachGalleyPdf';

        $handler->addRoute(
            'POST',
            '{submissionId}/publications/{publicationId}/ar-galleys/{galleyId}/attachment',
            $this->attachGalleyPdf(...),
            'alexandriaReview.attachGalleyPdf',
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

    public function attachGalleyPdf(Request $request)
    {
        $pkpRequest = Application::get()->getRequest();

        $controller = $pkpRequest->getRouter()
            ->getHandler()->getApiController();

        $submission = $controller->getAuthorizedContextObject(
            Application::ASSOC_TYPE_SUBMISSION
        );

        $context = $pkpRequest->getContext();
        $user = $pkpRequest->getUser();

        $publicationId = (int) $request->route('publicationId');
        $galleyId = (int) $request->route('galleyId');

        if (!$submission || !$context || !$user ||
            (int) $submission->getData('contextId') !==
                (int) $context->getId()) {
            return response()->json([
                'error' => 'Invalid submission context'
            ], 403);
        }

        $upload = $this->validatePdfUpload($request);

        if (isset($upload['error'])) {
            return response()->json($upload, 422);
        }

        $storagePath = null;

        try {
            return DB::transaction(function () use (
                $request,
                $submission,
                $context,
                $user,
                $publicationId,
                $galleyId,
                $upload,
                &$storagePath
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

                $galley = Repo::galley()->get(
                    $galleyId,
                    $publicationId
                );

                if (!$galley ||
                    (int) $galley->getData('publicationId') !==
                        $publicationId ||
                    $galley->getStoredPubId(
                        'other::alexandriaReview'
                    ) !== $upload['ar_identifier']) {
                    return response()->json([
                        'error' => 'AR galley not found'
                    ], 404);
                }

                // An identical retry must not create another file.
                if ($galley->getData('submissionFileId')) {
                    $verified = $this->getGalleyChecksum($request);

                    if ($verified->getStatusCode() !== 200) {
                        return $verified;
                    }

                    $data = $verified->getData(true);

                    if (!hash_equals(
                        $upload['sha256'],
                        $data['sha256']
                    ) || $upload['bytes'] !== $data['bytes']) {
                        return response()->json([
                            'error' => 'Galley already has a different PDF'
                        ], 409);
                    }

                    $data['created'] = false;

                    return response()->json($data, 200)
                        ->header('Cache-Control', 'no-store');
                }

                if (in_array((int) $locked->status, [
                    PKPSubmission::STATUS_PUBLISHED,
                    PKPSubmission::STATUS_SCHEDULED
                ], true)) {
                    return response()->json([
                        'error' => 'Publication is published or scheduled'
                    ], 409);
                }

                $genreId = $this->resolvePrimaryGenre(
                    (int) $context->getId(),
                    $upload['genre_id']
                );

                if ($genreId === null) {
                    return response()->json([
                        'error' => 'Valid primary file genre required'
                    ], 422);
                }

                $submissionDir = Repo::submissionFile()
                    ->getSubmissionDir(
                        $context->getId(),
                        $submission->getId()
                    );

                $storagePath = $submissionDir . '/ar-' .
                    bin2hex(random_bytes(16)) . '.pdf';

                $fileId = app()->get('file')->add(
                    $upload['path'],
                    $storagePath
                );

                $locale = $submission->getData('locale');

                $params = [
                    'fileId' => (int) $fileId,
                    'submissionId' => (int) $submission->getId(),
                    'uploaderUserId' => (int) $user->getId(),
                    'fileStage' =>
                        \PKP\submissionFile\SubmissionFile::SUBMISSION_FILE_PROOF,
                    'assocType' => Application::ASSOC_TYPE_REPRESENTATION,
                    'assocId' => $galleyId,
                    'genreId' => $genreId,
                    'name' => [
                        $locale => 'AR-publication-package.pdf'
                    ],
                ];

                $errors = Repo::submissionFile()->validate(
                    null,
                    $params,
                    $context->getSupportedSubmissionMetadataLocales(),
                    $locale
                );

                if ($errors) {
                    throw new \RuntimeException(
                        'Native submission file validation failed'
                    );
                }

                $submissionFileId = Repo::submissionFile()->add(
                    Repo::submissionFile()->newDataObject($params)
                );

                $verified = $this->getGalleyChecksum($request);

                if ($verified->getStatusCode() !== 200) {
                    throw new \RuntimeException(
                        'Stored PDF verification failed'
                    );
                }

                $data = $verified->getData(true);

                if ((int) $data['submission_file_id'] !==
                        (int) $submissionFileId ||
                    (int) $data['file_id'] !== (int) $fileId ||
                    $data['bytes'] !== $upload['bytes'] ||
                    !hash_equals(
                        $upload['sha256'],
                        $data['sha256']
                    )) {
                    throw new \RuntimeException(
                        'Stored PDF integrity mismatch'
                    );
                }

                $data['created'] = true;

                return response()->json($data, 201)
                    ->header('Cache-Control', 'no-store');
            });

        } catch (\Throwable $e) {
            if ($storagePath !== null) {
                $cleaned = $this->cleanupUncommittedPdf(
                    $storagePath
                );

                if (!$cleaned) {
                    error_log(
                        'Alexandria Review: PDF reconciliation required: ' .
                        $storagePath
                    );
                }
            }

            error_log(
                'Alexandria Review attachment failed: ' .
                $e->getMessage()
            );

            return response()->json([
                'error' => 'Unable to complete PDF attachment'
            ], 500);
        }
    }

    private function cleanupUncommittedPdf(string $path): bool
    {
        try {
            // Never remove a file while a transaction remains open.
            if (DB::transactionLevel() !== 0) {
                return false;
            }

            // Preserve any file referenced by a committed database record.
            if (DB::table('files')->where('path', $path)->exists()) {
                return false;
            }

            $fs = app()->get('file')->fs;

            if ($fs->has($path)) {
                $fs->delete($path);
            }

            return !$fs->has($path);

        } catch (\Throwable $e) {
            error_log(
                'Alexandria Review: PDF cleanup failed for ' . $path
            );

            return false;
        }
    }

    private function validatePdfUpload(Request $request): array
    {
        $expectedHash = $request->input('sha256');
        $arId = $request->input('ar_identifier');
        $genreId = $request->input('genre_id');

        if (!is_string($expectedHash) ||
            !preg_match('/^[a-fA-F0-9]{64}$/D', $expectedHash)) {
            return ['error' => 'Invalid SHA-256 checksum'];
        }

        if (!is_string($arId) ||
            !preg_match('/^[A-Za-z0-9._:-]{1,128}$/D', $arId)) {
            return ['error' => 'Invalid AR identifier'];
        }

        if ($genreId !== null) {
            $genreId = filter_var(
                $genreId,
                FILTER_VALIDATE_INT,
                ['options' => ['min_range' => 1]]
            );

            if ($genreId === false) {
                return ['error' => 'Invalid genre identifier'];
            }
        }

        $file = $request->file('file');

        if (!$file || is_array($file) || !$file->isValid()) {
            return ['error' => 'Missing or invalid file upload'];
        }

        $path = $file->getRealPath();

        if (!$path || !is_uploaded_file($path)) {
            return ['error' => 'Invalid uploaded file'];
        }

        $bytes = filesize($path);

        if ($bytes === false || $bytes === 0) {
            return ['error' => 'Empty or unreadable PDF'];
        }

        $mime = (new \finfo(FILEINFO_MIME_TYPE))->file($path);

        if ($mime !== 'application/pdf' ||
            file_get_contents($path, false, null, 0, 5) !== '%PDF-') {
            return ['error' => 'Uploaded file is not a PDF'];
        }

        $actualHash = hash_file('sha256', $path);

        if ($actualHash === false ||
            !hash_equals(strtolower($expectedHash), $actualHash)) {
            return ['error' => 'PDF checksum mismatch'];
        }

        return [
            'path' => $path,
            'bytes' => $bytes,
            'sha256' => $actualHash,
            'ar_identifier' => $arId,
            'genre_id' => $genreId,
        ];
    }

    private function resolvePrimaryGenre(
        int $contextId,
        ?int $requestedGenreId
    ): ?int {
        $genreDao = \PKP\db\DAORegistry::getDAO('GenreDAO');

        $genres = $genreDao->getPrimaryByContextId($contextId);

        $eligible = [];

        while ($genre = $genres->next()) {
            $eligible[] = (int) $genre->getId();
        }

        if ($requestedGenreId !== null) {
            return in_array($requestedGenreId, $eligible, true)
                ? $requestedGenreId
                : null;
        }

        return count($eligible) === 1
            ? $eligible[0]
            : null;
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
