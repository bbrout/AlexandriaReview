function require(condition, code) {
    if (!condition) {
        throw Object.assign(
            new Error(code),
            { code }
        );
    }
}

function validText(value) {
    return (
        typeof value === 'string' &&
        value.trim().length > 0 &&
        value.length <= 255 &&
        !/[\x00-\x1f\x7f]/.test(value)
    );
}

export function buildNativeContributor({
    primaryAuthorName,
    correspondenceEmail,
    givenName = null,
    familyName = null
} = {}) {
    require(
        validText(primaryAuthorName),
        'native_primary_author_name_invalid'
    );

    require(
        typeof correspondenceEmail === 'string' &&
        correspondenceEmail.length <= 254 &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/
            .test(correspondenceEmail),
        'native_primary_author_email_invalid'
    );

    // Do not infer a surname from an unstructured
    // author name. Preserve the supplied public name.
    if (givenName === null && familyName === null) {
        givenName = primaryAuthorName;
        familyName = '';
    }

    require(
        validText(givenName) &&
        (
            familyName === '' ||
            validText(familyName)
        ),
        'native_primary_author_components_invalid'
    );

    return Object.freeze([
        Object.freeze({
            givenName: givenName.trim(),
            familyName: familyName.trim(),
            preferredPublicName:
                primaryAuthorName.trim(),
            email: correspondenceEmail.trim()
        })
    ]);
}

export function buildContributorsFromAuthorMetadata({
    author
} = {}) {
    require(
        author &&
        typeof author.authorText === 'string',
        'native_author_metadata_required'
    );

    const lines = author.authorText
        .replace(/\r\n?/g, '\n')
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean);

    require(
        lines.length === 1,
        'native_primary_author_name_ambiguous'
    );

    const name = lines[0];

    // Reject obvious composite author lists and
    // institutional descriptions. Never truncate
    // the authoritative names-and-affiliations text.
    require(
        !/[;&]/.test(name) &&
        !/\s(?:and|et al\.?)\s/i.test(name) &&
        !/\bet al\.?$/i.test(name) &&
        !/\b(?:university|department|institute|faculty|college|laboratory)\b/i
            .test(name),
        'native_primary_author_name_ambiguous'
    );

    return buildNativeContributor({
        primaryAuthorName: name,
        correspondenceEmail:
            author.correspondenceEmail
    });
}
