import { create } from 'zustand';

const STORAGE_KEY = 'gemini_api_key';
const VALIDATED_KEY = 'gemini_api_key_validated';

export interface AiKeyState {
  apiKey: string;
  isValidated: boolean;
  isTesting: boolean;
  testError: string | null;
  setApiKey: (key: string) => void;
  clearApiKey: () => void;
  setValidated: (valid: boolean) => void;
  getMaskedKey: () => string;
  testConnection: (customKey?: string) => Promise<{ success: boolean; message: string }>;
}

function getStoredApiKey(): { key: string; validated: boolean } {
  if (typeof window === 'undefined') return { key: '', validated: false };
  try {
    const key = localStorage.getItem(STORAGE_KEY) || '';
    const validated = localStorage.getItem(VALIDATED_KEY) === 'true';
    return { key, validated };
  } catch {
    return { key: '', validated: false };
  }
}

const initial = getStoredApiKey();

export const useAiKeyStore = create<AiKeyState>((set, get) => ({
  apiKey: initial.key,
  isValidated: initial.validated,
  isTesting: false,
  testError: null,

  setApiKey: (key: string) => {
    const trimmed = key.trim();
    if (typeof window !== 'undefined') {
      try {
        if (trimmed) {
          localStorage.setItem(STORAGE_KEY, trimmed);
        } else {
          localStorage.removeItem(STORAGE_KEY);
          localStorage.removeItem(VALIDATED_KEY);
        }
      } catch (err) {
        console.warn('[useAiKeyStore] Failed to persist key to localStorage:', err);
      }
    }
    set({
      apiKey: trimmed,
      isValidated: false,
      testError: null,
    });
  },

  clearApiKey: () => {
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem(STORAGE_KEY);
        localStorage.removeItem(VALIDATED_KEY);
      } catch (err) {
        console.warn('[useAiKeyStore] Failed to clear key from localStorage:', err);
      }
    }
    set({
      apiKey: '',
      isValidated: false,
      isTesting: false,
      testError: null,
    });
  },

  setValidated: (valid: boolean) => {
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(VALIDATED_KEY, String(valid));
      } catch {}
    }
    set({ isValidated: valid });
  },

  getMaskedKey: () => {
    const key = get().apiKey;
    if (!key) return '';
    if (key.length <= 8) return '••••••••';
    const prefix = key.slice(0, 4);
    const suffix = key.slice(-4);
    return `${prefix}••••••••${suffix}`;
  },

  testConnection: async (customKey?: string) => {
    const keyToTest = (customKey ?? get().apiKey).trim();
    if (!keyToTest) {
      set({ testError: 'Chave não informada.' });
      return { success: false, message: 'Chave não informada.' };
    }

    set({ isTesting: true, testError: null });

    try {
      // Test Gemini API connectivity directly using lightweight models list endpoint
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash?key=${encodeURIComponent(keyToTest)}`,
        { method: 'GET' }
      );

      if (res.ok) {
        get().setValidated(true);
        set({ isTesting: false, testError: null });
        return { success: true, message: 'Chave validada com sucesso no Google AI Studio!' };
      }

      const errData = await res.json().catch(() => ({}));
      const rawMessage = errData?.error?.message || `HTTP ${res.status}`;
      let friendlyError = 'Chave inválida ou acesso negado pelo Google AI Studio.';

      if (res.status === 400 || rawMessage.includes('API key not valid')) {
        friendlyError = 'A chave informada não é válida. Verifique a chave no Google AI Studio.';
      } else if (res.status === 429 || rawMessage.includes('RESOURCE_EXHAUSTED')) {
        friendlyError = 'Chave válida, mas sua cota gratuita foi excedida temporariamente.';
      }

      get().setValidated(false);
      set({ isTesting: false, testError: friendlyError });
      return { success: false, message: friendlyError };
    } catch (netErr: any) {
      const err = 'Erro de rede ao validar chave com o Google AI Studio. Verifique sua conexão.';
      get().setValidated(false);
      set({ isTesting: false, testError: err });
      return { success: false, message: err };
    }
  },
}));

/**
 * Global helper to access the current Gemini API key outside React components
 */
export function getAiApiKey(): string {
  if (typeof window === 'undefined') return '';
  return useAiKeyStore.getState().apiKey || localStorage.getItem(STORAGE_KEY) || '';
}
