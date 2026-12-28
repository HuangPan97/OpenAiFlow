import {useCallback, useEffect} from 'react';
import {
    Background,
    BackgroundVariant,
    Controls,
    type Edge,
    MiniMap,
    type Node,
    type OnConnect,
    type OnEdgesChange,
    type OnNodesChange,
    ReactFlow,
    useReactFlow,
} from '@xyflow/react';
import {FlowNodeView} from './FlowNodeView';
import {NODE_DRAG_MIME} from './NodePalette';
import {NODE_COLORS, NODE_PRESETS, type NodePreset} from '../utils/flow';

const nodeTypes = { aiflow: FlowNodeView };

interface Props {
  nodes: Node[];
  edges: Edge[];
  onNodesChange: OnNodesChange;
  onEdgesChange: OnEdgesChange;
  onConnect: OnConnect;
  onAddNode: (preset: NodePreset, position: { x: number; y: number }) => void;
  onNodeClick?: (node: Node) => void;
  fitViewToken?: number;
}

export function FlowCanvas({
  nodes,
  edges,
  onNodesChange,
  onEdgesChange,
  onConnect,
  onAddNode,
  onNodeClick,
  fitViewToken,
}: Props) {
  const { screenToFlowPosition, fitView } = useReactFlow();

  useEffect(() => {
    if (!fitViewToken) return;
    const id = requestAnimationFrame(() => void fitView({ padding: 0.2, duration: 250 }));
    return () => cancelAnimationFrame(id);
  }, [fitViewToken, fitView]);

  const onDragOver = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  }, []);

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      const type =
        event.dataTransfer.getData(NODE_DRAG_MIME) || event.dataTransfer.getData('text/plain');
      const preset = NODE_PRESETS.find((p) => p.type === type);
      if (!preset) return;
      const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      onAddNode(preset, { x: position.x - 120, y: position.y - 36 });
    },
    [onAddNode, screenToFlowPosition],
  );

  return (
    <div className="h-full w-full">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onNodeClick={(_event, node) => onNodeClick?.(node)}
        onDrop={onDrop}
        onDragOver={onDragOver}
        nodeTypes={nodeTypes}
        fitView
        deleteKeyCode={['Backspace', 'Delete']}
        proOptions={{ hideAttribution: true }}
        connectionLineStyle={{ stroke: '#3b82f6', strokeWidth: 2 }}
        defaultEdgeOptions={{ type: 'smoothstep' }}
      >
        <Background variant={BackgroundVariant.Dots} gap={18} size={1} color="#d5d9e0" />
        <Controls />
        <MiniMap
          pannable
          zoomable
          nodeColor={(n) => NODE_COLORS[String((n.data as Record<string, unknown>)?.nodeType)] ?? '#3b82f6'}
          maskColor="rgba(241, 243, 246, 0.7)"
        />
      </ReactFlow>
    </div>
  );
}
