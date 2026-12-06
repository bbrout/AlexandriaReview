import {
    createMetadataRepository,
    verifyMetadataBinding
} from '../publication/metadata-repository.js';

import {
    encodePublicationConfiguration
} from '../publication/configuration-repository.js';

import { buildContributorsFromAuthorMetadata } from '../publication/native-contributor.js';
import {
    createPublicationInputLoader
} from './publication-inputs.js';

import {
    createJournalContextLoader
} from './journal-context.js';

import {
    createPublicationRepository
} from '../publication/repository.js';

import {
    createConfigurationRepository,
    normalizePublicationConfiguration
} from '../publication/configuration-repository.js';

import {
    preparePublicationMetadata,
    prepareAuthorMetadata
} from '../publication/metadata.js';

function require(condition, code) {
    if (!condition) {
        throw Object.assign(
            new Error(code),
            { code }
        );
    }
}

export function bindConfiguration(inputs, configuration) {
    const frozen =
        normalizePublicationConfiguration(
            configuration
        );

    require(
        frozen.journalId === inputs.journalId &&
        frozen.reviewOutcome === inputs.reviewOutcome,
        'publication_context_configuration_mismatch'
    );

    require(
        inputs.record.remote_issue_id == null ||
        String(inputs.record.remote_issue_id) ===
            frozen.remoteIssueId,
        'publication_context_assigned_issue_mismatch'
    );

    return frozen;
}

export function createPublicationContextLoader({
    db,
    inputLoader = createPublicationInputLoader({ db }),
    journalLoader = createJournalContextLoader({ db }),
    configurationRepository =
        createConfigurationRepository({
            db,
            publicationRepository:
                createPublicationRepository(db)
        }),
    metadataRepository =
        createMetadataRepository({
            db,
            publicationRepository:
                createPublicationRepository(db)
        }),
    prepareMetadata = preparePublicationMetadata,
    prepareAuthor = prepareAuthorMetadata,
    buildContributors =
        buildContributorsFromAuthorMetadata
} = {}) {
    require(
        typeof buildContributors === 'function',
        'publication_contributor_builder_required'
    );

    async function load(jobId) {
        const inputs = await inputLoader.load(jobId);

        const stored =
            await configurationRepository.read(
                inputs.jobId
            );

        let journal;
        let configuration;

        if (stored !== null) {
            configuration =
                bindConfiguration(inputs, stored);

            journal = await journalLoader.load({
                journalId: inputs.journalId,
                job: inputs.record,
                expectedContextId:
                    configuration.contextId,
                frozenConfiguration: configuration
            });

        } else {
            require(
                ['queued', 'retry_pending'].includes(
                    inputs.record.job_status
                ) &&
                inputs.record.milestone ===
                    'package_prepared' &&
                inputs.record.remote_issue_id == null,
                'publication_context_snapshot_missing'
            );

            journal = await journalLoader.load({
                journalId: inputs.journalId,
                job: inputs.record
            });

            const discovered = journal.configuration;

            configuration = bindConfiguration(
                inputs,
                {
                    ...discovered,
                    journalId: inputs.journalId,
                    integrationType:
                        journal.integrationType,
                    baseUrl: journal.baseUrl,
                    reviewOutcome:
                        inputs.reviewOutcome,
                    sectionId:
                        inputs.reviewOutcome ===
                            'acceptable'
                            ? discovered.acceptableSectionId
                            : discovered.unacceptableSectionId
                }
            );
        }

        require(
            journal.journalId === inputs.journalId &&
            journal.integrationType === 'ojs' &&
            journal.baseUrl === configuration.baseUrl &&
            journal.adapter?.integrationType === 'ojs',
            'publication_context_adapter_mismatch'
        );

        let snapshot =
            await metadataRepository.read(
                inputs.jobId
            );

        const bindingJob = {
            id: inputs.jobId,
            package_sha256: inputs.packageSha256
        };

        if (snapshot !== null) {
            require(
                stored !== null,
                'publication_context_configuration_missing'
            );

            verifyMetadataBinding({
                snapshot,
                job: bindingJob,
                configuration
            });

        } else {
            require(
                ['queued', 'retry_pending'].includes(
                    inputs.record.job_status
                ) &&
                inputs.record.milestone ===
                    'package_prepared' &&
                inputs.record.remote_issue_id == null,
                'publication_context_metadata_snapshot_missing'
            );

            const metadata = prepareMetadata({
                record: {
                    ...inputs.record,
                    ojs_section_default_id:
                        configuration.acceptableSectionId,
                    ojs_section_unacceptable_id:
                        configuration.unacceptableSectionId
                },
                uploadRoot: inputs.uploadRoot
            });

            require(
                metadata.sectionId ===
                    configuration.sectionId &&
                metadata.reviewOutcome ===
                    configuration.reviewOutcome,
                'publication_context_metadata_mismatch'
            );

            const author = prepareAuthor({
                record: inputs.record,
                uploadRoot: inputs.uploadRoot
            });

            const contributors =
                await buildContributors({
                    author,
                    locale: configuration.locale
                });

            require(
                Array.isArray(contributors) &&
                contributors.length > 0,
                'publication_context_contributors_missing'
            );

            const persisted =
                await configurationRepository.freeze(
                    inputs.jobId,
                    configuration
                );

            configuration = bindConfiguration(
                inputs,
                persisted.configuration
            );

            const saved =
                await metadataRepository.freeze(
                    inputs.jobId,
                    {
                        metadataVersion: 1,
                        jobId: inputs.jobId,
                        packageSha256:
                            inputs.packageSha256,
                        configurationSha256:
                            encodePublicationConfiguration(
                                configuration
                            ).sha256,
                        metadata,
                        contributors
                    }
                );

            snapshot = saved.snapshot;

            verifyMetadataBinding({
                snapshot,
                job: bindingJob,
                configuration
            });
        }

        const metadata = snapshot.metadata;
        const contributors = snapshot.contributors;

        return Object.freeze({
            jobId: inputs.jobId,
            contractId: inputs.contractId,
            source: inputs.source,
            adapter: journal.adapter,
            metadata,
            sectionId: configuration.sectionId,
            locale: configuration.locale,
            genreId: configuration.genreId,

            completion: Object.freeze({
                contributors,
                userGroupId:
                    configuration.userGroupId,
                remoteIssueId:
                    configuration.remoteIssueId,
                publishMode:
                    configuration.publishMode,
                galleyLabel:
                    configuration.galleyLabel,
                baseUrl:
                    configuration.baseUrl
            })
        });
    }

    return Object.freeze({ load });
}
