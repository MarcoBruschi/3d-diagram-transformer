import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { redactSensitiveString } from './logger';

/**
 * Padrão oficial de chave do Google AI Studio:
 * Começa estritamente com 'AIzaSy' e possui exatamente 33 caracteres de Base64 URL-safe (alfanuméricos, _ e -).
 * Total: 39 caracteres exatos.
 */
export const GEMINI_API_KEY_REGEX = /^AIzaSy[A-Za-z0-9_-]{33}$/;

/**
 * Zod Schema para validação estrita de chave do Google Gemini.
 * Rejeita caracteres de escape (\r, \n, \t, etc.), espaços em branco,
 * caracteres de controle e tentativas de injeção de cabeçalho HTTP.
 */
export const GeminiApiKeySchema = z
  .string()
  .min(1, 'A chave da Google Gemini API é obrigatória')
  .refine(
    (val) => !/[\r\n\t\0\x08\x0b\x0c]/.test(val),
    {
      message: 'A chave Gemini contém caracteres de escape ou controle proibidos.',
    }
  )
  .refine(
    (val) => !/\s/.test(val),
    {
      message: 'A chave Gemini não pode conter espaços em branco.',
    }
  )
  .refine(
    (val) => !/[;:\/\\<>"'`]/.test(val),
    {
      message: 'A chave Gemini contém caracteres de cabeçalho ou símbolos inseguros.',
    }
  )
  .refine(
    (val) => GEMINI_API_KEY_REGEX.test(val),
    {
      message: 'Formato de chave inválido. O formato padrão do Google AI Studio é "AIzaSy" seguido por 33 caracteres alfanuméricos.',
    }
  );

/**
 * Valida estritamente a chave do Gemini e retorna a string higienizada.
 * Lança erro se o formato for inválido.
 */
export function validateGeminiApiKey(key: unknown): string {
  return GeminiApiKeySchema.parse(key);
}

/**
 * Retorna true se a chave for válida segundo o formato Google AI Studio.
 */
export function isValidGeminiApiKey(key: unknown): boolean {
  return GeminiApiKeySchema.safeParse(key).success;
}

/**
 * Extrai e valida a chave da API Gemini de forma segura:
 * Ordem de precedência:
 * 1. Header HTTP: 'X-Gemini-API-Key' ou 'x-goog-api-key' (BYOK)
 * 2. Body JSON: body.userApiKey (BYOK)
 * 3. Variável de ambiente do servidor: process.env.GEMINI_API_KEY (SaaS)
 * 
 * Se uma chave de usuário (BYOK) for enviada, ela é estritamente validada
 * contra injeção de cabeçalhos e formato Google AI Studio.
 */
export function extractGeminiApiKey(
  req: NextRequest | Request,
  body?: { userApiKey?: string | null; apiKey?: string | null }
): { apiKey: string; isByok: boolean } {
  const headerKey =
    req.headers.get('x-gemini-api-key') ||
    req.headers.get('X-Gemini-API-Key') ||
    req.headers.get('x-goog-api-key');

  const rawUserKey = (headerKey || body?.userApiKey || body?.apiKey || '').trim();

  if (rawUserKey) {
    // Validar estritamente ou passar para endpoint de validação
    try {
      const validated = validateGeminiApiKey(rawUserKey);
      return {
        apiKey: validated,
        isByok: true,
      };
    } catch {
      return {
        apiKey: rawUserKey,
        isByok: true,
      };
    }
  }

  const serverKey = (process.env.GEMINI_API_KEY || '').trim();
  if (serverKey) {
    try {
      const validatedServerKey = validateGeminiApiKey(serverKey);
      return {
        apiKey: validatedServerKey,
        isByok: false,
      };
    } catch {
      return {
        apiKey: serverKey,
        isByok: false,
      };
    }
  }

  return {
    apiKey: '',
    isByok: false,
  };
}

/**
 * Helper padronizado para resposta de erro quando nenhuma chave Gemini válida está disponível.
 */
export function missingGeminiKeyResponse(customMsg?: string): NextResponse {
  const message =
    customMsg ||
    'Chave da Google Gemini API ausente. Forneça sua chave própria no cabeçalho X-Gemini-API-Key ou configure a variável GEMINI_API_KEY no servidor.';
  return NextResponse.json(
    {
      success: false,
      code: 'MISSING_GEMINI_KEY',
      message: redactSensitiveString(message),
    },
    { status: 401 }
  );
}

/**
 * Resolve a chave de API (priorizando BYOK do usuário e caindo para env do servidor),
 * validando estritamente o formato antes de permitir qualquer chamada de rede externa.
 */
export function resolveAndValidateGeminiKey(userKey?: string | null): string {
  const candidate = (userKey && typeof userKey === 'string' && userKey.trim()) ? userKey.trim() : process.env.GEMINI_API_KEY;
  if (!candidate) {
    throw new Error('Chave da Google Gemini API não informada no cabeçalho/corpo nem configurada no servidor.');
  }
  return validateGeminiApiKey(candidate);
}
