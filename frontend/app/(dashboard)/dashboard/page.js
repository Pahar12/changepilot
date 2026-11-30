'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useAuth } from '@/hooks/useAuth';
import { apiFetch, ApiError } from '@/lib/api';
import Badge from '@/components/common/Badge/Badge';
import Button from '@/components/common/Button/Button';
import btnStyles from '@/components/common/Button/Button.module.css';
import Alert from '@/components/common/Alert/Alert';
import MetricCard from '@/components/dashboard/MetricCard';
import RecentChangesTable from '@/components/dashboard/RecentChangesTable';
import { USER_ROLES } from '@/lib/constants';
import { cn } from '@/lib/utils';
import styles from './dashboard.module.css';

export default function DashboardPage() {
  const { user } = useAuth();
  const role = user?.role || USER_ROLES.REQUESTER;

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);

  // Real metrics derived strictly from backend API responses
  const [metrics, setMetrics] = useState({
    total: null,
    draft: null,
    underReview: null,
    approved: null,
    rejected: null,
    closed: null,
    critical: null
  });

  const [recentChanges, setRecentChanges] = useState([]);

  const fetchDashboardData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);

    try {
      // 1. Fetch recent changes (bounded to 5 records for dashboard preview)
      const recentPromise = apiFetch('/changes?limit=5');

      // 2. Execute bounded status count queries in parallel using limit=1 to read pagination.total
      const draftPromise = apiFetch('/changes?status=DRAFT&limit=1');
      const underReviewPromise = apiFetch('/changes?status=UNDER_REVIEW&limit=1');
      const approvedPromise = apiFetch('/changes?status=APPROVED&limit=1');

      // Role-specific secondary queries
      const rejectedPromise = role === USER_ROLES.REQUESTER
        ? apiFetch('/changes?status=REJECTED&limit=1')
        : Promise.resolve(null);

      const closedPromise = (role === USER_ROLES.REVIEWER || role === USER_ROLES.ADMIN)
        ? apiFetch('/changes?status=CLOSED&limit=1')
        : Promise.resolve(null);

      const criticalPromise = role === USER_ROLES.ADMIN
        ? apiFetch('/changes?riskLevel=CRITICAL&limit=1')
        : Promise.resolve(null);

      const [
        recentRes,
        draftRes,
        underReviewRes,
        approvedRes,
        rejectedRes,
        closedRes,
        criticalRes
      ] = await Promise.all([
        recentPromise,
        draftPromise,
        underReviewPromise,
        approvedPromise,
        rejectedPromise,
        closedPromise,
        criticalPromise
      ]);

      setRecentChanges(recentRes?.data || []);

      setMetrics({
        total: recentRes?.pagination?.total ?? 0,
        draft: draftRes?.pagination?.total ?? 0,
        underReview: underReviewRes?.pagination?.total ?? 0,
        approved: approvedRes?.pagination?.total ?? 0,
        rejected: rejectedRes?.pagination?.total ?? 0,
        closed: closedRes?.pagination?.total ?? 0,
        critical: criticalRes?.pagination?.total ?? 0
      });
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Failed to load dashboard metrics';
      setError(msg);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [role]);

  useEffect(() => {
    fetchDashboardData();
  }, [fetchDashboardData]);

  // Role metadata and descriptions
  const roleDescriptions = {
    [USER_ROLES.REQUESTER]:
      'Change Requester Workspace — Author, manage, and submit evidence-backed change requests for your service components.',
    [USER_ROLES.REVIEWER]:
      'Change Governance & Review Workspace — Evaluate risk profiles, review submitted verification artifacts, and render approval decisions.',
    [USER_ROLES.ADMIN]:
      'Enterprise Governance Administration — Comprehensive oversight of cross-organizational changes, audit logs, and lifecycle compliance.'
  };

  const isRequester = role === USER_ROLES.REQUESTER;
  const isReviewer = role === USER_ROLES.REVIEWER;
  const isAdmin = role === USER_ROLES.ADMIN;

  return (
    <div className={styles.container}>
      {/* Dashboard Top Header */}
      <header className={styles.header}>
        <div className={styles.headerContent}>
          <div className={styles.greetingRow}>
            <h1 className={styles.greeting}>Welcome back, {user?.name || 'Change Officer'}</h1>
            <Badge role={role} pill />
          </div>
          <p className={styles.headerDescription}>
            {roleDescriptions[role] || roleDescriptions[USER_ROLES.REQUESTER]}
          </p>
        </div>

        <div className={styles.headerActions}>
          <button
            type="button"
            className={styles.refreshButton}
            onClick={() => fetchDashboardData(true)}
            disabled={loading || refreshing}
            title="Refresh dashboard metrics"
            aria-label="Refresh dashboard data"
          >
            <span className={cn(styles.refreshIcon, refreshing && styles.refreshing)} aria-hidden="true">
              ↻
            </span>
            <span>{refreshing ? 'Refreshing…' : 'Refresh'}</span>
          </button>

          {(isRequester || isAdmin) && (
            <Link
              href="/changes/new"
              className={cn(btnStyles.button, btnStyles.primary, btnStyles.md)}
            >
              + New Change Request
            </Link>
          )}

          {(isReviewer || isAdmin) && (
            <Link
              href="/review-queue"
              className={cn(btnStyles.button, btnStyles.secondary, btnStyles.md)}
            >
              Review Queue →
            </Link>
          )}
        </div>
      </header>

      {/* Role Context Guidance Banner */}
      <div className={styles.contextBanner} role="region" aria-label="Role guidance">
        <span className={styles.bannerIcon} aria-hidden="true">
          {isRequester ? '🛡️' : isReviewer ? '⚖️' : '⚙️'}
        </span>
        <div className={styles.bannerBody}>
          <span className={styles.bannerTitle}>
            {isRequester
              ? 'Authoring & Verification Guidelines'
              : isReviewer
              ? 'Reviewer Decision Principles'
              : 'Governance Administrator Oversight'}
          </span>
          <span className={styles.bannerText}>
            {isRequester
              ? 'Change requests remain in DRAFT until all description and verification details are attached. Only submitted requests enter the UNDER_REVIEW queue.'
              : isReviewer
              ? 'Verify that test reports, rollback procedures, and AI risk evaluations have been reviewed before approving requests into APPROVED state.'
              : 'Enterprise changes require compliance verification. As an administrator, you have visibility across all lifecycle state machines and audit trails.'}
          </span>
        </div>
      </div>

      {/* Error State Banner if API request fails */}
      {error && (
        <Alert type="error" title="Dashboard Error">
          <div className={styles.errorState}>
            <span>{error}</span>
            <div>
              <Button variant="danger" size="sm" onClick={() => fetchDashboardData()}>
                Try Again
              </Button>
            </div>
          </div>
        </Alert>
      )}

      {/* Role-Aware Metric Cards Grid */}
      <section className={styles.metricsGrid} aria-label="Key Performance Indicators">
        {isRequester && (
          <>
            <MetricCard
              title="My Change Requests"
              value={metrics.total}
              loading={loading}
              icon="📁"
              subtitle="All requests in workspace"
            />
            <MetricCard
              title="In Draft"
              value={metrics.draft}
              loading={loading}
              icon="✏️"
              subtitle="Work in progress"
            />
            <MetricCard
              title="Awaiting Review"
              value={metrics.underReview}
              loading={loading}
              icon="⏳"
              variant="highlight"
              subtitle="Pending reviewer decision"
            />
            <MetricCard
              title="Approved"
              value={metrics.approved}
              loading={loading}
              icon="✅"
              variant="success"
              subtitle="Ready for implementation"
            />
            <MetricCard
              title="Rejected"
              value={metrics.rejected}
              loading={loading}
              icon="❌"
              variant={metrics.rejected > 0 ? 'danger' : 'default'}
              subtitle="Requires revision"
            />
          </>
        )}

        {isReviewer && (
          <>
            <MetricCard
              title="Total System Changes"
              value={metrics.total}
              loading={loading}
              icon="🌐"
              subtitle="Across all departments"
            />
            <MetricCard
              title="Pending Review"
              value={metrics.underReview}
              loading={loading}
              icon="⚠️"
              variant="warning"
              subtitle="Requires your review action"
            />
            <MetricCard
              title="Approved Changes"
              value={metrics.approved}
              loading={loading}
              icon="✅"
              variant="success"
              subtitle="Accepted for rollout"
            />
            <MetricCard
              title="Closed Changes"
              value={metrics.closed}
              loading={loading}
              icon="🔒"
              subtitle="Terminal lifecycle state"
            />
          </>
        )}

        {isAdmin && (
          <>
            <MetricCard
              title="Total Changes"
              value={metrics.total}
              loading={loading}
              icon="🌐"
              subtitle="Global enterprise scope"
            />
            <MetricCard
              title="Under Review"
              value={metrics.underReview}
              loading={loading}
              icon="⏳"
              variant="highlight"
              subtitle="Pending reviewer sign-off"
            />
            <MetricCard
              title="Critical Risk Tier"
              value={metrics.critical}
              loading={loading}
              icon="🚨"
              variant={metrics.critical > 0 ? 'danger' : 'default'}
              subtitle="Highest blast radius changes"
            />
            <MetricCard
              title="Approved Changes"
              value={metrics.approved}
              loading={loading}
              icon="✅"
              variant="success"
              subtitle="Ready for deployment"
            />
            <MetricCard
              title="Closed Changes"
              value={metrics.closed}
              loading={loading}
              icon="🔒"
              subtitle="Archived change records"
            />
          </>
        )}
      </section>

      {/* Recent Changes Table */}
      <section aria-label="Recent Change Requests Section">
        <RecentChangesTable
          changes={recentChanges}
          loading={loading}
          totalCount={metrics.total}
          userRole={role}
        />
      </section>
    </div>
  );
}
