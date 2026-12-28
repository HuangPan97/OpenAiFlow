import {createRoot} from 'react-dom/client';
import App from './App';
import {RecordingEchoWindow} from './components/RecordingEchoWindow';
import './index.css';

const isEchoWindow = new URLSearchParams(window.location.search).get('echo') === '1';

if (window.aiflow?.onDebugLog) {
  window.aiflow.onDebugLog(({ tag, text }) => console.log(`[AiFlow][${tag}]\n${text}`));
}

createRoot(document.getElementById('root')!).render(
  window.aiflow ? (
    isEchoWindow ? <RecordingEchoWindow /> : <App />
  ) : (
    <div className="flex h-full items-center justify-center bg-slate-950 p-8 text-center text-sm text-slate-300">
      AiFlow 依赖 Electron preload 注入的本地 IPC 能力，请在 npm run dev 启动的 Electron 桌面窗口中使用，
      不要直接用浏览器访问 5173 端口。
    </div>
  ),
);
