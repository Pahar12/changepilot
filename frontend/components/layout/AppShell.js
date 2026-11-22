'use client';

import React, { useState } from 'react';
import styles from './AppShell.module.css';
import Sidebar from './Sidebar';
import Topbar from './Topbar';

export default function AppShell({ children, user, onLogout }) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <div className={styles.wrapper}>
      {mobileMenuOpen && (
        <div
          className={styles.mobileBackdrop}
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}
      <Sidebar
        user={user}
        isOpen={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
      />
      <div className={styles.mainArea}>
        <Topbar
          user={user}
          onMenuClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          onLogout={onLogout}
        />
        <main className={styles.content}>{children}</main>
      </div>
    </div>
  );
}
