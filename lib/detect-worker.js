/**
 * 数据集识别的 worker 线程入口。
 *
 * detectDataset 是同步的重 I/O（大目录要 readdir / stat / 读文本，可能要几十秒）。
 * 以前它在主线程上跑，会卡住整个插件的 HTTP 服务（/api/state、/api/ping 都无响应）。
 * 现在放到独立线程里执行，主线程只负责收发消息，页面和轮询不受影响。
 */
import { parentPort, workerData } from 'node:worker_threads'
import { detectDataset } from './scan.js'

try {
  const data = workerData || {}
  const det = detectDataset(data.dir, { mode: data.mode, maxTotalBytes: data.maxTotalBytes })
  parentPort.postMessage({ ok: true, det })
} catch (e) {
  parentPort.postMessage({ ok: false, error: String(e?.message ?? e) })
}
