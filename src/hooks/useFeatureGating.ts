'use client';

import { useAuthStore, UserRole } from '@/store/useAuthStore';

export interface FeatureGatingRules {
  role: UserRole;
  isAuthenticated: boolean;

  // Permissions by Role
  canEdit: boolean;
  canManageTeam: boolean;

  // All features unlocked
  maxCloudDiagrams: number;
  canExportJSON: boolean;
  canExportGLTF: boolean;
  canExportDrawio: boolean;
  canExportPDF: boolean;
  canUseMultiplayer: boolean;
  canUseVersionsDiff: boolean;
  canUseCopilot: boolean;
  canUseCopilotMutations: boolean;
  canUseTelemetry: boolean;
  canUsePresenterMode: boolean;
  canUseSSO: boolean;
  canUseWhiteLabel: boolean;
}

export function useFeatureGating(): FeatureGatingRules {
  const user = useAuthStore((s) => s.user);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);

  const role: UserRole = user?.role || 'viewer';

  return {
    role,
    isAuthenticated,

    // Role-based permissions (only authenticated editors/admins can edit)
    canEdit: isAuthenticated && (role === 'admin' || role === 'editor'),
    canManageTeam: isAuthenticated && role === 'admin',

    // All features unlocked (no subscription/payment barriers)
    maxCloudDiagrams: Infinity,
    canExportJSON: true,
    canExportGLTF: true,
    canExportDrawio: true,
    canExportPDF: true,
    canUseMultiplayer: true,
    canUseVersionsDiff: true,
    canUseCopilot: true,
    canUseCopilotMutations: true,
    canUseTelemetry: true,
    canUsePresenterMode: true,
    canUseSSO: true,
    canUseWhiteLabel: true,
  };
}
