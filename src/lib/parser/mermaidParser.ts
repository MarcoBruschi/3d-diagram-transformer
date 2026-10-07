import { Diagram, DiagramNode, DiagramConnection, NodeType } from '@/types/diagram';
import { inferNodeType } from './textParser';
import { sanitizeText } from '@/lib/security/sanitizer';

const MAX_DSL_SIZE = 500 * 1024; // 500KB strict cap (SEC-06)
const MAX_LINES = 2000;
const MAX_LINE_LENGTH = 1000;
const MAX_NODES = 500;
const MAX_CONNECTIONS = 1000;

/**
 * Parses Mermaid flowcharts and PlantUML DSL strings safely with payload, node,
 * and connection bounds, plus strict HTML/XSS sanitization on labels.
 */
export function parseMermaidOrPlantUML(content: string, fileName = 'Architecture DSL'): Diagram {
  if (!content || typeof content !== 'string') {
    throw new Error('Conteúdo Mermaid/PlantUML inválido ou vazio.');
  }

  if (content.length > MAX_DSL_SIZE) {
    throw new Error('O conteúdo excede o limite máximo permitido de 500KB.');
  }

  const lines = content.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length > MAX_LINES) {
    throw new Error(`Número de linhas excede o limite máximo de ${MAX_LINES}.`);
  }

  const nodesMap = new Map<string, DiagramNode>();
  const connections: DiagramConnection[] = [];

  const getOrCreateNode = (id: string, label?: string, shapeHint?: string): DiagramNode => {
    const rawCleanId = id.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-');
    const cleanId = sanitizeText(rawCleanId);
    const rawName = label ? label.trim() : id.trim();
    const name = sanitizeText(rawName);

    if (nodesMap.has(cleanId)) {
      const existing = nodesMap.get(cleanId)!;
      if (label && existing.name === cleanId) {
        existing.name = name;
      }
      return existing;
    }

    if (nodesMap.size >= MAX_NODES) {
      return nodesMap.get(Array.from(nodesMap.keys())[0])!;
    }

    let type: NodeType = inferNodeType(name);
    if (shapeHint === 'cylinder' || shapeHint === '[(') type = 'database';
    else if (shapeHint === 'circle' || shapeHint === '((') type = 'user';
    else if (shapeHint === 'diamond' || shapeHint === '{') type = 'load-balancer';

    const node: DiagramNode = {
      id: cleanId,
      name,
      type,
      status: 'active',
      description: `Inferred from DSL structure.`,
      position2D: { x: 400, y: 100 + nodesMap.size * 80 },
      metrics: {
        statusText: 'Active',
      },
    };

    nodesMap.set(cleanId, node);
    return node;
  };

  for (const line of lines) {
    // ReDoS Defense: Reject overly long single lines
    if (line.length > MAX_LINE_LENGTH) {
      continue;
    }

    // Skip headers / directives
    if (
      line.startsWith('graph') ||
      line.startsWith('flowchart') ||
      line.startsWith('subgraph') ||
      line.startsWith('end') ||
      line.startsWith('@startuml') ||
      line.startsWith('@enduml') ||
      line.startsWith('%%') ||
      line.startsWith('//')
    ) {
      continue;
    }

    // 1. Mermaid Arrow matches (Bounded Repetitions for ReDoS Protection):
    // E.g.: A --> B, A[Client] -->|http| B[(Database)]
    const arrowMatch = line.match(/^([^>\-=]{1,300}?)\s*(-->\|[^|\r\n]{0,200}\|?|-->|-.->|==>|->)\s*([^\r\n]{1,300})$/);
    if (arrowMatch) {
      const sourceRaw = arrowMatch[1].trim();
      const connectorRaw = arrowMatch[2].trim();
      const targetRaw = arrowMatch[3].trim();

      // Extract node label & shape from e.g. A[Client Name] or DB[(Postgres)]
      const parseNodePart = (part: string) => {
        const bracketMatch = part.match(/^([a-zA-Z0-9_-]{1,100})\s*(\[\[|\[\(|\(\(|\{|\[|\()([^\r\n]{1,250}?)(\]\]|\)\]|\)\)|\}|\]|\))$/);
        if (bracketMatch) {
          const id = bracketMatch[1];
          const shape = bracketMatch[2];
          const label = bracketMatch[3];
          return getOrCreateNode(id, label, shape);
        }
        return getOrCreateNode(part.slice(0, 100), part.slice(0, 100));
      };

      const sourceNode = parseNodePart(sourceRaw);
      const targetNode = parseNodePart(targetRaw);

      if (connections.length < MAX_CONNECTIONS) {
        // Extract label if e.g. -->|label|
        const labelMatch = connectorRaw.match(/\|([^|\r\n]{1,200})\|/);
        const connLabel = labelMatch ? sanitizeText(labelMatch[1]) : undefined;

        connections.push({
          id: `conn-${sourceNode.id}-${targetNode.id}-${connections.length}`,
          source: sourceNode.id,
          target: targetNode.id,
          label: connLabel,
          type: 'sync',
          trafficRate: 6,
        });
      }
      continue;
    }

    // 2. PlantUML entity definitions (Bounded Repetitions for ReDoS Protection):
    const plantUmlDef = line.match(/^(actor|node|database|cloud|component|queue)\s+"?([^"\r\n]{1,200})"?(?:\s+as\s+([a-zA-Z0-9_-]{1,100}))?$/i);
    if (plantUmlDef) {
      const pType = plantUmlDef[1].toLowerCase();
      const pName = plantUmlDef[2];
      const pId = plantUmlDef[3] || pName;
      const node = getOrCreateNode(pId, pName);
      if (pType === 'database') node.type = 'database';
      else if (pType === 'actor') node.type = 'user';
      else if (pType === 'cloud') node.type = 'cloud';
      else if (pType === 'queue') node.type = 'queue';
    }
  }

  return {
    id: `dsl-${Date.now()}`,
    name: sanitizeText(fileName.replace(/\.[^/.]+$/, '')) || 'Architecture DSL',
    type: 'custom',
    description: `Synthesized from Mermaid/PlantUML syntax with ${nodesMap.size} components.`,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    nodes: Array.from(nodesMap.values()),
    connections,
  };
}
