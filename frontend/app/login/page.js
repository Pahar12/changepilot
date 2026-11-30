'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/hooks/useAuth';
import Card from '@/components/common/Card/Card';
import Button from '@/components/common/Button/Button';
import Alert from '@/components/common/Alert/Alert';
import Spinner from '@/components/common/Spinner/Spinner';
import styles from './login.module.css';

export default function LoginPage() {
  const router = useRouter();
  const { user, loading: authLoading, login } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [formError, setFormError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [retryCountdown, setRetryCountdown] = useState(null);

  // If already authenticated, redirect to home
  useEffect(() => {
    if (!authLoading && user) {
      router.push('/');
    }
  }, [authLoading, user, router]);

  // Handle rate limit retry countdown
  useEffect(() => {
    if (retryCountdown === null || retryCountdown <= 0) return;
    const timer = setTimeout(() => {
      setRetryCountdown((prev) => (prev > 1 ? prev - 1 : null));
    }, 1000);
    return () => clearTimeout(timer);
  }, [retryCountdown]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError(null);

    if (!email.trim() || !password) {
      setFormError('Please enter both email and password.');
      return;
    }

    setSubmitting(true);
    const result = await login({ email: email.trim(), password });
    setSubmitting(false);

    if (result.success) {
      router.push('/');
    } else {
      if (result.status === 429) {
        const retry = result.retryAfter || 900;
        setRetryCountdown(retry);
        setFormError('Too many login attempts. Your IP has been temporarily rate-limited.');
      } else if (result.status === 401) {
        setFormError('Invalid email or password.');
      } else {
        setFormError(result.error || 'Failed to sign in. Please try again.');
      }
    }
  };

  if (authLoading) {
    return (
      <div className={styles.container}>
        <Spinner size="lg" />
      </div>
    );
  }

  return (
    <main className={styles.container}>
      <div className={styles.authCard}>
        <div className={styles.brandHeader}>
          <div className={styles.logoBadge}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
            </svg>
          </div>
          <h1 className={styles.appName}>ChangePilot</h1>
          <p className={styles.appSubtitle}>Sign in to your enterprise change management account</p>
        </div>

        <Card>
          <form onSubmit={handleSubmit} className={styles.form} noValidate>
            {formError && (
              <Alert type="error" title="Authentication Error">
                {formError}
                {retryCountdown !== null && (
                  <div style={{ marginTop: '0.25rem', fontWeight: 600 }}>
                    Retry available in: {retryCountdown}s
                  </div>
                )}
              </Alert>
            )}

            <div className={styles.fieldGroup}>
              <label htmlFor="email" className={styles.label}>
                Email Address
              </label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                required
                disabled={submitting || retryCountdown > 0}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="requester@company.com"
                className={styles.input}
              />
            </div>

            <div className={styles.fieldGroup}>
              <label htmlFor="password" className={styles.label}>
                Password
              </label>
              <input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                disabled={submitting || retryCountdown > 0}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className={styles.input}
              />
            </div>

            <Button
              type="submit"
              variant="primary"
              size="lg"
              loading={submitting}
              disabled={retryCountdown > 0}
              style={{ width: '100%', marginTop: '0.5rem' }}
            >
              Sign In
            </Button>
          </form>

          <div className={styles.footerText}>
            Don&apos;t have an account?{' '}
            <Link href="/register" className={styles.footerLink}>
              Create an account
            </Link>
          </div>
        </Card>

        <p className={styles.authInfo}>
          Protected by HttpOnly session tokens &amp; secure backend proxy
        </p>
      </div>
    </main>
  );
}
