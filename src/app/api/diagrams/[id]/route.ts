import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/server/db';
import { getAuthUser } from '@/lib/server/auth';
import { invalidatePublicDiagramCache } from '@/lib/server/cache';
import { sanitizeDiagramData, sanitizeText } from '@/lib/security/sanitizer';
import { validateSafeUrl } from '@/lib/security/ssrf';

const NodeSchema = z.object({
  id: z.string().min(1).max(100),
  name: z.string().min(1).max(255),
  type: z.string().max(100).default('custom'),
  status: z.string().max(50).optional(),
  importance: z.number().int().min(1).max(5).optional(),
  description: z.string().max(1000).optional(),
  position2D: z.object({ x: z.number(), y: z.number() }).strict().optional(),
  position3D: z.object({ x: z.number(), y: z.number(), z: z.number() }).strict().optional(),
  properties: z.record(z.string(), z.any()).optional(),
  metrics: z.record(z.string(), z.any()).optional(),
}).strict();

const ConnectionSchema = z.object({
  id: z.string().min(1).max(100),
  source: z.string().min(1).max(100),
  target: z.string().min(1).max(100),
  type: z.string().max(100).default('sync'),
  label: z.string().max(100).optional(),
  protocol: z.string().max(100).optional(),
  style: z.string().max(50).optional(),
  trafficRate: z.number().optional(),
  description: z.string().max(500).optional(),
}).strict();

const UpdateDiagramSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  description: z.string().max(1000).nullable().optional(),
  type: z.string().max(100).optional(),
  data: z.object({
    nodes: z.array(NodeSchema).default([]),
    connections: z.array(ConnectionSchema).default([]),
  }).strict().optional(),
  isPublic: z.boolean().optional(),
  thumbnailUrl: z
    .string()
    .url()
    .refine((val) => validateSafeUrl(val).valid, {
      message: 'thumbnailUrl inválida, não autorizada ou aponta para rede privada (SSRF)',
    })
    .nullable()
    .optional(),
}).strict();

interface RouteParams {
  params: Promise<{ id: string }>;
}

// GET /api/diagrams/:id - Get full diagram with nodes and connections
export async function GET(req: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const UUID_REGEX = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
    if (!UUID_REGEX.test(id)) {
      return NextResponse.json({ error: 'Diagram not found' }, { status: 404 });
    }

    const authUser = await getAuthUser(req);

    const diagram = await prisma.diagram.findUnique({
      where: { id },
      include: {
        creator: {
          select: { id: true, name: true, email: true },
        },
      },
    });

    if (!diagram) {
      return NextResponse.json({ error: 'Diagram not found' }, { status: 404 });
    }

    // Access control: must belong to user's org or be public
    let userOrgId = authUser?.organizationId;
    if (authUser && userOrgId && !UUID_REGEX.test(userOrgId)) {
      const dbUser = await prisma.user.findFirst({
        where: UUID_REGEX.test(authUser.userId) ? { id: authUser.userId } : { email: authUser.email },
        select: { organizationId: true },
      });
      if (dbUser?.organizationId) userOrgId = dbUser.organizationId;
    }

    const hasOrgAccess = authUser && userOrgId === diagram.organizationId;
    if (!hasOrgAccess && !diagram.isPublic) {
      return NextResponse.json({ error: 'Diagram not found' }, { status: 404 });
    }

    return NextResponse.json({ diagram });
  } catch (error) {
    console.error('[Diagram Get Error]:', error);
    return NextResponse.json({ error: 'Failed to retrieve diagram' }, { status: 500 });
  }
}

