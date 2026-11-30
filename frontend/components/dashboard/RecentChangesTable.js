'use client';

import React from 'react';
import Link from 'next/link';
import Badge from '@/components/common/Badge/Badge';
import btnStyles from '@/components/common/Button/Button.module.css';
import { formatDate, truncate, cn } from '@/lib/utils';
import styles from './RecentChangesTable.module.css';

export default function RecentChangesTable({
  changes = [],
  loading = false,
  totalCount,
  userRole
}) {
  const isRequesterOrAdmin = userRole === 'REQUESTER' || userRole === 'ADMIN';

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <div className={styles.headerLeft}>
          <h3 className={styles.title}>Recent Change Requests</h3>
          {typeof totalCount === 'number' && (
            <span className={styles.countBadge} title="Total change requests in scope">
              {totalCount} total
            </span>
          )}
        </div>
        <div className={styles.headerActions}>
          <Link href="/changes" className={styles.viewAllLink}>
            View All Changes <span aria-hidden="true">→</span>
          </Link>
        </div>
      </div>

      <div className={styles.tableWrapper}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col" className={styles.th}>Title &amp; Overview</th>
              <th scope="col" className={styles.th}>Status</th>
              <th scope="col" className={styles.th}>Risk Level</th>
              <th scope="col" className={styles.th}>Last Updated</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              // Loading Skeleton Rows
              Array.from({ length: 4 }).map((_, idx) => (
                <tr key={`skeleton-${idx}`} className={styles.tr}>
                  <td className={styles.td}>
                    <div style={{ width: '70%', marginBottom: 6 }} className={styles.skeletonBar} />
                    <div style={{ width: '45%' }} className={styles.skeletonBar} />
                  </td>
                  <td className={styles.td}>
                    <div style={{ width: 80 }} className={styles.skeletonBar} />
                  </td>
                  <td className={styles.td}>
                    <div style={{ width: 60 }} className={styles.skeletonBar} />
                  </td>
                  <td className={styles.td}>
                    <div style={{ width: 110 }} className={styles.skeletonBar} />
                  </td>
                </tr>
              ))
            ) : changes.length === 0 ? (
              // Empty State
              <tr>
                <td colSpan={4} className={styles.td}>
                  <div className={styles.emptyState}>
                    <span className={styles.emptyIcon} aria-hidden="true">📋</span>
                    <h4 className={styles.emptyTitle}>No Change Requests Found</h4>
                    <p className={styles.emptyText}>
                      {userRole === 'REQUESTER'
                        ? "You haven't authored any change requests yet. Start by creating a request in draft."
                        : 'There are currently no change requests registered in the governance system.'}
                    </p>
                    {isRequesterOrAdmin && (
                      <Link
                        href="/changes/new"
                        className={cn(btnStyles.button, btnStyles.primary, btnStyles.sm)}
                      >
                        + Create Change Request
                      </Link>
                    )}
                  </div>
                </td>
              </tr>
            ) : (
              // Real Data Rows
              changes.map((change) => (
                <tr key={change.id} className={styles.tr}>
                  <td className={styles.td}>
                    <div className={styles.titleCell}>
                      <span className={styles.changeTitle}>{change.title}</span>
                      {change.description && (
                        <span className={styles.changeDesc} title={change.description}>
                          {truncate(change.description, 90)}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className={styles.td}>
                    <Badge status={change.status} pill />
                  </td>
                  <td className={styles.td}>
                    <Badge risk={change.riskLevel} />
                  </td>
                  <td className={cn(styles.td, styles.dateCell)}>
                    <time dateTime={change.updatedAt}>{formatDate(change.updatedAt)}</time>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
