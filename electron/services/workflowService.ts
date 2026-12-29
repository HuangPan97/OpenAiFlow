import {randomUUID} from 'node:crypto';
import {db} from '../context.js';
import {
  ChatMessage,
  type ChatRole,
  EnvironmentVariable,
  Setting,
  Workflow,
  WorkflowConnection,
  WorkflowNode,
} from '../db/entities.js';

export interface FlowNode {
  id: string;
  type: string;
  position: { x: number; y: number };
  data: Record<string, unknown>;
}

export interface FlowEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  label?: string;
}

export interface WorkflowDetail {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  nodes: FlowNode[];
  edges: FlowEdge[];
  messages: ChatMessageView[];
}

export interface ChatMessageView {
  id: string;
  role: ChatRole;
  content: string;
  recordingJson: string | null;
  createdAt: string;
}

const ID_SCOPE_SEP = '::';

/** 节点/连线主键在数据库中全局唯一，按流程加前缀避免不同流程的 n1/n2 互相覆盖 */
function scopeId(workflowId: string, id: string): string {
  const prefix = `${workflowId}${ID_SCOPE_SEP}`;
  return id.startsWith(prefix) ? id : `${prefix}${id}`;
}

function unscopeId(workflowId: string, id: string): string {
  const prefix = `${workflowId}${ID_SCOPE_SEP}`;
  return id.startsWith(prefix) ? id.slice(prefix.length) : id;
}

function toFlowNode(row: WorkflowNode): FlowNode {
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(row.dataJson);
  } catch {
    data = {};
  }
  return {
    id: unscopeId(row.workflowId, row.id),
    type: row.type,
    position: { x: row.positionX, y: row.positionY },
    data: { label: row.label, ...data },
  };
}

function toFlowEdge(row: WorkflowConnection): FlowEdge {
  return {
    id: unscopeId(row.workflowId, row.id),
    source: unscopeId(row.workflowId, row.source),
    target: unscopeId(row.workflowId, row.target),
    sourceHandle: row.sourceHandle,
    targetHandle: row.targetHandle,
  };
}

function toMessageView(row: ChatMessage): ChatMessageView {
  return {
    id: row.id,
    role: row.role,
    content: row.content,
    recordingJson: row.recordingJson,
    createdAt: row.createdAt.toISOString(),
  };
}

async function nextTopSortOrder(): Promise<number> {
  const row = await db()
    .getRepository(Workflow)
    .createQueryBuilder('w')
    .select('MIN(w.sortOrder)', 'min')
    .getRawOne<{ min: number | null }>();
  return (row?.min ?? 0) - 1;
}

export async function listWorkflows(): Promise<
  Array<{ id: string; name: string; description: string; nodeCount: number; updatedAt: string }>
> {
  const workflows = await db().getRepository(Workflow).find({ order: { sortOrder: 'ASC', createdAt: 'DESC' } });
  const nodeRepo = db().getRepository(WorkflowNode);
  return Promise.all(
    workflows.map(async (w) => ({
      id: w.id,
      name: w.name,
      description: w.description,
      nodeCount: await nodeRepo.countBy({ workflowId: w.id }),
      updatedAt: w.updatedAt.toISOString(),
    })),
  );
}

export async function createWorkflow(name = '未命名流程', description = ''): Promise<WorkflowDetail> {
  const id = randomUUID();
  await db().getRepository(Workflow).save({
    id,
    name: name.trim() || '未命名流程',
    description: description.trim(),
    sortOrder: await nextTopSortOrder(),
  });
  await saveFlow(id, [
    {
      id: 'n1',
      type: 'start',
      position: { x: 140, y: 80 },
      data: { label: '开始' },
    },
  ], []);
  return getWorkflowDetail(id);
}

export async function getWorkflowDetail(id: string): Promise<WorkflowDetail> {
  const workflow = await db().getRepository(Workflow).findOneBy({ id });
  if (!workflow) throw new Error('流程不存在');
  const [nodes, edges, messages] = await Promise.all([
    db().getRepository(WorkflowNode).find({ where: { workflowId: id }, order: { createdAt: 'ASC' } }),
    db().getRepository(WorkflowConnection).find({ where: { workflowId: id }, order: { createdAt: 'ASC' } }),
    db().getRepository(ChatMessage).find({ where: { workflowId: id }, order: { createdAt: 'ASC' } }),
  ]);
  return {
    id: workflow.id,
    name: workflow.name,
    description: workflow.description,
    createdAt: workflow.createdAt.toISOString(),
    updatedAt: workflow.updatedAt.toISOString(),
    nodes: nodes.map(toFlowNode),
    edges: edges.map(toFlowEdge),
    messages: messages.map(toMessageView),
  };
}

