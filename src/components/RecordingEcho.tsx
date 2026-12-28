import {useEffect, useRef} from 'react';
import {Terminal} from 'lucide-react';
import type {RecordingStep} from '../types/api';

const HEADER_LINES = [
  "import { test, expect } from '@playwright/test';",
  '',
  "test('录制流程', async ({ page }) => {",
];

function jsString(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;
}

function formatStepCode(step: RecordingStep): string {
  const target =
    step.role && step.label
      ? `page.getByRole(${jsString(step.role)}, { name: ${jsString(step.label)} })`
      : step.selectorType === 'xpath'
        ? `page.locator('xpath=${(step.selector ?? '').replace(/'/g, "\\'")}')`
        : `page.locator(${jsString(step.selector ?? '')})`;
  switch (step.type) {
    case 'navigate':
      return `await page.goto(${jsString(step.url ?? '')});`;
    case 'click':
      return `await ${target}.click();`;
    case 'fill':
      return `await ${target}.fill(${jsString(step.isPassword ? '{{PASSWORD}}' : (step.value ?? '').slice(0, 40))});`;
    case 'select':
      return `await ${target}.selectOption(${jsString(step.value ?? '')});`;
    case 'press':
      return `await page.keyboard.press(${jsString(step.key ?? 'Enter')});`;
    default:
      return `// ${step.type}`;
  }
}

export function RecordingEcho({
  steps,
  variant = 'overlay',
}: {
  steps: RecordingStep[];
  variant?: 'overlay' | 'window';
}) {
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [steps.length]);

  const renderLine = (line: string, no: number, highlight = false) => (
    <div
      key={no}
      className={`flex whitespace-pre ${highlight ? 'text-slate-800' : 'text-slate-500'}`}
    >
      <span className="mr-3 w-6 shrink-0 select-none text-right text-slate-300">{no}</span>
      <span className="truncate">{line}</span>
    </div>
  );

  return (
    <div
      className={
        variant === 'window'
          ? 'flex h-full w-full flex-col bg-white'
          : 'absolute bottom-4 right-4 top-4 z-20 flex w-[420px] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white/95 shadow-2xl backdrop-blur'
      }
    >
      <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 animate-pulse rounded-full bg-rose-500" />
          <span className="text-xs font-semibold text-slate-800">录制操作回显</span>
          <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] text-rose-600">{steps.length} 步</span>
        </div>
        <Terminal className="h-3.5 w-3.5 text-slate-400" />
      </div>
      <div className="flex-1 overflow-auto bg-[#fbfcfd] px-2.5 py-2 font-mono text-[11px] leading-5">
        {HEADER_LINES.map((line, i) => renderLine(line, i + 1))}
        {steps.map((step, i) => renderLine(formatStepCode(step), HEADER_LINES.length + i + 1, true))}
        {renderLine('});', HEADER_LINES.length + steps.length + 1)}
        <div ref={bottomRef} />
      </div>
      <div className="border-t border-slate-200 bg-slate-50 px-3.5 py-2 text-[10px] text-slate-400">
        密码与敏感参数已自动脱敏；停止录制后日志将填入 AI 对话
      </div>
    </div>
  );
}
