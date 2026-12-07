import test from 'node:test';
import assert from 'node:assert/strict';

import {
    proposalTransition as transition
} from '../../lib/services/journal-proposal-decision.js';

for (const [status, role, accepted, expected] of [
    ['pending', 'reviewer', true, 'R_accepted'],
    ['pending', 'journal', true, 'J_accepted'],
    ['R_accepted', 'journal', true, 'active'],
    ['J_accepted', 'reviewer', true, 'active'],
    ['pending', 'reviewer', false, 'blacklisted'],
    ['pending', 'journal', false, 'blacklisted'],
    ['R_accepted', 'journal', false, 'blacklisted'],
    ['J_accepted', 'reviewer', false, 'blacklisted'],
    ['R_accepted', 'reviewer', true, 'R_accepted'],
    ['J_accepted', 'journal', true, 'J_accepted'],
    ['R_accepted', 'reviewer', false, 'R_accepted'],
    ['J_accepted', 'journal', false, 'J_accepted'],
    ['active', 'reviewer', false, 'active'],
    ['active', 'journal', false, 'active'],
    ['blacklisted', 'reviewer', true, 'blacklisted'],
    ['blacklisted', 'journal', true, 'blacklisted']
]) {
    test(`${status}: ${role} ${accepted} => ${expected}`, () => {
        assert.equal(
            transition(status, role, accepted),
            expected
        );
    });
}

test('invalid role rejected', () => {
    assert.throws(() =>
        transition('pending', 'author', true)
    );
});

test('invalid status rejected', () => {
    assert.throws(() =>
        transition('unknown', 'reviewer', true)
    );
});

test('invalid decision rejected', () => {
    assert.throws(() =>
        transition('pending', 'reviewer', 'false')
    );
});
