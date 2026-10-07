'use client';

import React, { useState, useMemo, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Lock,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  ArrowLeft,
  KeyRound,
  ShieldCheck,
  Check,
  X,
  Loader2,
} from 'lucide-react';
import { api } from '@/lib/services/apiClient';
import { formatUserErrorMessage } from '@/components/ui/Toast';

function ResetPasswordContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get('token');

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSuccess, setIsSuccess] = useState(false);

  // Password strength calculations
  const criteria = useMemo(() => {
    return {
      minLength: newPassword.length >= 8,
      hasUpper: /[A-Z]/.test(newPassword),
      hasLower: /[a-z]/.test(newPassword),
      hasNumber: /[0-9]/.test(newPassword),
      hasSpecial: /[^A-Za-z0-9]/.test(newPassword),
    };
  }, [newPassword]);

  const strengthScore = useMemo(() => {
    let score = 0;
    if (criteria.minLength) score++;
    if (criteria.hasUpper && criteria.hasLower) score++;
    if (criteria.hasNumber) score++;
    if (criteria.hasSpecial) score++;
    if (newPassword.length >= 12 && score === 4) score = 5;
    return score;
  }, [criteria, newPassword]);

  const strengthLabel = useMemo(() => {
    if (!newPassword) return { text: 'Digite uma senha', color: 'text-slate-400', barColor: 'bg-slate-300 dark:bg-slate-700', width: '0%' };
    if (strengthScore <= 1) return { text: 'Fraca', color: 'text-rose-500', barColor: 'bg-rose-500', width: '25%' };
    if (strengthScore === 2) return { text: 'Razoável', color: 'text-amber-500', barColor: 'bg-amber-500', width: '50%' };
    if (strengthScore === 3 || strengthScore === 4) return { text: 'Boa', color: 'text-sky-500', barColor: 'bg-sky-500', width: '75%' };
    return { text: 'Excelente', color: 'text-emerald-500', barColor: 'bg-emerald-500', width: '100%' };
  }, [newPassword, strengthScore]);

  const isMatching = useMemo(() => {
    if (!confirmPassword) return null;
    return newPassword === confirmPassword;
  }, [newPassword, confirmPassword]);

  const isFormValid =
    criteria.minLength &&
    criteria.hasUpper &&
    criteria.hasLower &&
    criteria.hasNumber &&
    criteria.hasSpecial &&
    isMatching === true;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) {
      setErrorMsg('Token de recuperação não encontrado. Solicite um novo link.');
      return;
    }

    if (!isFormValid) {
      setErrorMsg('Por favor, atenda a todos os requisitos de segurança da senha.');
      return;
    }

    setIsLoading(true);
    setErrorMsg(null);

    try {
      await api.auth.resetPassword({ token, newPassword });
      setIsSuccess(true);
    } catch (err: any) {
      setErrorMsg(formatUserErrorMessage(err));
    } finally {
      setIsLoading(false);
    }
  };

  // Missing Token State
  if (!token) {
    return (
      <div className="min-h-screen w-full flex items-center justify-center p-4 sm:p-6 bg-slate-50 dark:bg-[#07080B] text-slate-900 dark:text-slate-100 font-sans">
        <motion.div
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0B0E14]/95 p-6 sm:p-8 shadow-2xl text-center"
        >
          <div className="h-14 w-14 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-500 flex items-center justify-center mx-auto mb-4">
            <AlertCircle className="h-7 w-7" />
          </div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            Token de Redefinição Ausente
          </h1>
          <p className="mt-2 text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            O link de redefinição acessado não possui o código de validação obrigatório ou pode ter sido truncado pelo cliente de e-mail.
          </p>

          <div className="mt-6 space-y-2.5">
            <Link
              href="/auth/forgot-password"
              className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold text-xs font-mono uppercase tracking-wider transition-all shadow-md"
            >
              <span>Solicitar Novo Link</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              href="/login"
              className="w-full inline-flex items-center justify-center py-2.5 px-4 rounded-xl border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 text-xs font-mono transition-colors"
            >
              Voltar ao Login
            </Link>
          </div>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="min-h-screen w-full flex items-center justify-center p-4 sm:p-6 bg-slate-50 dark:bg-[#07080B] text-slate-900 dark:text-slate-100 font-sans transition-colors duration-200">
      <div className="fixed inset-0 pointer-events-none overflow-hidden opacity-30 dark:opacity-20">
        <div className="absolute top-1/4 left-1/2 -translate-x-1/2 w-[600px] h-[350px] bg-sky-500/15 blur-[120px] rounded-full" />
      </div>

      <motion.div
        initial={{ opacity: 0, y: 16, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
        className="relative w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0B0E14]/95 p-6 sm:p-8 shadow-2xl backdrop-blur-2xl"
      >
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
            <span>Nova Senha</span>
          </div>
        </div>

        <AnimatePresence mode="wait">
          {!isSuccess ? (
            <motion.div
              key="form"
              initial={{ opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 10 }}
              transition={{ duration: 0.2 }}
            >
              <div className="mb-6">
                <div className="h-12 w-12 rounded-2xl bg-sky-500/10 border border-sky-500/20 text-sky-600 dark:text-sky-400 flex items-center justify-center mb-3">
                  <KeyRound className="h-6 w-6" />
                </div>
                <h1 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-slate-100 tracking-tight">
                  Criar Nova Senha
                </h1>
                <p className="mt-1.5 text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  Defina uma senha robusta para proteger sua conta e suas arquiteturas 3D.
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
                {/* New Password */}
                <div>
                  <label
                    htmlFor="new-password"
                    className="block text-[11px] font-mono uppercase font-bold text-slate-600 dark:text-slate-400 mb-1.5"
                  >
                    Nova Senha *
                  </label>
                  <div className="relative">
                    <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                    <input
                      id="new-password"
                      type={showPassword ? 'text' : 'password'}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="••••••••••••"
                      autoComplete="new-password"
                      required
                      className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80 text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 transition-all font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1"
                      aria-label={showPassword ? 'Ocultar senha' : 'Exibir senha'}
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>

                  {/* Password Strength Meter */}
                  {newPassword && (
                    <div className="mt-2.5 space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] font-mono">
                        <span className="text-slate-500">Força da senha:</span>
                        <span className={`font-bold ${strengthLabel.color}`}>{strengthLabel.text}</span>
                      </div>
                      <div className="h-1.5 w-full bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                        <div
                          className={`h-full transition-all duration-300 ease-out ${strengthLabel.barColor}`}
                          style={{ width: strengthLabel.width }}
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Confirm Password */}
                <div>
                  <label
                    htmlFor="confirm-password"
                    className="block text-[11px] font-mono uppercase font-bold text-slate-600 dark:text-slate-400 mb-1.5"
                  >
                    Confirmar Nova Senha *
                  </label>
                  <div className="relative">
                    <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                    <input
                      id="confirm-password"
                      type={showConfirmPassword ? 'text' : 'password'}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="••••••••••••"
                      autoComplete="new-password"
                      required
                      className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80 text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 transition-all font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1"
                      aria-label={showConfirmPassword ? 'Ocultar senha' : 'Exibir senha'}
                    >
                      {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>

                  {confirmPassword && (
                    <div className="mt-1 flex items-center gap-1.5 text-[11px] font-mono">
                      {isMatching ? (
                        <span className="text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                          <Check className="h-3 w-3" /> Senhas conferem
                        </span>
                      ) : (
                        <span className="text-rose-500 flex items-center gap-1">
                          <X className="h-3 w-3" /> As senhas não coincidem
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* Password Policy Requirements Checklist */}
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800/80 bg-slate-50/60 dark:bg-slate-900/40 text-[11px] font-mono space-y-1.5">
                  <span className="text-slate-500 dark:text-slate-400 font-bold block mb-1">
                    Critérios de segurança:
                  </span>
                  {[
                    { met: criteria.minLength, text: 'No mínimo 8 caracteres' },
                    { met: criteria.hasUpper, text: 'Ao menos uma letra maiúscula (A-Z)' },
                    { met: criteria.hasLower, text: 'Ao menos uma letra minúscula (a-z)' },
                    { met: criteria.hasNumber, text: 'Ao menos um número (0-9)' },
                    { met: criteria.hasSpecial, text: 'Ao menos um caractere especial (!@#$...)' },
                  ].map((req, idx) => (
                    <div
                      key={idx}
                      className={`flex items-center gap-1.5 transition-colors ${
                        req.met ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {req.met ? <Check className="h-3 w-3 shrink-0" /> : <div className="h-1.5 w-1.5 rounded-full bg-slate-400 shrink-0 ml-1 mr-0.5" />}
                      <span>{req.text}</span>
                    </div>
                  ))}
                </div>

                <button
                  type="submit"
                  disabled={isLoading || !isFormValid}
                  className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-sky-600 hover:bg-sky-500 active:scale-[0.99] disabled:opacity-50 text-white font-bold text-xs font-mono uppercase tracking-wider transition-all shadow-lg shadow-sky-600/25 cursor-pointer min-h-[44px]"
                >
                  {isLoading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Atualizando Senha...</span>
                    </>
                  ) : (
                    <>
                      <span>Salvar Nova Senha</span>
                      <ArrowRight className="h-4 w-4" />
                    </>
                  )}
                </button>
              </form>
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
                Senha Redefinida com Sucesso!
              </h2>

              <p className="mt-2 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Suas novas credenciais já estão ativas. Por segurança, todas as sessões anteriores foram encerradas.
              </p>

              <div className="mt-6">
                <Link
                  href="/login"
                  className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold text-xs font-mono uppercase tracking-wider transition-all shadow-md min-h-[44px]"
                >
                  <span>Fazer Login Agora</span>
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-screen w-screen items-center justify-center bg-slate-50 dark:bg-[#07080B] font-mono text-xs">
          <Loader2 className="h-6 w-6 animate-spin text-sky-500" />
        </div>
      }
    >
      <ResetPasswordContent />
    </Suspense>
  );
}
