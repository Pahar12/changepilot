'use client';

import React from 'react';
import styles from './MetricCard.module.css';
import { cn } from '@/lib/utils';

export default function MetricCard({
  title,
  value,
  loading = false,
  icon,
  subtitle,
  variant = 'default',
  onClick,
  className = ''
}) {
  return (
    <div
      className={cn(
        styles.card,
        styles[variant],
        onClick && styles.clickable,
        className
      )}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onClick();
              }
            }
          : undefined
      }
    >
      <div className={styles.topRow}>
        <span className={styles.title}>{title}</span>
        {icon && <div className={styles.iconWrapper} aria-hidden="true">{icon}</div>}
      </div>

      <div className={styles.bottomRow}>
        {loading ? (
          <div className={styles.skeletonValue} aria-label="Loading metric value" />
        ) : (
          <div className={styles.value}>{value ?? '—'}</div>
        )}
        {subtitle && <span className={styles.subtitle}>{subtitle}</span>}
      </div>
    </div>
  );
}
