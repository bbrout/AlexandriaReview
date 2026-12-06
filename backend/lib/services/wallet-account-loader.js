export function createWalletAccountLoader(db) {
    const pool =
        typeof db?.promise === "function"
            ? db.promise()
            : db;

    if (typeof pool?.execute !== "function") {
        throw new TypeError("Database execute interface required");
    }

    return async function loadAccount(role, wallet) {
        if (
            typeof wallet !== "string" ||
            !/^0x[0-9a-fA-F]{40}$/.test(wallet)
        ) {
            throw new TypeError("Invalid wallet");
        }

        let sql;

        if (role === "author") {
            sql = `
                SELECT
                    id,
                    wallet,
                    orcid_id,
                    email_verified,
                    1 AS account_active
                FROM authors
                WHERE LOWER(wallet) = LOWER(?)
                LIMIT 2
            `;
        } else if (role === "reviewer") {
            sql = `
                SELECT
                    id,
                    wallet_address AS wallet,
                    orcid_id,
                    email_verified,
                    is_active AS account_active
                FROM reviewers
                WHERE LOWER(wallet_address) = LOWER(?)
                LIMIT 2
            `;
        } else {
            throw new TypeError("Invalid identity role");
        }

        const [rows] = await pool.execute(sql, [wallet]);

        if (!Array.isArray(rows) || rows.length !== 1) {
            return null;
        }

        const row = rows[0];

        return Object.freeze({
            id: String(row.id),
            wallet: String(row.wallet).toLowerCase(),
            orcidId: row.orcid_id,
            emailVerified: Number(row.email_verified) === 1,
            active: Number(row.account_active) === 1
        });
    };
}
