import type {Edge, Node} from '@xyflow/react';

const CENTER_X = 260;
const NODE_WIDTH = 240;
const ROW_GAP = 160;
const LANE_GAP = 300;
const START_Y = 80;

/**
 * 竖向分层 + 分支泳道布局：
 * - 普通节点居中单列；
 * - condition 的 true/false 分支分别进入左/右泳道，避免连线交叉弯曲；
 * - 两条分支汇合后回到中列；坐标由连线拓扑推导。
 */
export function layoutNodesVertically(nodes: Node[], edges: Edge[]): Node[] {
  if (nodes.length === 0) return nodes;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const incoming = new Map<string, number>(nodes.map((n) => [n.id, 0]));
  const outgoing = new Map<string, Edge[]>(nodes.map((n) => [n.id, []]));

  for (const e of edges) {
    if (!byId.has(e.source) || !byId.has(e.target)) continue;
    outgoing.get(e.source)!.push(e);
    incoming.set(e.target, (incoming.get(e.target) ?? 0) + 1);
  }

  // Kahn 拓扑排序 + 最长路径层级
  const level = new Map<string, number>(nodes.map((n) => [n.id, 0]));
  const queue = nodes.filter((n) => (incoming.get(n.id) ?? 0) === 0).map((n) => n.id);
  const settled = new Set<string>();
  const topo: string[] = [];
  while (queue.length > 0) {
    const id = queue.shift()!;
    settled.add(id);
    topo.push(id);
    for (const e of outgoing.get(id) ?? []) {
      level.set(e.target, Math.max(level.get(e.target) ?? 0, (level.get(id) ?? 0) + 1));
      incoming.set(e.target, (incoming.get(e.target) ?? 0) - 1);
      if ((incoming.get(e.target) ?? 0) === 0) queue.push(e.target);
    }
  }
  for (const n of nodes) {
    if (settled.has(n.id)) continue;
    const maxPrev = edges
      .filter((e) => e.target === n.id && settled.has(e.source))
      .reduce((max, e) => Math.max(max, level.get(e.source) ?? 0), 0);
    level.set(n.id, maxPrev + 1);
    settled.add(n.id);
    topo.push(n.id);
  }

  // 沿拓扑顺序传播分支归属：true=-1（左），false=+1（右），多来源汇合=0（中）
  const tags = new Map<string, Set<number>>();
  for (const id of topo) {
    const sources = edges.filter((e) => e.target === id && byId.has(e.source));
    const nextTags = new Set<number>();
    if (sources.length === 0) {
      nextTags.add(0);
    } else {
      for (const e of sources) {
        const parentTags = tags.get(e.source) ?? new Set([0]);
        const sourceNode = byId.get(e.source)!;
        const isBranch = String((sourceNode.data as Record<string, unknown>)?.nodeType ?? '') === 'condition';
        if (isBranch && e.sourceHandle === 'true') nextTags.add(-1);
        else if (isBranch && e.sourceHandle === 'false') nextTags.add(1);
        else for (const t of parentTags) nextTags.add(t);
      }
    }
    tags.set(id, nextTags);
  }

  const laneOf = (id: string): number => {
    const t = tags.get(id) ?? new Set([0]);
    return t.size === 1 ? [...t][0] : 0;
  };

  const positions = new Map<string, { x: number; y: number }>();
  for (const n of nodes) {
    const lane = String((n.data as Record<string, unknown>)?.nodeType ?? '') === 'end' ? 0 : laneOf(n.id);
    positions.set(n.id, {
      x: CENTER_X + lane * LANE_GAP - NODE_WIDTH / 2,
      y: START_Y + (level.get(n.id) ?? 0) * ROW_GAP,
    });
  }
  return nodes.map((n) => ({ ...n, position: positions.get(n.id) ?? n.position }));
}
