import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/server/db';
import { getAuthUser } from '@/lib/server/auth';
import { checkPlanRateLimit, getClientIp, checkByokRateLimit } from '@/lib/server/ratelimit';
import { extractGeminiApiKey, missingGeminiKeyResponse, GeminiApiKeySchema } from '@/lib/server/geminiAuth';
import { checkAiSpendingCap, recordAiSpending } from '@/lib/server/spendingCap';
import { logger, redactSensitiveString } from '@/lib/server/logger';

const AdrSchema = z.object({
  diagramId: z.string().uuid(),
  decisionTitle: z.string().min(3).max(255),
  userRationale: z.string().optional(),
  userApiKey: GeminiApiKeySchema.optional(),
  apiKey: GeminiApiKeySchema.optional(),
});

export async function POST(req: NextRequest) {
  try {
    const authUser = await getAuthUser(req);
    if (!authUser) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // RBAC: Viewers cannot create or publish ADRs
    if (authUser.role === 'viewer') {
      return NextResponse.json({ error: 'Viewers cannot create ADRs' }, { status: 403 });
    }

    const rateCheck = await checkPlanRateLimit(authUser.userId, authUser.organizationId, 'ai');
    if (!rateCheck.success) {
      return NextResponse.json({ error: 'Rate limit exceeded for AI operations' }, { status: 429 });
    }

    const body = await req.json();
    const { diagramId, decisionTitle, userRationale } = AdrSchema.parse(body);

    const diagram = await prisma.diagram.findUnique({
      where: { id: diagramId },
    });

    if (!diagram || diagram.organizationId !== authUser.organizationId) {
      return NextResponse.json({ error: 'Diagram not found' }, { status: 404 });
    }

    // Unified Gemini BYOK Key Extraction: Header X-Gemini-API-Key > Body userApiKey > Server Env
    const { apiKey, isByok } = extractGeminiApiKey(req, body);
    if (!apiKey) {
      return missingGeminiKeyResponse(
        'Chave da Google Gemini API ausente para geração de ADR. Forneça via cabeçalho X-Gemini-API-Key ou configure GEMINI_API_KEY no servidor.'
      );
    }

    // SEC-04: Atomic IP rate limit for BYOK requests to prevent proxy flooding
    const clientIp = getClientIp(req);
    if (isByok) {
      const byokRate = await checkByokRateLimit(clientIp, 30, 60);
      if (!byokRate.success) {
        return NextResponse.json(
          { error: 'Limite de requisições de IA por IP excedido para chave BYOK. Aguarde um minuto.' },
          { status: 429 }
        );
      }
    }

    // Budget Spending Cap check (BYOK users are exempt from SaaS platform caps)
    if (!isByok) {
      const budgetCheck = await checkAiSpendingCap(authUser.organizationId, 1, isByok);
      if (!budgetCheck.allowed) {
        return NextResponse.json(
          {
            error: budgetCheck.message,
            code: 'AI_BUDGET_EXCEEDED',
          },
          { status: 402 }
        );
      }
    }

    let context = 'System architecture requires explicit decision records for maintainability.';
    let decision = `Adopt ${decisionTitle} to improve system scalability and resilience.`;
    let consequences = 'Positive: Clear architectural alignment. Negative: Migration overhead.';

    if (apiKey) {
      const prompt = `Generate a formal Architecture Decision Record (ADR) based on this system:
Diagram: "${diagram.name}" (${diagram.description})
Architecture Data: ${JSON.stringify(diagram.data)}
Decision Title: "${decisionTitle}"
Additional Context: "${userRationale || 'Standard architectural best practices'}"

Return ONLY a JSON object:
{
  "title": "${decisionTitle}",
  "status": "accepted",
  "context": "Clear technical background and motivation",
  "decision": "Detailed technical architectural choice and implementation approach",
  "consequences": "Benefits, trade-offs, and downstream impacts"
}`;

      try {
        // Clean upstream URL without query parameters - API key is sent strictly in HTTP header x-goog-api-key
        const geminiUrl = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';
        const res = await fetch(geminiUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { response_mime_type: 'application/json' },
          }),
        });

        if (res.ok) {
          const data = await res.json();
          const parsed = JSON.parse(data.candidates?.[0]?.content?.parts?.[0]?.text || '{}');
          if (parsed.context) context = parsed.context;
          if (parsed.decision) decision = parsed.decision;
          if (parsed.consequences) consequences = parsed.consequences;
          await recordAiSpending(authUser.organizationId, 1, isByok);
        }
      } catch (err) {
        logger.warn('[ADR Generation] Fallback to standard ADR format', { error: redactSensitiveString((err as Error)?.message || String(err)) });
      }
    }

    const adr = await prisma.diagramAdr.create({
      data: {
        diagramId,
        title: decisionTitle,
        status: 'accepted',
        context,
        decision,
        consequences,
        createdBy: authUser.userId,
      },
      include: {
        creator: {
          select: { id: true, name: true, email: true },
        },
      },
    });

    const markdownDoc = `# ADR: ${adr.title}

* **Status:** ${adr.status.toUpperCase()}
* **Date:** ${new Date(adr.createdAt).toLocaleDateString()}
* **Author:** ${adr.creator?.name || authUser.email}
* **Diagram:** ${diagram.name}

## Context
${adr.context}

## Decision
${adr.decision}

## Consequences
${adr.consequences}
`;

    return NextResponse.json({
      success: true,
      adr,
      markdown: markdownDoc,
    });
  } catch (error: any) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: (error as any).issues?.[0]?.message || 'Invalid ADR request' }, { status: 400 });
    }
    logger.error('[ADR Generation Error]', { error: redactSensitiveString(error?.message || String(error)) });
    return NextResponse.json({ error: 'Failed to generate ADR' }, { status: 500 });
  }
}
