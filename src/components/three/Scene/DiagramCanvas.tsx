'use client';

import React, { Suspense, useState, useEffect } from 'react';
import { Canvas } from '@react-three/fiber';
import { useDiagramStore } from '@/store/useDiagramStore';
import { useLayersStore } from '@/store/useLayersStore';
import { useAuthStore } from '@/store/useAuthStore';
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';
import { Layers } from 'lucide-react';

import { StudioLighting } from '../Lighting/StudioLighting';
import { CADGrid } from '../Environment/CADGrid';
import { CameraController } from '../Camera/CameraController';
import { AmbientField } from '../Particles/AmbientField';
import { NodeMesh } from '../Nodes/NodeMesh';
import { SplineConnection } from '../Connections/SplineConnection';
import { CollaborativeCursors } from '@/components/saas/CollaborativeCursors';
import { sanitizeDiagramText } from '@/lib/security/sanitizer';

import { useThemeStore } from '@/store/useThemeStore';

export function DiagramCanvas() {
  const theme = useThemeStore((s) => s.theme);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const isDark = theme === 'dark';
  const bgColor = isDark ? '#07080B' : '#F1F5F9';
  const diagram = useDiagramStore((s) => s.diagram);
  const selectNode = useDiagramStore((s) => s.selectNode);
  const filterStatus = useDiagramStore((s) => s.filterStatus);
  const searchQuery = useDiagramStore((s) => s.searchQuery);
  const setViewMode = useDiagramStore((s) => s.setViewMode);
  const layers = useLayersStore((s) => s.layers);
  const prefersReducedMotion = usePrefersReducedMotion();

  const [hasWebGL, setHasWebGL] = useState(true);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const testCanvas = document.createElement('canvas');
      const gl = testCanvas.getContext('webgl2') || testCanvas.getContext('webgl');
      if (!gl) {
        setHasWebGL(false);
      }
    } catch {
      setHasWebGL(false);
    }
  }, []);

  // Filter nodes based on layer visibility, status filter, and search query
  const filteredNodes = diagram.nodes.filter((node) => {
    // Layer check
    if (node.layer && !layers[node.layer]) return false;

    // Status filter
    if (filterStatus !== 'all') {
      if (filterStatus === 'healthy' && node.status !== 'active') return false;
      if (filterStatus === 'warning' && node.status !== 'warning') return false;
      if (filterStatus === 'error' && node.status !== 'error') return false;
    }

    // Search query
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        node.name.toLowerCase().includes(q) ||
        node.type.toLowerCase().includes(q) ||
        node.description?.toLowerCase().includes(q)
      );
    }

    return true;
  });

  const selectConnection = useDiagramStore((s) => s.selectConnection);
  const isDraggingNode = useDiagramStore((s) => s.isDraggingNode);

  const handlePointerMissed = () => {
    if (!isDraggingNode) {
      selectNode(null);
      selectConnection(null);
    }
  };

  if (!hasWebGL) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center p-6 bg-slate-900 text-slate-200 font-mono text-center">
        <div className="max-w-md p-6 rounded-2xl border border-sky-500/30 bg-[#0B0E14] shadow-2xl space-y-4">
          <div className="h-12 w-12 mx-auto rounded-xl bg-sky-500/10 flex items-center justify-center text-sky-400">
            <Layers className="h-6 w-6" />
          </div>
          <h2 className="text-base font-bold text-white">WebGL 2.0 Não Detectado</h2>
          <p className="text-xs text-slate-400 leading-relaxed font-sans">
            Seu navegador ou dispositivo atual não possui aceleração de hardware 3D (WebGL) ativa. Você pode alternar instantaneamente para o Modo 2D Vetorial para continuar inspecionando a arquitetura.
          </p>
          <button
            type="button"
            onClick={() => setViewMode('2d')}
            className="w-full py-2.5 px-4 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold text-xs transition-colors shadow-lg shadow-sky-600/20 cursor-pointer"
          >
            Abrir Diagrama em Modo 2D
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`relative h-full w-full isolate z-0 transition-colors duration-200 touch-none select-none overflow-hidden ${isDark ? 'bg-[#07080B]' : 'bg-[#F1F5F9]'}`}>
      <Canvas
        camera={{ position: [0, 6, 15], fov: 45, near: 0.1, far: 100 }}
        shadows
        dpr={[1, 2]}
        gl={{ antialias: true, alpha: false, powerPreference: 'high-performance' }}
        onPointerMissed={handlePointerMissed}
      >
        <color attach="background" args={[bgColor]} />
        <fog attach="fog" args={[bgColor, 22, 50]} />

        <Suspense fallback={null}>
          <StudioLighting />
          <CADGrid />
          <CameraController />
          <AmbientField count={prefersReducedMotion ? 0 : 100} />

          {/* 3D Nodes */}
          {filteredNodes.map((node) => (
            <NodeMesh key={node.id} node={node} />
          ))}

          {/* 3D Connections */}
          {diagram.connections.map((connection) => (
            <SplineConnection
              key={connection.id}
              connection={connection}
              nodes={filteredNodes}
            />
          ))}

          {/* Multiplayer 3D Floating Cursors (Apenas usuários autenticados) */}
          {isAuthenticated && <CollaborativeCursors />}
        </Suspense>
      </Canvas>

      {/* WCAG 2.1 AA: Accessible Textual Representation for Screen Readers */}
      <div
        className="sr-only"
        role="region"
        aria-live="polite"
        aria-label="Lista textual acessível dos nós e conexões da arquitetura"
      >
        <h2>Diagrama: {sanitizeDiagramText(diagram.name)}</h2>
        <p>
          Exibindo {filteredNodes.length} de {diagram.nodes.length} nós e {diagram.connections.length} conexões ativas.
        </p>
        <ul>
          {filteredNodes.map((n) => (
            <li key={n.id}>
              <strong>{sanitizeDiagramText(n.name)}</strong> - Tipo: {sanitizeDiagramText(n.type)} - Status: {sanitizeDiagramText(n.status)}
              {n.description ? ` - Descrição: ${sanitizeDiagramText(n.description)}` : ''}
              {n.metrics?.latency ? ` - Latência: ${n.metrics.latency}ms` : ''}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
