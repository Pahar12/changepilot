'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/hooks/useAuth';
import Card from '@/components/common/Card/Card';
import Button from '@/components/common/Button/Button';
import Alert from '@/components/common/Alert/Alert';
import Spinner from '@/components/common/Spinner/Spinner';
import styles from './register.module.css';

export default function RegisterPage() {
  const router = useRouter();
  const { user, loading: authLoading, register } = useAuth();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [formError, setFormError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [retryCountdown, setRetryCountdown] = useState(null);

  // If already authenticated, redirect to home
  useEffect(() => {
    if (!authLoading && user) {
      router.push('/');
    }
  }, [authLoading, user, router]);

  // Handle rate limit countdown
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

    if (!name.trim()) {
      setFormError('Please enter your full name.');
      return;
    }

    if (!email.trim()) {
      setFormError('Please enter your email address.');
      return;
    }

    if (!password) {
      setFormError('Please enter a password.');
      return;
    }

    if (password.length < 8) {
      setFormError('Password must be at least 8 characters long.');
      return;
    }

    if (password !== confirmPassword) {
      setFormError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    const result = await register({
      name: name.trim(),
      email: email.trim(),
      password
    });
    setSubmitting(false);

    if (result.success) {
      router.push('/');
    } else {
      if (result.status === 409) {
        setFormError('This email address is already registered. Please sign in instead.');
      } else if (result.status === 429) {
        const retry = result.retryAfter || 900;
        setRetryCountdown(retry);
        setFormError('Too many registration attempts. Your IP has been temporarily rate-limited.');
      } else {
        setFormError(result.error || 'Registration failed. Please check your inputs.');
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
              <path strokeLinecap="round" strokeLinejoin="round" d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z" />
            </svg>
          </div>
          <h1 className={styles.appName}>Create an Account</h1>
          <p className={styles.appSubtitle}>Join ChangePilot for evidence-backed change management</p>
        </div>

        <Card>
          <div style={{ marginBottom: '1.25rem' }}>
            <Alert type="info">
              New accounts are created with <strong>REQUESTER</strong> role permissions by default.
            </Alert>
          </div>

          <form onSubmit={handleSubmit} className={styles.form} noValidate>
            {formError && (
              <Alert type="error" title="Registration Error">
                {formError}
                {retryCountdown !== null && (
                  <div style={{ marginTop: '0.25rem', fontWeight: 600 }}>
                    Retry available in: {retryCountdown}s
                  </div>
                )}
              </Alert>
            )}

            <div className={styles.fieldGroup}>
              <label htmlFor="name" className={styles.label}>
                Full Name
              </label>
              <input
                id="name"
                type="text"
                autoComplete="name"
                required
                disabled={submitting || retryCountdown > 0}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Jane Doe"
                className={styles.input}
              />
            </div>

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
                autoComplete="new-password"
                required
                disabled={submitting || retryCountdown > 0}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 8 characters"
                className={styles.input}
              />
              <span className={styles.fieldHint}>Must be at least 8 characters</span>
            </div>

            <div className={styles.fieldGroup}>
              <label htmlFor="confirmPassword" className={styles.label}>
                Confirm Password
              </label>
              <input
                id="confirmPassword"
                type="password"
                autoComplete="new-password"
                required
                disabled={submitting || retryCountdown > 0}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter your password"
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
              Create Account
            </Button>
          </form>

          <div className={styles.footerText}>
            Already have an account?{' '}
            <Link href="/login" className={styles.footerLink}>
              Sign in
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
