import { CATHI_V4_BASE } from '@/theme/cathiV4';

interface CathiIconProps {
  name: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  label?: string;
  className?: string;
}

/** Lucide 图标精灵（Cat Island UI v4 · ISC）：只允许通过 #name 引用 */
export function CathiIcon({ name, size = 'sm', label, className = '' }: CathiIconProps) {
  const classes = `cathi-icon cathi-icon--${size} ${className}`.trim();
  if (label) {
    return (
      <svg className={classes} role="img" aria-label={label}>
        <use href={`${CATHI_V4_BASE}/cathi-icons.svg#${name}`} />
      </svg>
    );
  }
  return (
    <svg className={classes} aria-hidden="true">
      <use href={`${CATHI_V4_BASE}/cathi-icons.svg#${name}`} />
    </svg>
  );
}