export async function saveFlow(
  workflowId: string,
  nodes: FlowNode[],
  edges: FlowEdge[],
): Promise<void> {
  const workflowRepo = db().getRepository(Workflow);
  const workflow = await workflowRepo.findOneBy({ id: workflowId });
  if (!workflow) throw new Error('流程不存在');

  await db().transaction(async (manager) => {
    await manager.delete(WorkflowConnection, { workflowId });
    await manager.delete(WorkflowNode, { workflowId });

    const nodeRepo = manager.getRepository(WorkflowNode);
    for (const n of nodes) {
      const { label, ...rest } = n.data ?? {};
      await nodeRepo.save(
        nodeRepo.create({
          id: scopeId(workflowId, n.id || randomUUID()),
          workflowId,
          type: n.type || 'browserAction',
          label: String(label ?? n.data?.label ?? n.type ?? '节点'),
          positionX: Number(n.position?.x ?? 0),
          positionY: Number(n.position?.y ?? 0),
          dataJson: JSON.stringify(rest),
        }),
      );
    }

    const edgeRepo = manager.getRepository(WorkflowConnection);
    for (const e of edges) {
      await edgeRepo.save(
        edgeRepo.create({
          id: scopeId(workflowId, e.id || randomUUID()),
          workflowId,
          source: scopeId(workflowId, e.source),
          target: scopeId(workflowId, e.target),
          sourceHandle: e.sourceHandle ?? null,
          targetHandle: e.targetHandle ?? null,
        }),
      );
    }
    workflow.updatedAt = new Date();
    await manager.save(Workflow, workflow);
  });
}

