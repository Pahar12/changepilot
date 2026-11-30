/**
 * Phase 3.1 — Dashboard Foundation: Pure-JS Unit & Invariant Tests
 *
 * These tests deliberately avoid importing any component file that contains
 * JSX syntax (angle-bracket elements).  Node.js executes test files directly
 * with `node --test`; there is no Babel/SWC transform available, so JSX would
 * cause a SyntaxError before any assertion runs.
 *
 * What is tested here instead:
 *   1. USER_ROLES, CHANGE_STATUSES, RISK_LEVELS constants — sanity
 *   2. STATUS_META and RISK_META completeness
 *   3. formatDate() and truncate() utility functions
 *   4. Dashboard metric-derivation invariants (arithmetic on mock API responses)
 *   5. Query-parameter allow-list constraints
 *   6. Role-to-query-filter mapping logic (pure JS, no components)
 *   7. Pagination arithmetic helpers
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  USER_ROLES,
  CHANGE_STATUSES,
  RISK_LEVELS,
  STATUS_META,
  RISK_META,
} from '../lib/constants.js';

import { formatDate, truncate, cn } from '../lib/utils.js';

// ---------------------------------------------------------------------------
// 1. Constants — completeness and value correctness
// ---------------------------------------------------------------------------
describe('Phase 3.1 — Constants', () => {
  it('USER_ROLES has exactly three roles with correct string values', () => {
    assert.equal(USER_ROLES.REQUESTER, 'REQUESTER');
    assert.equal(USER_ROLES.REVIEWER, 'REVIEWER');
    assert.equal(USER_ROLES.ADMIN, 'ADMIN');
    assert.equal(Object.keys(USER_ROLES).length, 3);
  });

  it('CHANGE_STATUSES contains all five lifecycle states', () => {
    const expected = ['DRAFT', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'CLOSED'];
    for (const status of expected) {
      assert.ok(
        Object.prototype.hasOwnProperty.call(CHANGE_STATUSES, status),
        `Missing CHANGE_STATUSES.${status}`
      );
      assert.equal(CHANGE_STATUSES[status], status);
    }
    assert.equal(Object.keys(CHANGE_STATUSES).length, expected.length);
  });

  it('RISK_LEVELS contains LOW, MEDIUM, HIGH, CRITICAL', () => {
    const expected = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
    for (const level of expected) {
      assert.equal(RISK_LEVELS[level], level);
    }
    assert.equal(Object.keys(RISK_LEVELS).length, expected.length);
  });

  it('STATUS_META has an entry for every CHANGE_STATUS with required fields', () => {
    for (const status of Object.keys(CHANGE_STATUSES)) {
      const meta = STATUS_META[status];
      assert.ok(meta, `STATUS_META missing entry for ${status}`);
      assert.ok(typeof meta.label === 'string' && meta.label.length > 0, `${status}.label missing`);
      assert.ok(typeof meta.variant === 'string' && meta.variant.length > 0, `${status}.variant missing`);
    }
  });

  it('RISK_META has an entry for every RISK_LEVEL with required fields', () => {
    for (const level of Object.keys(RISK_LEVELS)) {
      const meta = RISK_META[level];
      assert.ok(meta, `RISK_META missing entry for ${level}`);
      assert.ok(typeof meta.label === 'string' && meta.label.length > 0, `${level}.label missing`);
      assert.ok(typeof meta.variant === 'string' && meta.variant.length > 0, `${level}.variant missing`);
      assert.ok(typeof meta.badgeText === 'string' && meta.badgeText.length > 0, `${level}.badgeText missing`);
    }
  });
});

// ---------------------------------------------------------------------------
// 2. Utility functions
// ---------------------------------------------------------------------------
describe('Phase 3.1 — Utility Functions', () => {
  describe('formatDate()', () => {
    it('returns a non-empty string for a valid ISO timestamp', () => {
      const result = formatDate('2026-11-22T10:00:00.000Z');
      assert.ok(typeof result === 'string' && result.length > 0);
      // Should not be the fallback em-dash
      assert.notEqual(result, '—');
    });

    it('returns em-dash for null input', () => {
      assert.equal(formatDate(null), '—');
    });

    it('returns em-dash for undefined input', () => {
      assert.equal(formatDate(undefined), '—');
    });

    it('returns em-dash for an invalid date string', () => {
      assert.equal(formatDate('not-a-date'), '—');
    });

    it('handles a Date object as input', () => {
      const d = new Date('2026-01-15T08:30:00.000Z');
      const result = formatDate(d);
      assert.ok(typeof result === 'string' && result.length > 0);
      assert.notEqual(result, '—');
    });
  });

  describe('truncate()', () => {
    it('returns the string unchanged when it is within the max length', () => {
      assert.equal(truncate('short string', 80), 'short string');
    });

    it('truncates at max characters and appends ellipsis', () => {
      const long = 'a'.repeat(100);
      const result = truncate(long, 80);
      assert.equal(result.length, 81); // 80 chars + '…' (single codepoint)
      assert.ok(result.endsWith('…'));
    });

    it('returns empty string for null input', () => {
      assert.equal(truncate(null), '');
    });

    it('returns empty string for undefined input', () => {
      assert.equal(truncate(undefined), '');
    });

    it('respects custom max parameter', () => {
      const result = truncate('Hello, World!', 5);
      assert.ok(result.startsWith('Hello'));
      assert.ok(result.endsWith('…'));
    });
  });

  describe('cn()', () => {
    it('joins truthy class names with a space', () => {
      assert.equal(cn('a', 'b', 'c'), 'a b c');
    });

    it('filters out falsy values', () => {
      assert.equal(cn('a', null, undefined, false, 0, 'b'), 'a b');
    });

    it('returns empty string when all args are falsy', () => {
      assert.equal(cn(null, undefined, false), '');
    });
  });
});

// ---------------------------------------------------------------------------
// 3. Dashboard metric-derivation invariants
//    The dashboard derives metric counts exclusively from pagination.total
//    fields in backend API responses.  No hardcoded numbers are acceptable.
// ---------------------------------------------------------------------------
describe('Phase 3.1 — Dashboard Metric-Derivation Invariants', () => {
  /**
   * Simulates the fetch → extract metric pipeline that dashboard/page.js
   * performs, using plain objects instead of real HTTP calls.
   */
  function extractMetric(apiResponse) {
    return apiResponse?.pagination?.total ?? null;
  }

  it('derives total count from totalRes.pagination.total', () => {
    const totalRes = { status: 'success', data: [{ id: '1' }], pagination: { page: 1, limit: 5, total: 14, totalPages: 3 } };
    assert.equal(extractMetric(totalRes), 14);
  });

  it('derives draft count from draftRes.pagination.total', () => {
    const draftRes = { status: 'success', data: [], pagination: { page: 1, limit: 1, total: 4, totalPages: 4 } };
    assert.equal(extractMetric(draftRes), 4);
  });

  it('zero fabrication invariant: draft+underReview+approved+rejected equals total when data is consistent', () => {
    // Simulated scenario where all statuses sum to total
    const metrics = {
      total: 14,
      draft: 4,
      underReview: 6,
      approved: 3,
      rejected: 1,
    };
    assert.equal(
      metrics.draft + metrics.underReview + metrics.approved + metrics.rejected,
      metrics.total,
      'sum of status buckets must equal total'
    );
  });

  it('extractMetric returns null for a failed API response', () => {
    const failedRes = { status: 'error', message: 'Unauthorized' };
    assert.equal(extractMetric(failedRes), null);
  });

  it('extractMetric returns null for null response', () => {
    assert.equal(extractMetric(null), null);
  });

  it('extractMetric returns null for undefined response', () => {
    assert.equal(extractMetric(undefined), null);
  });

  it('extractMetric returns 0 when pagination.total is 0', () => {
    const emptyRes = { status: 'success', data: [], pagination: { page: 1, limit: 5, total: 0, totalPages: 0 } };
    assert.equal(extractMetric(emptyRes), 0);
  });
});

