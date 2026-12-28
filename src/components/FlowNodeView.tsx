import {Handle, type NodeProps, Position} from '@xyflow/react';
import {NODE_COLORS} from '../utils/flow';

export function FlowNodeView({ data, selected }: NodeProps) {
  const d = (data ?? {}) as Record<string, unknown>;
  const nodeType = String(d.nodeType ?? 'browserAction');
  const color = NODE_COLORS[nodeType] ?? '#3b82f6';
  const label = String(d.label ?? nodeType);

  const fields: string[] = [];
  if (nodeType === 'wait') {
    fields.push(`等待 ${d.timeoutMs ?? 300}ms`);
  } else if (nodeType === 'condition') {
    fields.push(String(d.statement || (d.conditionType === 'expression' ? String(d.expression ?? '') : '登录态判断')));
  } else if (nodeType === 'browserAction') {
    if (typeof d.action === 'string') fields.push(d.action);
    if (typeof d.url === 'string' && d.url) fields.push(d.url.slice(0, 48));
    if (typeof d.role === 'string' && d.role) {
      fields.push(`getByRole('${d.role}'${d.ariaName ? `, '${String(d.ariaName).slice(0, 28)}'` : ''})`);
    }
    if (typeof d.selector === 'string' && d.selector) fields.push(d.selector.slice(0, 48));
    if (typeof d.value === 'string' && d.value) fields.push(d.value.slice(0, 48));
    if (typeof d.key === 'string' && d.key) fields.push(d.key);
  }

  return (
    <div
      className={`w-[240px] rounded-lg border bg-white shadow-sm transition ${
        selected ? 'border-blue-500 ring-2 ring-blue-500/20' : 'border-slate-200'
      }`}
    >
      {nodeType !== 'start' && (
        <Handle type="target" position={Position.Top} className="aiflow-handle" style={{ backgroundColor: color }} />
      )}
      <div
        className="flex items-center gap-2 rounded-t-lg border-b border-slate-100 px-3 py-2"
        style={{ backgroundColor: `${color}14` }}
      >
        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
        <span className="truncate text-xs font-semibold text-slate-800">{label}</span>
        <span className="ml-auto rounded bg-white/80 px-1.5 py-0.5 text-[10px] text-slate-500">
          {nodeType === 'browserAction' && typeof d.action === 'string' ? d.action : nodeType}
        </span>
      </div>
      {fields.length > 0 && (
        <div className="space-y-0.5 px-3 py-2 text-[11px] text-slate-500">
          {fields.map((f, i) => (
            <div key={i} className="truncate font-mono">
              {f}
            </div>
          ))}
        </div>
      )}
      {nodeType === 'condition' ? (
        <>
          <div className="flex items-center justify-between border-t border-slate-100 px-3 py-1 text-[10px] font-medium">
            <span className="text-emerald-600">true</span>
            <span className="text-rose-600">false</span>
          </div>
          <Handle
            id="true"
            type="source"
            position={Position.Bottom}
            style={{ left: '30%', backgroundColor: '#10b981' }}
            className="aiflow-handle"
          />
          <Handle
            id="false"
            type="source"
            position={Position.Bottom}
            style={{ left: '70%', backgroundColor: '#f43f5e' }}
            className="aiflow-handle"
          />
        </>
      ) : (
        nodeType !== 'end' && (
          <Handle type="source" position={Position.Bottom} className="aiflow-handle" style={{ backgroundColor: color }} />
        )
      )}
    </div>
  );
}
