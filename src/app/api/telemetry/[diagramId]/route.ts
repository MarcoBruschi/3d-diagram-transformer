import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/server/db';
import { getAuthUser } from '@/lib/server/auth';

interface RouteParams {
  params: Promise<{ diagramId: string }>;
}

// GET /api/telemetry/:diagramId - Get all live node metrics for a diagram
export async function GET(req: NextRequest, { params }: RouteParams) {
  try {
    const { diagramId } = await params;
    const authUser = await getAuthUser(req);

    const diagram = await prisma.diagram.findUnique({
      where: { id: diagramId },
      select: { organizationId: true, isPublic: true },
    });

    if (!diagram) {
      return NextResponse.json({ error: 'Diagram not found' }, { status: 404 });
    }

    const hasAccess = authUser && authUser.organizationId === diagram.organizationId;
    if (!hasAccess && !diagram.isPublic) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
    }

    const metrics = await prisma.nodeMetric.findMany({
      where: { diagramId },
      orderBy: { updatedAt: 'desc' },
    });

    return NextResponse.json({ metrics });
  } catch (error) {
    console.error('[Telemetry GET Error]:', error);
    return NextResponse.json({ error: 'Failed to retrieve telemetry' }, { status: 500 });
  }
}