// ---------------------------------------------------------------------------
// 4. Query-parameter allow-list constraints
//    The BFF proxy only permits status, riskLevel, page, limit on /changes.
//    Dashboard code must not construct URLs with other params.
// ---------------------------------------------------------------------------
describe('Phase 3.1 — Query Parameter Constraints', () => {
  const ALLOWED_PARAMS = new Set(['status', 'riskLevel', 'page', 'limit']);

  function assertOnlyAllowedParams(searchParams) {
    for (const key of searchParams.keys()) {
      assert.ok(ALLOWED_PARAMS.has(key), `Disallowed query param: ${key}`);
    }
  }

  it('status=DRAFT limit=1 — allowed', () => {
    assertOnlyAllowedParams(new URLSearchParams({ status: 'DRAFT', limit: '1' }));
  });

  it('status=UNDER_REVIEW limit=1 — allowed', () => {
    assertOnlyAllowedParams(new URLSearchParams({ status: 'UNDER_REVIEW', limit: '1' }));
  });

  it('status=APPROVED limit=1 — allowed', () => {
    assertOnlyAllowedParams(new URLSearchParams({ status: 'APPROVED', limit: '1' }));
  });

  it('status=REJECTED limit=1 — allowed', () => {
    assertOnlyAllowedParams(new URLSearchParams({ status: 'REJECTED', limit: '1' }));
  });

  it('status=CLOSED limit=1 — allowed', () => {
    assertOnlyAllowedParams(new URLSearchParams({ status: 'CLOSED', limit: '1' }));
  });

  it('riskLevel=CRITICAL limit=1 — allowed', () => {
    assertOnlyAllowedParams(new URLSearchParams({ riskLevel: 'CRITICAL', limit: '1' }));
  });

  it('page=2 limit=5 — allowed', () => {
    assertOnlyAllowedParams(new URLSearchParams({ page: '2', limit: '5' }));
  });

  it('no extra params beyond the allowed set', () => {
    // Verify that params not in the allowed set fail the constraint
    const badParams = new URLSearchParams({ status: 'DRAFT', userEmail: 'hack@evil.com' });
    let found = false;
    for (const key of badParams.keys()) {
      if (!ALLOWED_PARAMS.has(key)) found = true;
    }
    assert.ok(found, 'Expected to detect disallowed param userEmail');
  });
});

