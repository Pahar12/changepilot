'use strict';

export const USER_ROLES = {
  REQUESTER: 'REQUESTER',
  REVIEWER: 'REVIEWER',
  ADMIN: 'ADMIN'
};

export const CHANGE_STATUSES = {
  DRAFT: 'DRAFT',
  UNDER_REVIEW: 'UNDER_REVIEW',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  CLOSED: 'CLOSED'
};

export const RISK_LEVELS = {
  LOW: 'LOW',
  MEDIUM: 'MEDIUM',
  HIGH: 'HIGH',
  CRITICAL: 'CRITICAL'
};

export const AI_RECOMMENDATIONS = {
  APPROVE: 'APPROVE',
  CONDITIONAL_APPROVAL: 'CONDITIONAL_APPROVAL',
  REQUEST_MORE_EVIDENCE: 'REQUEST_MORE_EVIDENCE',
  REJECT: 'REJECT'
};

export const STATUS_META = {
  DRAFT: {
    label: 'Draft',
    variant: 'draft',
    description: 'Work in progress; not yet submitted for review.'
  },
  UNDER_REVIEW: {
    label: 'Under Review',
    variant: 'review',
    description: 'Submitted and awaiting formal review and decision.'
  },
  APPROVED: {
    label: 'Approved',
    variant: 'approved',
    description: 'Accepted by reviewers; implementation may proceed.'
  },
  REJECTED: {
    label: 'Rejected',
    variant: 'rejected',
    description: 'Declined by reviewers; requires revision or closure.'
  },
  CLOSED: {
    label: 'Closed',
    variant: 'closed',
    description: 'Terminal lifecycle state. No further actions permitted.'
  }
};

export const RISK_META = {
  LOW: {
    label: 'Low Risk',
    variant: 'low',
    badgeText: 'LOW'
  },
  MEDIUM: {
    label: 'Medium Risk',
    variant: 'medium',
    badgeText: 'MED'
  },
  HIGH: {
    label: 'High Risk',
    variant: 'high',
    badgeText: 'HIGH'
  },
  CRITICAL: {
    label: 'Critical Risk',
    variant: 'critical',
    badgeText: 'CRIT'
  }
};

export const AI_RECOMMENDATION_META = {
  APPROVE: {
    label: 'Approve',
    variant: 'approved',
    description: 'Evidence strongly supports safe execution.'
  },
  CONDITIONAL_APPROVAL: {
    label: 'Conditional Approval',
    variant: 'review',
    description: 'Acceptable with specific operational safeguards.'
  },
  REQUEST_MORE_EVIDENCE: {
    label: 'Request More Evidence',
    variant: 'medium',
    description: 'Critical verification or rollback artifacts missing.'
  },
  REJECT: {
    label: 'Reject',
    variant: 'rejected',
    description: 'Unacceptable risk profile or hazardous blast radius.'
  }
};