/** 合并沿连线相邻且定位信息完全相同的重复 click 节点（手误连点兜底） */
export function dedupeConsecutiveClickNodes(
  nodes: FlowNode[],
  edges: FlowEdge[],
): { nodes: FlowNode[]; edges: FlowEdge[] } {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const outgoing = new Map<string, FlowEdge[]>();
  for (const e of edges) {
    if (!byId.has(e.source) || !byId.has(e.target)) continue;
    if (!outgoing.has(e.source)) outgoing.set(e.source, []);
    outgoing.get(e.source)!.push(e);
  }
  const identityOf = (n: FlowNode): string => {
    const d = n.data ?? {};
    return JSON.stringify([
      d.action, d.selector ?? '', d.selectorType ?? '', d.role ?? '', d.ariaName ?? '', d.name ?? '',
    ]);
  };
  const isSameClick = (a: FlowNode, b: FlowNode): boolean =>
    a.type === 'browserAction' && b.type === 'browserAction' &&
    String(a.data?.action ?? '') === 'click' && String(b.data?.action ?? '') === 'click' &&
    identityOf(a) === identityOf(b);

  const removed = new Set<string>();
  const redirect = new Map<string, string>();
  const resolve = (id: string): string => {
    let cur = id;
    while (redirect.has(cur)) cur = redirect.get(cur)!;
    return cur;
  };
  const visited = new Set<string>();
  const walk = (start: string) => {
    const root = resolve(start);
    if (visited.has(root)) return;
    visited.add(root);
    let pointer = root;
    const seen = new Set<string>();
    while (pointer && !seen.has(pointer)) {
      seen.add(pointer);
      const outs = outgoing.get(pointer) ?? [];
      if (outs.length !== 1) {
        for (const e of outs) walk(resolve(e.target));
        break;
      }
      const next = resolve(outs[0].target);
      const a = byId.get(root);
      const b = byId.get(next);
      if (a && b && next !== root && !removed.has(next) && isSameClick(a, b)) {
        removed.add(next);
        redirect.set(next, root);
        pointer = next;
        continue;
      }
      walk(next);
      break;
    }
  };
  for (const n of nodes) walk(n.id);

  const finalEdges = edges
    .map((e) => ({ ...e, source: resolve(e.source), target: resolve(e.target) }))
    .filter((e) => !removed.has(e.source) && e.source !== e.target && byId.has(e.source) && byId.has(e.target));
  const seen = new Set<string>();
  return {
    nodes: nodes.filter((n) => !removed.has(n.id)),
    edges: finalEdges.filter((e) => {
      const key = `${e.source}->${e.target}:${e.sourceHandle ?? ''}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }),
  };
}

const CENTER_X = 260;
const NODE_WIDTH = 240;
const ROW_GAP = 160;
const LANE_GAP = 300;
const START_Y = 80;

/** 与 src/utils/layout.ts:layoutNodesVertically 保持一致的竖向分层 + 分支泳道布局 */
export function layoutFlowVertically(nodes: FlowNode[], edges: FlowEdge[]): FlowNode[] {
  if (nodes.length === 0) return nodes;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const incoming = new Map<string, number>(nodes.map((n) => [n.id, 0]));
  const outgoing = new Map<string, FlowEdge[]>(nodes.map((n) => [n.id, []]));

  for (const e of edges) {
    if (!byId.has(e.source) || !byId.has(e.target)) continue;
    outgoing.get(e.source)!.push(e);
    incoming.set(e.target, (incoming.get(e.target) ?? 0) + 1);
  }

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

  const tags = new Map<string, Set<number>>();
  for (const id of topo) {
    const sources = edges.filter((e) => e.target === id && byId.has(e.source));
    const nextTags = new Set<number>();
    if (sources.length === 0) {
      nextTags.add(0);
    } else {
      for (const e of sources) {
        const parentTags = tags.get(e.source) ?? new Set([0]);
        const isBranch = byId.get(e.source)!.type === 'condition';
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

  return nodes.map((n) => {
    const lane = n.type === 'end' ? 0 : laneOf(n.id);
    return {
      ...n,
      position: {
        x: CENTER_X + lane * LANE_GAP - NODE_WIDTH / 2,
        y: START_Y + (level.get(n.id) ?? 0) * ROW_GAP,
      },
    };
  });
}

export interface ExportedFlow {
  version: number;
  name: string;
  description: string;
  nodes: FlowNode[];
  edges: FlowEdge[];
}

/** 复制流程时重新生成节点 ID 并重映射连线，避免与源流程主键冲突 */
function remapFlowIds(nodes: FlowNode[], edges: FlowEdge[]): { nodes: FlowNode[]; edges: FlowEdge[] } {
  const idMap = new Map<string, string>();
  const mappedNodes = nodes.map((n) => {
    const newId = randomUUID();
    idMap.set(n.id, newId);
    return { ...n, id: newId };
  });
  const mappedEdges = edges
    .filter((e) => idMap.has(e.source) && idMap.has(e.target))
    .map((e) => ({
      ...e,
      id: randomUUID(),
      source: idMap.get(e.source)!,
      target: idMap.get(e.target)!,
    }));
  return { nodes: mappedNodes, edges: mappedEdges };
}

export async function duplicateWorkflow(id: string, name: string): Promise<WorkflowDetail> {
  const source = await getWorkflowDetail(id);
  const newId = randomUUID();
  await db().getRepository(Workflow).save({
    id: newId,
    name: name.trim() || `${source.name}（副本）`,
    description: source.description,
    sortOrder: await nextTopSortOrder(),
  });
  const { nodes, edges } = remapFlowIds(source.nodes, source.edges);
  await saveFlow(newId, nodes, edges);
  return getWorkflowDetail(newId);
}

export async function importWorkflow(name: string, flow: ExportedFlow): Promise<WorkflowDetail> {
  if (!Array.isArray(flow?.nodes)) throw new Error('导入文件缺少 nodes 字段');
  const newId = randomUUID();
  await db().getRepository(Workflow).save({
    id: newId,
    name: name.trim() || flow.name || '导入的流程',
    description: typeof flow.description === 'string' ? flow.description : '',
    sortOrder: await nextTopSortOrder(),
  });
  const { nodes, edges } = remapFlowIds(flow.nodes, Array.isArray(flow.edges) ? flow.edges : []);
  await saveFlow(newId, nodes, edges);
  return getWorkflowDetail(newId);
}

export async function reorderWorkflows(ids: string[]): Promise<void> {
  await db().transaction(async (manager) => {
    const repo = manager.getRepository(Workflow);
    for (let i = 0; i < ids.length; i += 1) {
      await repo.update({ id: ids[i] }, { sortOrder: i });
    }
  });
}

export async function renameWorkflow(id: string, name: string): Promise<void> {
  const repo = db().getRepository(Workflow);
  const row = await repo.findOneBy({ id });
  if (!row) throw new Error('流程不存在');
  row.name = name.trim() || row.name;
  await repo.save(row);
}

/** SQLite 外键默认不强制级联，显式在事务内清理流程的全部关联数据 */
export async function deleteWorkflow(id: string): Promise<void> {
  await db().transaction(async (manager) => {
    await manager.delete(WorkflowConnection, { workflowId: id });
    await manager.delete(WorkflowNode, { workflowId: id });
    await manager.delete(ChatMessage, { workflowId: id });
    await manager.delete(EnvironmentVariable, { workflowId: id });
    await manager.delete(Setting, { key: `executionBindings:${id}` });
    await manager.delete(Workflow, { id });
  });
}

export async function appendChatMessage(
  workflowId: string,
  role: ChatRole,
  content: string,
  recordingJson?: string | null,
): Promise<ChatMessageView> {
  const repo = db().getRepository(ChatMessage);
  const row = await repo.save(
    repo.create({
      id: randomUUID(),
      workflowId,
      role,
      content,
      recordingJson: recordingJson ?? null,
    }),
  );
  return toMessageView(row);
}

export async function clearChatMessages(workflowId: string): Promise<void> {
  await db().getRepository(ChatMessage).delete({ workflowId });
}
