'use client';

import React, { useState, useEffect } from 'react';
import { useSaaSModalsStore } from '@/store/useSaaSModalsStore';
import { useAiKeyStore } from '@/store/useAiKeyStore';
import {
  Key,
  X,
  ExternalLink,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Eye,
  EyeOff,
  Trash2,
  Sparkles,
  ShieldCheck,
} from 'lucide-react';

export function AiKeyModal() {
  const isOpen = useSaaSModalsStore((s) => s.activeModal === 'aiKey');
  const closeModal = useSaaSModalsStore((s) => s.closeModal);

  const {
    apiKey,
    setApiKey,
    clearApiKey,
    isValidated,
    isTesting,
    testError,
    testConnection,
    getMaskedKey,
  } = useAiKeyStore();

  const [inputKey, setInputKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);
  const [saveSuccessMessage, setSaveSuccessMessage] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setInputKey(apiKey || '');
      setShowKey(false);
      setTestResult(null);
      setSaveSuccessMessage(false);
    }
  }, [isOpen, apiKey]);

  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeModal();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, closeModal]);

  if (!isOpen) return null;

  const hasConfiguredKey = Boolean(apiKey.trim());

  const handleTest = async () => {
    const keyToTest = inputKey.trim() || apiKey.trim();
    if (!keyToTest) return;
    const res = await testConnection(keyToTest);
    setTestResult(res);
  };

  const handleSave = () => {
    if (!inputKey.trim()) return;
    setApiKey(inputKey.trim());
    setSaveSuccessMessage(true);
    setTimeout(() => {
      setSaveSuccessMessage(false);
      closeModal();
    }, 1200);
  };

  const handleRemove = () => {
    clearApiKey();
    setInputKey('');
    setTestResult(null);
  };

  return (
    <div
      className="fixed inset-0 z-50 isolate flex items-center justify-center bg-black/80 backdrop-blur-md p-4 font-mono select-none"
      onClick={closeModal}
      role="dialog"
      aria-modal="true"
      aria-labelledby="ai-key-modal-title"
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B0E14] p-6 shadow-2xl text-slate-900 dark:text-slate-100 animate-in fade-in zoom-in-95 duration-150 relative space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/10 text-sky-500 border border-sky-500/20">
                <Key className="h-4 w-4" />
              </div>
              <h2 id="ai-key-modal-title" className="text-base font-bold text-slate-900 dark:text-slate-100">
                Chave de IA (BYOK — Google Gemini)
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-sans">
              Insira sua chave gratuita do Google AI Studio para desbloquear o Copilot, Ingestão Multimodal e síntese de ADRs.
            </p>
          </div>

          <button
            type="button"
            onClick={closeModal}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-white transition-colors"
            aria-label="Fechar modal de chave de IA"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Status Indicator Banner */}
        <div className="flex items-center justify-between p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 text-xs">
          <span className="text-slate-500 dark:text-slate-400">Status da Integração:</span>
          {hasConfiguredKey ? (
            <div className="flex items-center gap-2">
              <span className="flex h-2 w-2 relative">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
              </span>
              <span className="font-bold text-emerald-600 dark:text-emerald-400">
                Chave Ativa ({getMaskedKey()})
              </span>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-amber-500" />
              <span className="font-bold text-amber-600 dark:text-amber-400">Sem Chave Configurada</span>
            </div>
          )}
        </div>

        {/* API Key Input */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="gemini-key-input" className="font-bold text-slate-700 dark:text-slate-300">
              Sua Gemini API Key:
            </label>
            <a
              href="https://aistudio.google.com/app/apikey"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[11px] text-sky-600 dark:text-sky-400 hover:underline"
            >
              <span>Obter chave gratuita no Google AI Studio</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>

          <div className="relative">
            <input
              id="gemini-key-input"
              type={showKey ? 'text' : 'password'}
              value={inputKey}
              onChange={(e) => setInputKey(e.target.value)}
              placeholder="Cole sua chave (ex: AIzaSy...)"
              className="w-full rounded-xl border border-slate-300 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500 pr-10 font-mono"
            />
            <button
              type="button"
              onClick={() => setShowKey(!showKey)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1"
              aria-label={showKey ? 'Ocultar chave' : 'Exibir chave'}
            >
              {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {/* Test Result Message */}
        {testResult && (
          <div
            className={`p-3 rounded-xl border text-xs flex items-start gap-2.5 font-sans ${
              testResult.success
                ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-500/40 text-emerald-800 dark:text-emerald-300'
                : 'bg-rose-50 dark:bg-rose-950/30 border-rose-500/40 text-rose-800 dark:text-rose-300'
            }`}
          >
            {testResult.success ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-rose-500 shrink-0 mt-0.5" />
            )}
            <span>{testResult.message}</span>
          </div>
        )}

        {saveSuccessMessage && (
          <div className="p-3 rounded-xl border border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 text-xs flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-500" />
            <span>Chave salva com sucesso no navegador! Fechando...</span>
          </div>
        )}

        {/* Privacy Note */}
        <div className="flex items-start gap-2 p-2.5 rounded-lg bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/40 text-[11px] text-sky-800 dark:text-sky-300 font-sans leading-relaxed">
          <ShieldCheck className="h-4 w-4 shrink-0 text-sky-500 mt-0.5" />
          <span>
            <strong>Privacidade Garantida (BYOK):</strong> A chave permanece armazenada apenas no seu dispositivo local e é enviada diretamente aos servidores de inferência via cabeçalho seguro <code>X-Gemini-API-Key</code>.
          </span>
        </div>

        {/* Modal Actions */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2 w-full sm:w-auto">
            {hasConfiguredKey && (
              <button
                type="button"
                onClick={handleRemove}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-xs font-semibold transition-colors w-full sm:w-auto"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Remover Chave</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
            <button
              type="button"
              onClick={handleTest}
              disabled={isTesting || (!inputKey.trim() && !apiKey.trim())}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-slate-400 dark:hover:border-slate-600 text-xs font-semibold disabled:opacity-50 transition-colors w-full sm:w-auto"
            >
              {isTesting && <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-500" />}
              <span>{isTesting ? 'Validando...' : 'Testar Conexão'}</span>
            </button>

            <button
              type="button"
              onClick={handleSave}
              disabled={!inputKey.trim() || inputKey.trim() === apiKey}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white font-bold text-xs transition-colors shadow-sm shadow-sky-600/30 w-full sm:w-auto"
            >
              <span>Salvar Chave</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
