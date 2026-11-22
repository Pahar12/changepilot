'use strict';

import React from 'react';
import styles from './Spinner.module.css';
import { cn } from '@/lib/utils';

export default function Spinner({ size = 'md', label = 'Loading...', className = '' }) {
  return (
    <div className={cn(styles.container, className)} role="status">
      <div className={cn(styles.spinner, styles[size])} aria-hidden="true" />
      {label && <span className={styles.label}>{label}</span>}
    </div>
  );
}
