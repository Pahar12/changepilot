'use strict';

import React from 'react';
import styles from './Card.module.css';
import { cn } from '@/lib/utils';

export default function Card({
  children,
  title,
  subtitle,
  action,
  footer,
  className = '',
  bodyClassName = '',
  ...props
}) {
  return (
    <div className={cn(styles.card, className)} {...props}>
      {(title || subtitle || action) && (
        <div className={styles.header}>
          <div>
            {title && <h3 className={styles.title}>{title}</h3>}
            {subtitle && <p className={styles.subtitle}>{subtitle}</p>}
          </div>
          {action && <div className={styles.action}>{action}</div>}
        </div>
      )}
      <div className={cn(styles.body, bodyClassName)}>{children}</div>
      {footer && <div className={styles.footer}>{footer}</div>}
    </div>
  );
}
