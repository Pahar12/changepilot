'use strict';

import React from 'react';
import styles from './Alert.module.css';
import { cn } from '@/lib/utils';

export default function Alert({
  children,
  type = 'info',
  title,
  icon,
  className = '',
  ...props
}) {
  return (
    <div className={cn(styles.alert, styles[type], className)} role="alert" {...props}>
      {icon && <span className={styles.icon}>{icon}</span>}
      <div className={styles.content}>
        {title && <div className={styles.title}>{title}</div>}
        <div>{children}</div>
      </div>
    </div>
  );
}
