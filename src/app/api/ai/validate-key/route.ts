import { NextRequest, NextResponse } from 'next/server';
import { extractGeminiApiKey, isValidGeminiApiKey, missingGeminiKeyResponse } from '@/lib/server/geminiAuth';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const ValidateKeyBodySchema = z
  .object({
    apiKey: z.string().optional(),
    userApiKey: z.string().optional(),
  })
  .optional();

/**
 * POST /api/ai/validate-key
 * Lightweight verification endpoint for Google Gemini API keys.
 * Dispatches a minimal 1-token probe without query parameters to avoid leaking secrets in proxy/CDN logs.
 */
export async function POST(req: NextRequest) {
  try {
    let bodyData: { apiKey?: string; userApiKey?: string } | undefined;
    try {
      const rawBody = await req.json();
      bodyData = ValidateKeyBodySchema.parse(rawBody);
    } catch {
      // Body may be empty if key was sent via X-Gemini-API-Key header
    }

    const { apiKey, isByok } = extractGeminiApiKey(req, bodyData);

    if (!apiKey) {
      return missingGeminiKeyResponse('Nenhuma chave da Google Gemini API foi informada para validação.');
    }

    // Format pre-validation before spending network roundtrips
    if (!isValidGeminiApiKey(apiKey)) {
      return NextResponse.json(
        {
          valid: false,
          code: 'INVALID_KEY',
          error: 'Formato de chave inválido. O formato padrão do Google AI Studio é "AIzaSy" seguido por 33 caracteres alfanuméricos.',
        },
        { status: 400 }
      );
    }

    // Upstream URL without query parameters (security hardening against log leaks)
    const geminiUrl = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000); // 10s timeout

    let response: Response;
    try {
      response = await fetch(geminiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: 'ping' }] }],
          generationConfig: {
            maxOutputTokens: 1,
            temperature: 0.1,
          },
        }),
        signal: controller.signal,
      });
    } catch (fetchErr: any) {
      clearTimeout(timeout);
      if (fetchErr.name === 'AbortError') {
        return NextResponse.json(
          {
            valid: false,
            code: 'TIMEOUT',
            error: 'Tempo limite excedido ao conectar com a API do Google Gemini (10s).',
          },
          { status: 504 }
        );
      }
      return NextResponse.json(
        {
          valid: false,
          code: 'NETWORK_ERROR',
          error: `Falha de rede ao conectar com o serviço do Google: ${fetchErr.message}`,
        },
        { status: 502 }
      );
    } finally {
      clearTimeout(timeout);
    }

    if (response.ok) {
      return NextResponse.json({
        valid: true,
        model: 'gemini-2.5-flash',
        isByok,
      });
    }

    const errorText = await response.text();
    let errorDetail: any = null;
    try {
      errorDetail = JSON.parse(errorText);
    } catch {}

    const errorMessage = errorDetail?.error?.message || errorText;
    const errorStatus = errorDetail?.error?.status || '';

    // Invalid Key / Permissions Check
    if (
      response.status === 400 ||
      response.status === 403 ||
      errorStatus === 'INVALID_ARGUMENT' ||
      errorStatus === 'PERMISSION_DENIED' ||
      errorMessage.includes('API key') ||
      errorMessage.includes('API_KEY_INVALID')
    ) {
      return NextResponse.json(
        {
          valid: false,
          code: 'INVALID_KEY',
          error: 'Chave de API inválida, revogada ou sem permissões para o modelo gemini-2.5-flash.',
          details: errorMessage.slice(0, 200),
        },
        { status: response.status === 403 ? 403 : 400 }
      );
    }

    // Quota Exhausted Check
    if (
      response.status === 429 ||
      errorStatus === 'RESOURCE_EXHAUSTED' ||
      errorMessage.toLowerCase().includes('quota') ||
      errorMessage.toLowerCase().includes('exhausted')
    ) {
      return NextResponse.json(
        {
          valid: false,
          code: 'QUOTA_EXHAUSTED',
          error: 'Cota de requisições excedida para esta chave no Google AI Studio.',
          details: errorMessage.slice(0, 200),
        },
        { status: 429 }
      );
    }

    return NextResponse.json(
      {
        valid: false,
        code: 'UPSTREAM_ERROR',
        error: `Erro retornado pelo Google Gemini (${response.status}): ${errorMessage.slice(0, 180)}`,
      },
      { status: response.status >= 400 && response.status < 600 ? response.status : 502 }
    );
  } catch (error: any) {
    console.error('[ValidateKey Error]:', error);
    return NextResponse.json(
      { valid: false, code: 'INTERNAL_ERROR', error: 'Erro interno ao validar chave' },
      { status: 500 }
    );
  }
}
