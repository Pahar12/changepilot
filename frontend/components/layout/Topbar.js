'use client';

import React from 'react';
import styles from './Topbar.module.css';
import Badge from '@/components/common/Badge/Badge';

export default function Topbar({ user, onMenuClick, onLogout }) {
  return (
    <header className={styles.topbar}>
      <div className={styles.leftSection}>
        <button
          type="button"
          className={styles.menuButton}
          onClick={onMenuClick}
          aria-label="Toggle navigation menu"
        >
          ☰
        </button>
        <div className={styles.healthBadge} title="Backend connection active">
          <span className={styles.healthDot} />
          <span>System Healthy</span>
        </div>
      </div>

      <div className={styles.rightSection}>
        <div className={styles.userSection}>
          <span className={styles.userEmail}>{user?.email || 'authenticated'}</span>
          {user?.role && <Badge role={user.role} pill />}
        </div>
        {onLogout && (
          <button
            type="button"
            className={styles.logoutButton}
            onClick={onLogout}
            title="Log out of session"
          >
            <span>Logout</span>
            <span aria-hidden="true">→</span>
          </button>
        )}
      </div>
    </header>
  );
}
