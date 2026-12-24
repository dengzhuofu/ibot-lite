import React from 'react';

export interface SidebarIconProps extends React.SVGProps<SVGSVGElement> {
  className?: string;
  strokeWidth?: number | string;
}

/** Compact tilted pencil (iBot style) for New Chat */
export function NewChatIcon({ className = 'size-[18px]', strokeWidth = 1.5, ...props }: SidebarIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      {...props}
    >
      <path d="M15.85 5.65a1.77 1.77 0 0 1 2.5 2.5L8.85 17.65 5.1 18.9l1.25-3.75 9.5-9.5Z" />
      <path d="M14.35 7.15 16.85 9.65" />
    </svg>
  );
}

/** Crisp thin magnifying glass (iBot / Heroicons style) for Search */
export function SearchIcon({ className = 'size-[17px]', strokeWidth = 1.5, ...props }: SidebarIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      {...props}
    >
      <path d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />
    </svg>
  );
}

/** Clean bound notebook (iBot style) for Notes */
export function NotesIcon({ className = 'size-[18px]', strokeWidth = 1.5, ...props }: SidebarIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      {...props}
    >
      <path d="M5 18.25V5.75A1.75 1.75 0 0 1 6.75 4h10.5A1.75 1.75 0 0 1 19 5.75V15a1.5 1.5 0 0 1-1.5 1.5H6.75A1.75 1.75 0 0 0 5 18.25Zm0 0A1.75 1.75 0 0 0 6.75 20H18.5" />
      <path d="M9.5 8.5h5" />
    </svg>
  );
}

/** 2x2 squares with bottom-right plus (iBot / Heroicons squares-plus) for Workspace */
export function WorkspaceIcon({ className = 'size-[18px]', strokeWidth = 1.5, ...props }: SidebarIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      {...props}
    >
      <path d="M13.5 16.875h3.375m0 0h3.375m-3.375 0V13.5m0 3.375v3.375M6 10.5h2.25a2.25 2.25 0 0 0 2.25-2.25V6a2.25 2.25 0 0 0-2.25-2.25H6A2.25 2.25 0 0 0 3.75 6v2.25A2.25 2.25 0 0 0 6 10.5Zm0 9.75h2.25A2.25 2.25 0 0 0 10.5 18v-2.25a2.25 2.25 0 0 0-2.25-2.25H6a2.25 2.25 0 0 0-2.25 2.25V18A2.25 2.25 0 0 0 6 20.25Zm9.75-9.75H18a2.25 2.25 0 0 0 2.25-2.25V6A2.25 2.25 0 0 0 18 3.75h-2.25A2.25 2.25 0 0 0 13.5 6v2.25a2.25 2.25 0 0 0 2.25 2.25Z" />
    </svg>
  );
}

/** Crisp thin clock (iBot / Heroicons style) for Automations */
export function AutomationsIcon({ className = 'size-[18px]', strokeWidth = 1.5, ...props }: SidebarIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      {...props}
    >
      <circle cx="12" cy="12" r="8.25" />
      <path d="M12 7.25V12h3.75" />
    </svg>
  );
}

/** Crisp calendar (Heroicons style) for Calendar */
export function CalendarIcon({ className = 'size-[18px]', strokeWidth = 1.5, ...props }: SidebarIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      {...props}
    >
      <path d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 0 1 2.25-2.25h13.5A2.25 2.25 0 0 1 21 7.5v11.25m-18 0A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75m-18 0v-7.5A2.25 2.25 0 0 1 5.25 9h13.5A2.25 2.25 0 0 1 21 11.25v7.5" />
    </svg>
  );
}

/** Crisp notification bell (iBot / Heroicons style) */
export function BellIcon({ className = 'size-[17px]', strokeWidth = 1.5, ...props }: SidebarIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      {...props}
    >
      <path d="M14.857 17.082a23.848 23.848 0 0 0 5.454-1.31A8.967 8.967 0 0 1 18 9.75V9A6 6 0 0 0 6 9v.75a8.967 8.967 0 0 1-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 0 1-5.714 0m5.714 0a3 3 0 1 1-5.714 0" />
    </svg>
  );
}

/** Crisp sidebar toggle icon (iBot style rounded rect with left pane divider) */
export function SidebarToggleIcon({ className = 'size-[17px]', strokeWidth = 1.5, ...props }: SidebarIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      {...props}
    >
      <rect x="3.25" y="4.25" width="17.5" height="15.5" rx="2.5" />
      <path d="M9.25 4.25v15.5" />
    </svg>
  );
}

/** Delicate two-star four-pointed sparkles (iBot Agent Group style) */
export function AgentGroupSparklesIcon({ className = 'size-4', strokeWidth = 1.5, ...props }: SidebarIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      {...props}
    >
      <path d="M6.75 3.5Q6.75 6.75 10 6.75Q6.75 6.75 6.75 10Q6.75 6.75 3.5 6.75Q6.75 6.75 6.75 3.5Z" />
      <path d="M14.75 8.5Q14.75 14.75 21 14.75Q14.75 14.75 14.75 21Q14.75 14.75 8.5 14.75Q14.75 14.75 14.75 8.5Z" />
    </svg>
  );
}

/** Crisp folder outline (Heroicons style) */
export function FolderOutlineIcon({ className = 'size-3.5', strokeWidth = 1.5, ...props }: SidebarIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      {...props}
    >
      <path d="M2.25 12.75V12A2.25 2.25 0 0 1 4.5 9.75h15A2.25 2.25 0 0 1 21.75 12v.75m-8.69-6.44-2.12-2.12a1.5 1.5 0 0 0-1.061-.44H4.5A2.25 2.25 0 0 0 2.25 6v12a2.25 2.25 0 0 0 2.25 2.25h15A2.25 2.25 0 0 0 21.75 18V9a2.25 2.25 0 0 0-2.25-2.25h-5.379a1.5 1.5 0 0 1-1.06-.44Z" />
    </svg>
  );
}

/** Crisp open folder outline (Heroicons style) */
export function FolderOpenOutlineIcon({ className = 'size-3.5', strokeWidth = 1.5, ...props }: SidebarIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      {...props}
    >
      <path d="M3.75 9.776c.112-.017.227-.026.344-.026h15.812c.117 0 .232.009.344.026m-16.5 0a2.25 2.25 0 0 0-1.883 2.542l.857 6a2.25 2.25 0 0 0 2.227 1.932H19.05a2.25 2.25 0 0 0 2.227-1.932l.857-6a2.25 2.25 0 0 0-1.883-2.542m-16.5 0V6A2.25 2.25 0 0 1 6 3.75h3.879a1.5 1.5 0 0 1 1.06.44l2.122 2.12a1.5 1.5 0 0 0 1.06.44H18A2.25 2.25 0 0 1 20.25 9v.776" />
    </svg>
  );
}

/** Crisp folder with top-right plus outline (for creating a Workspace/Folder) */
export function FolderPlusOutlineIcon({ className = 'size-4', strokeWidth = 1.5, ...props }: SidebarIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      {...props}
    >
      <path d="M12.5 7.25H10.6a1.5 1.5 0 0 1-1.06-.44L8.2 5.47A1.5 1.5 0 0 0 7.14 5H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-3.75" />
      <path d="M17.5 4.25v6.5M14.25 7.5h6.5" />
    </svg>
  );
}
