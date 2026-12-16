import { Globe, Lock, Users } from 'lucide-react';
import type { AccessGrant } from '@/api/client';

export function getAccessSummary(grants: AccessGrant[] | undefined, isZh: boolean) {
  const list = Array.isArray(grants) ? grants.filter(Boolean) : [];
  const isPublic = list.some(
    (g) =>
      (g.principal_type === 'user' || g.principal_type === 'anyone') &&
      g.principal_id === '*' &&
      (g.permission === 'read' || g.permission === 'write')
  );
  const groupCount = new Set(
    list.filter((g) => g.principal_type === 'group' && g.principal_id).map((g) => g.principal_id)
  ).size;
  const userCount = new Set(
    list
      .filter((g) => g.principal_type === 'user' && g.principal_id && g.principal_id !== '*')
      .map((g) => g.principal_id)
  ).size;

  const visibility: 'public' | 'shared' | 'private' = isPublic
    ? 'public'
    : groupCount > 0 || userCount > 0
      ? 'shared'
      : 'private';

  let label = isZh ? '仅自己可见' : 'Only you';
  if (visibility === 'public') {
    label = isZh ? '所有用户' : 'Everyone';
  } else if (visibility === 'shared') {
    const parts: string[] = [];
    if (groupCount > 0) {
      parts.push(isZh ? `${groupCount} 个用户组` : `${groupCount} group${groupCount > 1 ? 's' : ''}`);
    }
    if (userCount > 0) {
      parts.push(isZh ? `${userCount} 位用户` : `${userCount} user${userCount > 1 ? 's' : ''}`);
    }
    label = isZh ? `已共享给 ${parts.join('、')}` : `Shared with ${parts.join(', ')}`;
  }

  return { visibility, label, groupCount, userCount, isPublic };
}

interface VisibilityBadgeProps {
  accessGrants?: AccessGrant[];
  isZh: boolean;
  className?: string;
}

export function VisibilityBadge({
  accessGrants,
  isZh,
  className = 'size-3.5',
}: VisibilityBadgeProps) {
  const { visibility, label } = getAccessSummary(accessGrants, isZh);

  return (
    <span
      title={label}
      aria-label={label}
      className={`inline-flex shrink-0 items-center ${
        visibility === 'public'
          ? 'text-emerald-600/85 dark:text-emerald-400/85'
          : visibility === 'shared'
            ? 'text-blue-500/85 dark:text-blue-400/85'
            : 'text-gray-400 dark:text-gray-500'
      }`}
    >
      {visibility === 'public' ? (
        <Globe className={className} />
      ) : visibility === 'shared' ? (
        <Users className={className} />
      ) : (
        <Lock className={className} />
      )}
    </span>
  );
}
