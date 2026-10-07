'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { motion, AnimatePresence } from 'framer-motion';
import { Mail, ArrowLeft, ArrowRight, CheckCircle2, ShieldCheck, Loader2, Sparkles, AlertCircle } from 'lucide-react';
import { api } from '@/lib/services/apiClient';
import { formatUserErrorMessage } from '@/components/ui/Toast';

export function ForgotPasswordForm() {
  const [email, setEmail] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim();

    if (!cleanEmail) {
      setErrorMsg('Por favor, digite seu endereço de e-mail.');
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setErrorMsg('Por favor, informe um formato de e-mail válido.');
      return;
    }

    setIsLoading(true);
    setErrorMsg(null);

    try {
      await api.auth.forgotPassword(cleanEmail);
      setIsSubmitted(true);
      setResendCooldown(60); // 60s cooldown for anti-spam
    } catch (err: any) {
      setErrorMsg(formatUserErrorMessage(err));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-full flex items-center justify-center p-4 sm:p-6 bg-slate-50 dark:bg-[#07080B] text-slate-900 dark:text-slate-100 font-sans transition-colors duration-200">
      {/* Background ambient light */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden opacity-30 dark:opacity-20">
        <div className="absolute top-1/4 left-1/2 -translate-x-1/2 w-[600px] h-[350px] bg-sky-500/15 blur-[120px] rounded-full" />
      </div>

      <motion.div
        initial={{ opacity: 0, y: 16, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
        className="relative w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0B0E14]/95 p-6 sm:p-8 shadow-2xl backdrop-blur-2xl"
      >
        {/* Brand Header */}
        <div className="flex items-center justify-between pb-6 border-b border-slate-100 dark:border-slate-800/80 mb-6">
          <Link
            href="/login"
            className="flex items-center gap-2 text-xs font-mono font-bold text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Voltar ao Login</span>
          </Link>
          <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-sky-500/10 border border-sky-500/20 text-[10px] font-mono text-sky-600 dark:text-sky-400 font-semibold">
            <ShieldCheck className="h-3 w-3" />
            <span>Recuperação Segura</span>
          </div>
        </div>

        <AnimatePresence mode="wait">
          {!isSubmitted ? (
            <motion.div
              key="form"
              initial={{ opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 10 }}
              transition={{ duration: 0.2 }}
            >
              <div className="mb-6">
                <div className="h-12 w-12 rounded-2xl bg-sky-500/10 border border-sky-500/20 text-sky-600 dark:text-sky-400 flex items-center justify-center mb-3">
                  <Mail className="h-6 w-6" />
                </div>
                <h1 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-slate-100 tracking-tight">
                  Esqueceu sua senha?
                </h1>
                <p className="mt-1.5 text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  Informe o e-mail associado à sua conta PRISM para receber as instruções de redefinição de acesso.
                </p>
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="mb-4 flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-50/80 dark:bg-rose-950/30 p-3 text-xs text-rose-700 dark:text-rose-300 font-medium"
                >
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-500" />
                  <span className="leading-relaxed">{errorMsg}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label htmlFor="email" className="block text-[11px] font-mono uppercase font-bold text-slate-600 dark:text-slate-400 mb-1.5">
                    Endereço de E-mail *
                  </label>
                  <div className="relative">
                    <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                    <input
                      id="email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="seu.email@empresa.com"
                      autoComplete="email"
                      autoFocus
                      required
                      className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80 text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 transition-all font-mono"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isLoading}
                  className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-sky-600 hover:bg-sky-500 active:scale-[0.99] disabled:opacity-60 text-white font-bold text-xs font-mono uppercase tracking-wider transition-all shadow-lg shadow-sky-600/25 cursor-pointer min-h-[44px]"
                >
                  {isLoading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Processando Envio...</span>
                    </>
                  ) : (
                    <>
                      <span>Enviar Link de Recuperação</span>
                      <ArrowRight className="h-4 w-4" />
                    </>
                  )}
                </button>
              </form>

              <div className="mt-6 pt-5 border-t border-slate-100 dark:border-slate-800/80 text-center">
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Lembrou sua senha?{' '}
                  <Link href="/login" className="font-bold text-sky-600 dark:text-sky-400 hover:underline">
                    Fazer Login
                  </Link>
                </span>
              </div>
            </motion.div>
          ) : (
            <motion.div
              key="success"
              initial={{ opacity: 0, x: 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -10 }}
              transition={{ duration: 0.2 }}
              className="text-left"
            >
              <div className="h-12 w-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mb-3">
                <CheckCircle2 className="h-6 w-6" />
              </div>

              <h2 className="text-xl font-black text-slate-900 dark:text-slate-100 tracking-tight">
                Instruções Enviadas!
              </h2>

              <p className="mt-2 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Se o e-mail informado estiver registrado em nossa plataforma, enviamos um link seguro com as instruções para redefinição da sua senha.
              </p>

              {/* Anti-enumeration reassurance card */}
              <div className="mt-4 p-3.5 rounded-xl border border-sky-500/30 bg-sky-50/70 dark:bg-sky-950/20 text-slate-700 dark:text-slate-300 text-xs space-y-1.5">
                <div className="flex items-center gap-1.5 text-sky-700 dark:text-sky-400 font-bold font-mono text-[11px]">
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Proteção de Privacidade & Anti-Enumeração</span>
                </div>
                <p className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                  Por medidas estritas de segurança, não confirmamos publicamente se o endereço possui uma conta cadastrada. O link expira em 15 minutos.
                </p>
              </div>

              <div className="mt-6 space-y-2.5">
                <Link
                  href="/login"
                  className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold text-xs font-mono uppercase tracking-wider transition-all shadow-md min-h-[44px]"
                >
                  <ArrowLeft className="h-4 w-4" />
                  <span>Retornar para o Login</span>
                </Link>

                <button
                  type="button"
                  onClick={handleSubmit}
                  disabled={isLoading || resendCooldown > 0}
                  className="w-full py-2.5 px-4 rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-slate-900/60 hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 disabled:opacity-50 text-xs font-mono transition-colors min-h-[40px]"
                >
                  {resendCooldown > 0
                    ? `Reenviar disponível em ${resendCooldown}s`
                    : 'Não recebeu? Reenviar solicitação'}
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  );
}
