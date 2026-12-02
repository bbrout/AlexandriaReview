function require(condition, code) {
    if (!condition) {
        throw Object.assign(
            new Error(code),
            { code }
        );
    }
}

function validId(value) {
    return (
        typeof value === 'string' &&
        /^[1-9]\d*$/.test(value) &&
        Number.isSafeInteger(Number(value))
    );
}

export async function progressEditorial({
    adapter,
    identity,
    candidate,
    originalSubmissionFileId,
    renew,
    onSubmitted
} = {}) {
    for (const method of [
        'readSubmissionFileChecksum',
        'readEditorialState',
        'submitSubmission',
        'promoteToCopyediting',
        'acceptExternalReview',
        'promoteToProduction',
        'sendToProduction'
    ]) {
        require(
            typeof adapter?.[method] === 'function',
            'editorial_adapter_method_missing'
        );
    }

    require(
        typeof renew === 'function' &&
        typeof onSubmitted === 'function',
        'editorial_callbacks_required'
    );

    require(
        identity &&
        typeof identity.integrationIdentifier === 'string' &&
        /^[A-Za-z0-9._:-]{1,128}$/.test(
            identity.integrationIdentifier
        ) &&
        validId(identity.remoteSubmissionId) &&
        validId(identity.remotePublicationId) &&
        validId(originalSubmissionFileId),
        'editorial_identity_invalid'
    );

    require(
        candidate &&
        typeof candidate.sha256 === 'string' &&
        /^[a-f0-9]{64}$/.test(candidate.sha256) &&
        Number.isSafeInteger(candidate.bytes) &&
        candidate.bytes > 0 &&
        candidate.bytes <= 32 * 1024 * 1024,
        'editorial_candidate_invalid'
    );

    const expected = Object.freeze({
        ...identity,
        sha256: candidate.sha256,
        bytes: candidate.bytes
    });

    function checkIdentity(result) {
        require(
            result &&
            result.remoteSubmissionId ===
                expected.remoteSubmissionId &&
            result.remotePublicationId ===
                expected.remotePublicationId,
            'editorial_remote_identity_mismatch'
        );
    }

    function checkVerified(result) {
        checkIdentity(result);

        require(
            result.verified === true,
            'editorial_operation_not_verified'
        );
    }

    function checkPackage(result) {
        checkVerified(result);

        require(
            result.sha256 === expected.sha256 &&
            result.bytes === expected.bytes &&
            validId(result.remoteSubmissionFileId) &&
            validId(result.remoteStorageFileId),
            'editorial_package_evidence_mismatch'
        );
    }

    await renew();

    const original =
        await adapter.readSubmissionFileChecksum(
            expected
        );

    checkPackage(original);

    require(
        original.remoteSubmissionFileId ===
            originalSubmissionFileId &&
        original.integrationIdentifier ===
            expected.integrationIdentifier,
        'editorial_original_file_mismatch'
    );

    const promotionInput = Object.freeze({
        ...expected,
        originalSubmissionFileId,
        remoteSubmissionFileId:
            originalSubmissionFileId,
        remoteStorageFileId:
            original.remoteStorageFileId
    });

    await renew();

    const submitted =
        await adapter.submitSubmission(expected);

    checkVerified(submitted);

    await renew();

    await onSubmitted(submitted);

    await renew();

    const copyediting =
        await adapter.promoteToCopyediting(
            promotionInput
        );

    checkPackage(copyediting);

    require(
        copyediting.fileStage === 6 &&
        copyediting.remoteStorageFileId ===
            original.remoteStorageFileId &&
        copyediting.remoteSubmissionFileId !==
            originalSubmissionFileId,
        'editorial_copyediting_evidence_mismatch'
    );

    await renew();

    const accepted =
        await adapter.acceptExternalReview(expected);

    checkVerified(accepted);

    await renew();

    const production =
        await adapter.promoteToProduction({
            ...promotionInput,
            remoteSubmissionFileId:
                copyediting.remoteSubmissionFileId
        });

    checkPackage(production);

    require(
        production.fileStage === 11 &&
        production.remoteStorageFileId ===
            original.remoteStorageFileId &&
        production.remoteSubmissionFileId !==
            originalSubmissionFileId &&
        production.remoteSubmissionFileId !==
            copyediting.remoteSubmissionFileId,
        'editorial_production_file_mismatch'
    );

    await renew();

    const transferred =
        await adapter.sendToProduction(expected);

    checkVerified(transferred);

    await renew();

    const finalState =
        await adapter.readEditorialState(expected);

    checkIdentity(finalState);

    require(
        finalState.submitted === true &&
        finalState.stageId === 5 &&
        finalState.status === 1,
        'editorial_final_state_mismatch'
    );

    await renew();

    const finalProof =
        await adapter.readSubmissionFileChecksum(
            expected
        );

    checkPackage(finalProof);

    require(
        finalProof.remoteSubmissionFileId ===
            originalSubmissionFileId &&
        finalProof.remoteStorageFileId ===
            original.remoteStorageFileId &&
        finalProof.integrationIdentifier ===
            expected.integrationIdentifier,
        'editorial_original_changed'
    );

    await renew();

    return Object.freeze({
        ...expected,
        originalSubmissionFileId,
        copyeditingFileId:
            copyediting.remoteSubmissionFileId,
        productionFileId:
            production.remoteSubmissionFileId,
        remoteStorageFileId:
            original.remoteStorageFileId,
        stageId: 5,
        verified: true
    });
}
