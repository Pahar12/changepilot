'use client';

import React from 'react';
import Link from 'next/link';
import styles from './page.module.css';
import Button from '@/components/common/Button/Button';
import Badge from '@/components/common/Badge/Badge';
import AppShell from '@/components/layout/AppShell';
import { useAuth } from '@/hooks/useAuth';

export default function HomePage() {
  const { user, logout } = useAuth();

  return (
    <AppShell user={user} onLogout={user ? logout : undefined}>
      <div className={styles.hero}>
        <div className={styles.badgeRow}>
          <Badge status="APPROVED" pill>Change Governance Platform</Badge>
          <Badge role={user?.role || 'REQUESTER'} pill>
            {user ? `Role: ${user.role}` : 'Enterprise Grade'}
          </Badge>
          <Badge risk="LOW" pill>Security-Focused Design</Badge>
        </div>

        <h1 className={styles.title}>
          Evidence-Driven Software Change &amp; <span className={styles.highlight}>Risk Governance</span>
        </h1>

        <p className={styles.description}>
          ChangePilot accelerates enterprise software deployment through automated risk assessment,
          auditable change records, structured evidence validation, and peer reviewer approval workflows.
        </p>

        <div className={styles.actions}>
          {user ? (
            <>
              <Link href="/dashboard">
                <Button size="lg" variant="primary">Access Dashboard →</Button>
              </Link>
              <Button size="lg" variant="secondary" onClick={logout}>
                Sign Out ({user.name})
              </Button>
            </>
          ) : (
            <>
              <Link href="/login">
                <Button size="lg" variant="primary">Sign In →</Button>
              </Link>
              <Link href="/register">
                <Button size="lg" variant="secondary">Create Account</Button>
              </Link>
            </>
          )}
        </div>

        <div className={styles.previewGrid}>
          <div className={styles.featureCard}>
            <span className={styles.featureIcon}>🛡️</span>
            <h4 className={styles.featureTitle}>Strict Lifecycle Enforcement</h4>
            <p className={styles.featureText}>
              Formal state machines guarantee that changes cannot bypass review stages: DRAFT → UNDER_REVIEW → APPROVED/REJECTED → CLOSED.
            </p>
          </div>

          <div className={styles.featureCard}>
            <span className={styles.featureIcon}>🤖</span>
            <h4 className={styles.featureTitle}>AI-Assisted Risk Analysis</h4>
            <p className={styles.featureText}>
              Automated structured risk scoring evaluating blast radius, affected areas, missing evidence, and advisory recommendations.
            </p>
          </div>

          <div className={styles.featureCard}>
            <span className={styles.featureIcon}>📜</span>
            <h4 className={styles.featureTitle}>Evidence-Based Decisioning</h4>
            <p className={styles.featureText}>
              Link test reports, static analysis artifacts, rollback procedures, and peer reviews directly to change requests before approval.
            </p>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
