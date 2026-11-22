'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import styles from './Sidebar.module.css';
import { cn } from '@/lib/utils';
import { USER_ROLES } from '@/lib/constants';

export default function Sidebar({ user, isOpen, onClose }) {
  const pathname = usePathname();
  const role = user?.role || USER_ROLES.REQUESTER;

  const isRequester = role === USER_ROLES.REQUESTER;
  const isReviewer = role === USER_ROLES.REVIEWER;
  const isAdmin = role === USER_ROLES.ADMIN;

  const navItems = [
    {
      label: 'Dashboard',
      href: '/dashboard',
      icon: '📊',
      visible: true
    },
    {
      label: 'All Changes',
      href: '/changes',
      icon: '📋',
      visible: true
    },
    {
      label: 'New Request',
      href: '/changes/new',
      icon: '➕',
      visible: isRequester || isAdmin
    },
    {
      label: 'Review Queue',
      href: '/review-queue',
      icon: '⚖️',
      visible: isReviewer || isAdmin
    }
  ];

  return (
    <aside className={cn(styles.sidebar, isOpen && styles.sidebarOpen)}>
      <div className={styles.brand}>
        <div className={styles.logoRow}>
          <div className={styles.logoIcon}>CP</div>
          <div className={styles.brandText}>
            <span className={styles.brandName}>ChangePilot</span>
            <span className={styles.brandTag}>Enterprise Change</span>
          </div>
        </div>
      </div>

      <nav className={styles.nav}>
        <div className={styles.sectionHeader}>Navigation</div>
        {navItems
          .filter((item) => item.visible)
          .map((item) => {
            const isActive = pathname === item.href || (item.href !== '/dashboard' && pathname?.startsWith(item.href));
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onClose}
                aria-current={isActive ? 'page' : undefined}
                className={cn(styles.navItem, isActive && styles.navItemActive)}
              >
                <span className={styles.navIcon} aria-hidden="true">{item.icon}</span>
                <span>{item.label}</span>
              </Link>
            );
          })}
      </nav>

      <div className={styles.footer}>
        <div className={styles.userInfo}>
          <div className={styles.avatar}>
            {(user?.name || user?.email || 'U')[0].toUpperCase()}
          </div>
          <div className={styles.userDetails}>
            <div className={styles.userName}>{user?.name || 'Change User'}</div>
            <span className={styles.userRole}>{role}</span>
          </div>
        </div>
      </div>
    </aside>
  );
}
