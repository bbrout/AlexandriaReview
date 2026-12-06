export function normalizeReviewText(text) {
    return String(text ?? "")
        .replace(/\r\n?/g, "\n")
        .trim()
        .split(/\n[ \t]*\n(?:[ \t]*\n)*/)
        .map(paragraph =>
            paragraph
                .replace(/[ \t]*\n[ \t]*/g, " ")
                .trim()
        )
        .filter(Boolean)
        .join("\n\n");
}
