function require(condition, code, unknown = false) {
    if (!condition) {
        throw Object.assign(
            new Error(code),
            {
                code,
                outcomeUnknown: unknown
            }
        );
    }
}

function validId(value) {
    return (
        /^[1-9]\d*$/.test(String(value)) &&
        Number.isSafeInteger(Number(value))
    );
}

function validText(value) {
    return (
        typeof value === 'string' &&
        value.trim().length > 0 &&
        value.length <= 255 &&
        !/[\x00-\x1f\x7f]/.test(value)
    );
}

export function createContributorOperations({
    http,
    metadataPath,
    readPublicationState
} = {}) {
    require(
        typeof http?.request === 'function' &&
        typeof metadataPath === 'function' &&
        typeof readPublicationState === 'function',
        'ojs_contributor_dependencies_required'
    );

    function normalizeInput(input) {
        require(
            input &&
            validId(input.remoteSubmissionId) &&
            validId(input.remotePublicationId) &&
            validId(input.userGroupId) &&
            typeof input.locale === 'string' &&
            /^[a-zA-Z]{2,3}(?:[-_][a-zA-Z]{2,8})*$/
                .test(input.locale),
            'ojs_invalid_contributor_identity'
        );

        require(
            Array.isArray(input.contributors) &&
            input.contributors.length > 0 &&
            input.contributors.length <= 100,
            'ojs_invalid_contributor_list'
        );

        const contributors = input.contributors.map(
            (author, index) => {
                require(
                    validText(author.givenName) &&
                    (
                        author.familyName === '' ||
                        validText(author.familyName)
                    ) &&
                    validText(author.preferredPublicName) &&
                    typeof author.email === 'string' &&
                    author.email.length <= 254 &&
                    /^[^\s@]+@[^\s@]+\.[^\s@]+$/
                        .test(author.email),
                    'ojs_invalid_contributor_metadata'
                );

                return Object.freeze({
                    givenName: author.givenName.trim(),
                    familyName: author.familyName.trim(),
                    preferredPublicName:
                        author.preferredPublicName.trim(),
                    email: author.email.trim(),
                    seq: index + 1
                });
            }
        );

        const keys = contributors.map(
            author => JSON.stringify([
                author.givenName,
                author.familyName,
                author.preferredPublicName,
                author.email
            ])
        );

        require(
            new Set(keys).size === keys.length,
            'ojs_duplicate_contributor_input'
        );

        return Object.freeze({
            remoteSubmissionId:
                String(input.remoteSubmissionId),
            remotePublicationId:
                String(input.remotePublicationId),
            userGroupId: Number(input.userGroupId),
            locale: input.locale,
            contributors: Object.freeze(contributors)
        });
    }

    function endpoint(input) {
        return metadataPath(
            input.remoteSubmissionId,
            input.remotePublicationId
        ) + '/contributors';
    }

    async function readContributors(input) {
        const response = await http.request(
            endpoint(input),
            {
                query: {
                    count: 100
                }
            }
        );

        const data = response.data;

        require(
            response.status === 200 &&
            data &&
            Array.isArray(data.items) &&
            Number.isSafeInteger(data.itemsMax) &&
            data.itemsMax === data.items.length &&
            data.items.length <= 100,
            'ojs_invalid_contributor_inventory'
        );

        const ids = new Set();

        const authors = data.items.map(author => {
            require(
                validId(author.id) &&
                !ids.has(String(author.id)) &&
                String(author.publicationId) ===
                    input.remotePublicationId &&
                Number.isSafeInteger(author.userGroupId) &&
                Number.isSafeInteger(author.seq),
                'ojs_contributor_identity_conflict'
            );

            ids.add(String(author.id));

            return Object.freeze({
                id: String(author.id),
                publicationId:
                    String(author.publicationId),
                userGroupId: author.userGroupId,
                givenName:
                    author.givenName?.[input.locale] ?? '',
                familyName:
                    author.familyName?.[input.locale] ?? '',
                preferredPublicName:
                    author.preferredPublicName?.[
                        input.locale
                    ] ?? '',
                email: author.email,
                seq: author.seq,
                includeInBrowse: author.includeInBrowse
            });
        });

        return Object.freeze(
            authors.sort((a, b) => a.seq - b.seq)
        );
    }

    function matches(actual, expected, input) {
        return (
            actual.userGroupId === input.userGroupId &&
            actual.givenName === expected.givenName &&
            actual.familyName === expected.familyName &&
            actual.preferredPublicName ===
                expected.preferredPublicName &&
            actual.email === expected.email &&
            actual.includeInBrowse === true
        );
    }

    function requireMatchingPrefix(actual, input) {
        require(
            actual.length <= input.contributors.length,
            'ojs_unexpected_existing_contributors'
        );

        require(
            actual.every((author, index) =>
                matches(
                    author,
                    input.contributors[index],
                    input
                )
            ),
            'ojs_existing_contributor_conflict'
        );

        require(
            new Set(
                actual.map(author => author.seq)
            ).size === actual.length,
            'ojs_contributor_sequence_conflict'
        );
    }

    function evidence(input, authors, recovered) {
        return Object.freeze({
            remoteSubmissionId:
                input.remoteSubmissionId,
            remotePublicationId:
                input.remotePublicationId,
            contributorIds: Object.freeze(
                authors.map(author => author.id)
            ),
            contributorCount: authors.length,
            verified: true,
            recovered
        });
    }

    async function verifyContributors(rawInput) {
        const input = normalizeInput(rawInput);

        const authors =
            await readContributors(input);

        requireMatchingPrefix(authors, input);

        require(
            authors.length === input.contributors.length,
            'ojs_contributor_delivery_incomplete'
        );

        return evidence(input, authors, true);
    }

    async function deliverContributors(rawInput) {
        const input = normalizeInput(rawInput);

        const publication =
            await readPublicationState(input);

        require(
            publication.remoteSubmissionId ===
                input.remoteSubmissionId &&
            publication.remotePublicationId ===
                input.remotePublicationId,
            'ojs_contributor_publication_mismatch'
        );

        let authors = await readContributors(input);

        requireMatchingPrefix(authors, input);

        if (
            authors.length === input.contributors.length
        ) {
            return evidence(input, authors, true);
        }

        require(
            publication.status === 1,
            'ojs_contributor_publication_not_editable'
        );

        while (
            authors.length < input.contributors.length
        ) {
            const expected =
                input.contributors[authors.length];

            const previousIds =
                authors.map(author => author.id);

            const current =
                await readPublicationState(input);

            require(
                current.status === 1 &&
                current.remotePublicationId ===
                    input.remotePublicationId &&
                current.remoteSubmissionId ===
                    input.remoteSubmissionId,
                'ojs_contributor_publication_changed'
            );

            const before =
                await readContributors(input);

            requireMatchingPrefix(before, input);

            require(
                JSON.stringify(
                    before.map(author => author.id)
                ) === JSON.stringify(previousIds),
                'ojs_contributor_inventory_changed'
            );

            const json = {
                publicationId:
                    Number(input.remotePublicationId),
                userGroupId: input.userGroupId,
                givenName: {
                    [input.locale]: expected.givenName
                },
                familyName: {
                    [input.locale]: expected.familyName
                },
                preferredPublicName: {
                    [input.locale]:
                        expected.preferredPublicName
                },
                email: expected.email,
                includeInBrowse: true,
                seq: expected.seq,
                orcid: null,
                affiliations: []
            };

            let response;

            try {
                response = await http.request(
                    endpoint(input),
                    {
                        method: 'POST',
                        json
                    }
                );

                require(
                    [200, 201].includes(response.status) &&
                    validId(response.data?.id),
                    'ojs_contributor_creation_unconfirmed',
                    true
                );

                authors = await readContributors(input);

                requireMatchingPrefix(authors, input);

                require(
                    authors.length ===
                        previousIds.length + 1 &&
                    previousIds.every(
                        (id, index) =>
                            authors[index].id === id
                    ) &&
                    authors.at(-1).id ===
                        String(response.data.id),
                    'ojs_contributor_readback_conflict',
                    true
                );

            } catch (cause) {
                throw Object.assign(
                    new Error(
                        'ojs_contributor_delivery_interrupted'
                    ),
                    {
                        code:
                            'ojs_contributor_delivery_interrupted',
                        outcomeUnknown: true,
                        cause
                    }
                );
            }
        }

        return evidence(input, authors, false);
    }

    return Object.freeze({
        readContributors,
        verifyContributors,
        deliverContributors
    });
}
