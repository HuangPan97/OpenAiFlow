import {useEffect, useState} from 'react';
import type {RecordingStep} from '../types/api';
import {RecordingEcho} from './RecordingEcho';

/** 独立置顶回显窗口：录制时浮在 Playwright 浏览器之上，实时展示操作 */
export function RecordingEchoWindow() {
  const [steps, setSteps] = useState<RecordingStep[]>([]);

  useEffect(() => {
    document.title = 'AiFlow · 录制操作回显';
    return window.aiflow.onRecordingEvent((event) => {
      if (event.type === 'step') setSteps((prev) => [...prev, event.step]);
      if (event.type === 'state' && !event.recording) setSteps([]);
    });
  }, []);

  return <RecordingEcho steps={steps} variant="window" />;
}
