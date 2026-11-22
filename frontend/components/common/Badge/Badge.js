'use strict';

import React from 'react';
import styles from './Badge.module.css';
import { cn } from '@/lib/utils';
import { STATUS_META, RISK_META } from '@/lib/constants';

export default function Badge({
  children,
  variant,
  status,
  risk,
  role,
  pill = false,
  dot = false,
  className = ''
}) {
  let appliedVariant = variant;
  let label = children;

  if (status && STATUS_META[status]) {
    appliedVariant = STATUS_META[status].variant;
    label = children || STATUS_META[status].label;
  } else if (risk && RISK_META[risk]) {
    appliedVariant = RISK_META[risk].variant;
    label = children || RISK_META[risk].label;
  } else if (role) {
    if (role === 'ADMIN') appliedVariant = 'roleAdmin';
    else if (role === 'REVIEWER') appliedVariant = 'roleReviewer';
    else appliedVariant = 'roleRequester';
    label = children || role;
  }

  return (
    <span
      className={cn(
        styles.badge,
        appliedVariant ? styles[appliedVariant] : '',
        pill && styles.pill,
        className
      )}
    >
      {dot && <span className={styles.dot} aria-hidden="true" />}
      {label}
    </span>
  );
}
