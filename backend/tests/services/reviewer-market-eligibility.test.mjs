import test from "node:test";
import assert from "node:assert/strict";

import {
    evaluateReviewerCoverage,
    loadReviewerCoverage
} from "../../lib/services/reviewer-market-eligibility.js";

const subject = (sections = []) => ({
    class_code: "500",
    division_code: "520",
    ...Object.fromEntries(
        sections.map((s, i) => [`section_code${i + 1}`, s])
    )
});

const contract = (
    sections = [],
    classCode = "500",
    divisionCode = "520",
    status = "active"
) => ({
    contract_status: status,
    categories_json: JSON.stringify({
        class_code: classCode,
        division_code: divisionCode,
        section_codes: sections
    })
});

const cases = [
    ["no contracts", subject(), [], false],

    ["economics cannot authorize astronomy",
        subject(), [contract([], "300", "330")], false],

    ["matching division", subject(), [contract()], true],

    ["terminated contract", subject(),
        [contract([], "500", "520", "terminated")], false],

    ["completed contract", subject(),
        [contract([], "500", "520", "completed")], false],

    ["restricted contract cannot authorize entire division",
        subject(), [contract(["523"])], false],

    ["restricted contract covers exact section",
        subject(["523"]), [contract(["523"])], true],

    ["restricted contract excludes other section",
        subject(["521"]), [contract(["523"])], false],

    ["unrestricted contract covers sections",
        subject(["521", "523"]), [contract()], true],

    ["multiple contracts jointly cover sections",
        subject(["521", "523"]),
        [contract(["521"]), contract(["523"])], true],

    ["multiple contracts leave missing section",
        subject(["521", "522", "523"]),
        [contract(["521"]), contract(["523"])], false],

    ["multiple restricted contracts do not imply entire division",
        subject(),
        [contract(["521"]), contract(["523"])], false],

    ["unrelated contract does not contribute coverage",
        subject(["523"]),
        [contract(["523"], "300", "330")], false],

    ["terminated supporting contract contributes nothing",
        subject(["521", "523"]),
        [
            contract(["521"]),
            contract(["523"], "500", "520", "terminated")
        ], false],

    ["another active contract preserves coverage",
        subject(["523"]),
        [
            contract(["523"], "500", "520", "terminated"),
            contract(["523"])
        ], true],

    ["malformed JSON fails closed",
        subject(),
        [{
            contract_status: "active",
            categories_json: "{"
        }], false],

    ["null classification fails closed",
        subject(),
        [{
            contract_status: "active",
            categories_json: null
        }], false],

    ["missing sections array fails closed",
        subject(),
        [{
            contract_status: "active",
            categories_json: {
                class_code: "500",
                division_code: "520"
            }
        }], false],

    ["missing offered classification",
        {}, [contract()], false]
];

for (const [name, offered, contracts, expected] of cases) {
    test(name, () => {
        assert.equal(
            evaluateReviewerCoverage(offered, contracts).eligible,
            expected
        );
    });
}

test("database loader scopes contracts to reviewer", async () => {
    const q = async (sql, params) => {
        assert.deepEqual(params, [16]);
        assert.match(sql, /reviewer_id = \?/);
        assert.match(sql, /contract_status = 'active'/);
        return [contract([], "300", "330")];
    };

    const result = await loadReviewerCoverage(q, 16, subject());
    assert.equal(result.eligible, false);
});

test("database loader supports transactional row locking", async () => {
    const q = async (sql, params) => {
        assert.deepEqual(params, [16]);
        assert.match(sql, /FOR UPDATE/);
        return [contract()];
    };

    const result = await loadReviewerCoverage(
        q, 16, subject(), { lock: true }
    );

    assert.equal(result.eligible, true);
});
