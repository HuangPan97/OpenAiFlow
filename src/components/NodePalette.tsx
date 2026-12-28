import {GripVertical, Plus} from 'lucide-react';
import {NODE_PRESETS, type NodePreset} from '../utils/flow';

export const NODE_DRAG_MIME = 'application/aiflow-node';

export function NodePalette({ onAddNode }: { onAddNode: (preset: NodePreset) => void }) {
  return (
    <div className="flex h-full flex-col bg-white">
      <div className="border-b border-slate-200 px-4 py-4">
        <h2 className="text-sm font-semibold text-slate-800">节点面板</h2>
        <p className="mt-1 text-[11px] text-slate-400">拖拽到画布，或点击 + 添加</p>
      </div>
      <div className="flex-1 space-y-2 overflow-y-auto p-3">
        {NODE_PRESETS.map((preset) => (
          <div
            key={preset.type}
            draggable
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData(NODE_DRAG_MIME, preset.type);
              e.dataTransfer.setData('text/plain', preset.type);
            }}
            className="group flex cursor-grab items-start gap-2 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 transition hover:border-blue-300 hover:bg-white hover:shadow-sm active:cursor-grabbing"
          >
            <GripVertical className="mt-0.5 h-4 w-4 shrink-0 text-slate-300 group-hover:text-slate-400" />
            <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: preset.color }} />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium text-slate-700">{preset.label}</div>
              <div className="mt-0.5 text-[10px] text-slate-400">{preset.description}</div>
            </div>
            <button
              type="button"
              onClick={() => onAddNode(preset)}
              title="添加到画布"
              className="rounded p-1 text-slate-400 opacity-0 transition hover:bg-slate-100 hover:text-slate-700 group-hover:opacity-100"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
