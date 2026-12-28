import type {RecordingLog, RecordingStep} from '../types/api';

/** 合并连续同控件的 fill 步骤，以及同一位置手误连点的重复 click，避免 AI 生成多余节点 */
export function mergeFillSteps(steps: RecordingStep[]): RecordingStep[] {
  const result: RecordingStep[] = [];
  for (const step of steps) {
    const last = result[result.length - 1];
    if (
      step.type === 'fill' &&
      last?.type === 'fill' &&
      last.selector === step.selector &&
      last.selectorType === step.selectorType
    ) {
      result[result.length - 1] = { ...last, ...step, index: last.index, ts: step.ts || last.ts };
      continue;
    }
    if (
      step.type === 'click' &&
      last?.type === 'click' &&
      last.selector === step.selector &&
      last.selectorType === step.selectorType &&
      Math.abs((step.ts || last.ts) - last.ts) < 2000
    ) {
      result[result.length - 1] = { ...last, ts: step.ts || last.ts };
      continue;
    }
    result.push({ ...step });
  }
  return result.map((s, i) => ({ ...s, index: i + 1 }));
}

export function mergeRecordingLog(log: RecordingLog): RecordingLog {
  return { ...log, steps: mergeFillSteps(log.steps) };
}