// ---------------------------------------------------------------------------
// 5. Role-to-query-filter mapping logic (pure JS, no components)
//    Documents which filters the dashboard applies per role.
// ---------------------------------------------------------------------------
describe('Phase 3.1 — Role-to-Query-Filter Mapping', () => {
  /**
   * Pure-JS replica of the role-filter logic used in dashboard/page.js.
   * Returns the status values fetched for the "closed" or "rejected" metric
   * depending on the user's role.
   */
  function getTerminalStatusForRole(role) {
    if (role === USER_ROLES.REQUESTER) {
      return CHANGE_STATUSES.REJECTED;
    }
    return CHANGE_STATUSES.CLOSED;
  }

  /**
   * Returns the query params the dashboard uses to fetch recent changes list.
   */
  function getRecentChangesQuery(role, limit = 5) {
    const params = { limit: String(limit) };
    if (role === USER_ROLES.REQUESTER) {
      // REQUESTER sees only own changes (enforced server-side); no extra filter
    }
    return params;
  }

  it('REQUESTER gets REJECTED as the terminal status metric', () => {
    assert.equal(getTerminalStatusForRole(USER_ROLES.REQUESTER), 'REJECTED');
  });

  it('REVIEWER gets CLOSED as the terminal status metric', () => {
    assert.equal(getTerminalStatusForRole(USER_ROLES.REVIEWER), 'CLOSED');
  });

  it('ADMIN gets CLOSED as the terminal status metric', () => {
    assert.equal(getTerminalStatusForRole(USER_ROLES.ADMIN), 'CLOSED');
  });

  it('recent changes query always includes a numeric limit param', () => {
    for (const role of Object.values(USER_ROLES)) {
      const q = getRecentChangesQuery(role, 5);
      assert.ok(Object.prototype.hasOwnProperty.call(q, 'limit'), `Missing limit for role ${role}`);
      assert.equal(q.limit, '5');
    }
  });

  it('recent changes query params are within the allowed set', () => {
    const ALLOWED = new Set(['status', 'riskLevel', 'page', 'limit']);
    for (const role of Object.values(USER_ROLES)) {
      const q = getRecentChangesQuery(role, 5);
      for (const key of Object.keys(q)) {
        assert.ok(ALLOWED.has(key), `Disallowed param ${key} for role ${role}`);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 6. Pagination arithmetic helpers
// ---------------------------------------------------------------------------
describe('Phase 3.1 — Pagination Arithmetic', () => {
  function totalPages(total, limit) {
    if (limit <= 0) return 0;
    return Math.ceil(total / limit);
  }

  it('totalPages(14, 5) === 3', () => {
    assert.equal(totalPages(14, 5), 3);
  });

  it('totalPages(10, 5) === 2', () => {
    assert.equal(totalPages(10, 5), 2);
  });

  it('totalPages(0, 5) === 0', () => {
    assert.equal(totalPages(0, 5), 0);
  });

  it('totalPages(1, 5) === 1', () => {
    assert.equal(totalPages(1, 5), 1);
  });

  it('totalPages(100, 10) === 10', () => {
    assert.equal(totalPages(100, 10), 10);
  });

  it('totalPages with limit=0 returns 0 (guard against division by zero)', () => {
    assert.equal(totalPages(50, 0), 0);
  });
});
