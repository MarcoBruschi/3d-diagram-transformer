import { NextRequest, NextResponse } from 'next/server';
import { getAuthUser, TokenPayload } from './auth';

export type Role = 'admin' | 'editor' | 'viewer';

export const ROLE_HIERARCHY: Record<Role, number> = {
  admin: 3,
  editor: 2,
  viewer: 1,
};

/**
 * Checks if a user's role satisfies the required minimum role.
 * Hierarchy: admin (3) >= editor (2) >= viewer (1)
 */
export function hasRequiredRole(userRole: string, requiredRole: Role): boolean {
  const userLevel = ROLE_HIERARCHY[userRole as Role] ?? 0;
  const requiredLevel = ROLE_HIERARCHY[requiredRole];
  return userLevel >= requiredLevel;
}

export type RbacResult =
  | { authorized: true; user: TokenPayload }
  | { authorized: false; errorResponse: NextResponse };

/**
 * Centralized RBAC enforcement helper.
 * Verifies JWT token and checks if user possesses the required minimum role.
 * 
 * @param req NextRequest
 * @param minimumRole 'admin' | 'editor' | 'viewer'
 * @param targetOrgId Optional organization ID to enforce strict workspace isolation (IDOR defense)
 */
export async function requireRole(
  req: NextRequest,
  minimumRole: Role = 'viewer',
  targetOrgId?: string
): Promise<RbacResult> {
  const user = await getAuthUser(req);

  if (!user) {
    return {
      authorized: false,
      errorResponse: NextResponse.json(
        { error: 'Unauthorized', code: 'UNAUTHORIZED' },
        { status: 401 }
      ),
    };
  }

  // Cross-tenant IDOR defense: if targetOrgId is provided, user must match it
  if (targetOrgId && user.organizationId !== targetOrgId) {
    // Return 404 to avoid leaking resource existence across tenants
    return {
      authorized: false,
      errorResponse: NextResponse.json(
        { error: 'Resource not found', code: 'NOT_FOUND' },
        { status: 404 }
      ),
    };
  }

  if (!hasRequiredRole(user.role, minimumRole)) {
    return {
      authorized: false,
      errorResponse: NextResponse.json(
        {
          error: `Permission denied: role '${user.role}' lacks '${minimumRole}' privileges`,
          code: 'FORBIDDEN',
        },
        { status: 403 }
      ),
    };
  }

  return { authorized: true, user };
}

/**
 * Helper to ensure a resource belongs to the user's workspace.
 * Returns 404 on mismatch to eliminate IDOR enumeration.
 */
export function assertWorkspaceAccess(
  userOrgId: string,
  resourceOrgId: string,
  isPublic: boolean = false
): { allowed: boolean; errorResponse?: NextResponse } {
  if (userOrgId === resourceOrgId || isPublic) {
    return { allowed: true };
  }

  return {
    allowed: false,
    errorResponse: NextResponse.json(
      { error: 'Diagram not found', code: 'NOT_FOUND' },
      { status: 404 }
    ),
  };
}
