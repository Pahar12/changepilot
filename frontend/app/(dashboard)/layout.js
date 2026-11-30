'use client';

import React, { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/hooks/useAuth';
import AppShell from '@/components/layout/AppShell';
import Spinner from '@/components/common/Spinner/Spinner';
import Button from '@/components/common/Button/Button';
import styles from './layout.module.css';

export default function DashboardLayout({ children }) {
  const router = useRouter();
  const { user, loading, logout } = useAuth();

  useEffect(() => {
    if (!loading && !user) {
      router.push('/login');
    }
  }, [loading, user, router]);

  // Loading session verification state
  if (loading) {
    return (
      <div className={styles.loadingContainer} role="status" aria-live="polite">
        <Spinner size="lg" />
        <span className={styles.loadingText}>Verifying ChangePilot session…</span>
      </div>
    );
  }

  // Unauthenticated fallback state while redirecting
  if (!user) {
    return (
      <div className={styles.redirectNotice}>
        <div className={styles.redirectCard}>
          <h2 className={styles.redirectTitle}>Authentication Required</h2>
          <p className={styles.redirectDescription}>
            Your session is unauthenticated or has expired. Redirecting you to the sign-in portal…
          </p>
          <Button variant="primary" onClick={() => router.push('/login')}>
            Go to Sign In
          </Button>
        </div>
      </div>
    );
  }

  return (
    <AppShell user={user} onLogout={logout}>
      {children}
    </AppShell>
  );
}