// PUT /api/diagrams/:id - Update diagram and create a new version when data changes
export async function PUT(req: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const UUID_REGEX = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
    if (!UUID_REGEX.test(id)) {
      return NextResponse.json({ error: 'Diagram not found' }, { status: 404 });
    }

    const authUser = await getAuthUser(req);

    if (!authUser) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (authUser.role === 'viewer') {
      return NextResponse.json({ error: 'Viewers cannot modify diagrams' }, { status: 403 });
    }

    const currentDiagram = await prisma.diagram.findUnique({
      where: { id },
    });

    if (!currentDiagram) {
      return NextResponse.json({ error: 'Diagram not found' }, { status: 404 });
    }

    let userOrgId = authUser.organizationId;
    let userId = authUser.userId;
    if (!UUID_REGEX.test(userOrgId) || !UUID_REGEX.test(userId)) {
      const dbUser = await prisma.user.findFirst({
        where: UUID_REGEX.test(authUser.userId) ? { id: authUser.userId } : { email: authUser.email },
        select: { id: true, organizationId: true },
      });
      if (dbUser) {
        userOrgId = dbUser.organizationId;
        userId = dbUser.id;
      }
    }

    if (currentDiagram.organizationId !== userOrgId) {
      return NextResponse.json({ error: 'Diagram not found' }, { status: 404 });
    }

    const body = await req.json();
    const validated = UpdateDiagramSchema.parse(body);

    // BACK-05: Sanitize free-text fields and diagram nodes/connections data
    const sanitizedData = validated.data ? sanitizeDiagramData(validated.data) : undefined;
    const sanitizedName = validated.name ? sanitizeText(validated.name) : undefined;
    const sanitizedDesc =
      validated.description !== undefined
        ? validated.description
          ? sanitizeText(validated.description)
          : null
        : undefined;

    const updated = await prisma.$transaction(async (tx) => {
      let nodeCount = currentDiagram.nodeCount;
      if (sanitizedData && Array.isArray(sanitizedData.nodes)) {
        nodeCount = sanitizedData.nodes.length;
      }

      const updatedDiagram = await tx.diagram.update({
        where: { id },
        data: {
          ...(sanitizedName && { name: sanitizedName }),
          ...(sanitizedDesc !== undefined && { description: sanitizedDesc }),
          ...(validated.type && { type: validated.type }),
          ...(sanitizedData && { data: sanitizedData as any, nodeCount }),
          ...(validated.isPublic !== undefined && { isPublic: validated.isPublic }),
          ...(validated.thumbnailUrl !== undefined && { thumbnailUrl: validated.thumbnailUrl }),
        },
      });

      // If data was updated, record a new version
      if (sanitizedData) {
        const latestVersion = await tx.diagramVersion.findFirst({
          where: { diagramId: id },
          orderBy: { version: 'desc' },
          select: { version: true },
        });

        const nextVersion = (latestVersion?.version || 0) + 1;

        await tx.diagramVersion.create({
          data: {
            diagramId: id,
            version: nextVersion,
            data: sanitizedData as any,
            createdBy: authUser.userId,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          userId: authUser.userId,
          orgId: authUser.organizationId,
          action: 'diagram.update',
          resourceId: id,
          metadata: { updatedFields: Object.keys(validated) },
        },
      });

      return updatedDiagram;
    });

    // Invalidate public cache if diagram had a share token
    if (updated.shareToken) {
      await invalidatePublicDiagramCache(updated.shareToken);
    }

    return NextResponse.json({ success: true, diagram: updated });
  } catch (error: any) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: (error as any).issues?.[0]?.message || 'Invalid input data' }, { status: 400 });
    }
    console.error('[Diagram Update Error]:', error);
    return NextResponse.json({ error: 'Failed to update diagram' }, { status: 500 });
  }
}

// DELETE /api/diagrams/:id - Delete diagram
export async function DELETE(req: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const UUID_REGEX = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
    if (!UUID_REGEX.test(id)) {
      return NextResponse.json({ error: 'Diagram not found' }, { status: 404 });
    }

    const authUser = await getAuthUser(req);

    if (!authUser) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const currentDiagram = await prisma.diagram.findUnique({
      where: { id },
    });

    if (!currentDiagram) {
      return NextResponse.json({ error: 'Diagram not found' }, { status: 404 });
    }

    let userOrgId = authUser.organizationId;
    let userId = authUser.userId;
    if (!UUID_REGEX.test(userOrgId) || !UUID_REGEX.test(userId)) {
      const dbUser = await prisma.user.findFirst({
        where: UUID_REGEX.test(authUser.userId) ? { id: authUser.userId } : { email: authUser.email },
        select: { id: true, organizationId: true },
      });
      if (dbUser?.organizationId) userOrgId = dbUser.organizationId;
      if (dbUser?.id) userId = dbUser.id;
    }

    if (currentDiagram.organizationId !== userOrgId) {
      return NextResponse.json({ error: 'Diagram not found' }, { status: 404 });
    }

    if (authUser.role === 'viewer') {
      return NextResponse.json({ error: 'Viewers cannot delete diagrams' }, { status: 403 });
    }

    const isOwnerOrAdmin = authUser.role === 'admin' || currentDiagram.createdBy === authUser.userId || currentDiagram.createdBy === userId;
    if (!isOwnerOrAdmin) {
      return NextResponse.json({ error: 'Only administrators or the diagram creator can delete this diagram' }, { status: 403 });
    }

    await prisma.$transaction(async (tx) => {
      await tx.diagram.delete({ where: { id } });

      await tx.auditLog.create({
        data: {
          userId: authUser.userId,
          orgId: authUser.organizationId,
          action: 'diagram.delete',
          resourceId: id,
          metadata: { name: currentDiagram.name },
        },
      });
    });

    if (currentDiagram.shareToken) {
      await invalidatePublicDiagramCache(currentDiagram.shareToken);
    }

    return NextResponse.json({ success: true, message: 'Diagram deleted successfully' });
  } catch (error) {
    console.error('[Diagram Delete Error]:', error);
    return NextResponse.json({ error: 'Failed to delete diagram' }, { status: 500 });
  }
}
