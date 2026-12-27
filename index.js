/**
 * DSH 路 dsh-golden-courtyard-forge / index.js
 * 黄金庭院工坊 —— Host 端入口。
 *
 * 仅做转发：真正的实现位于 lib/engine.js（服务端引擎 + DSH 路由 + 工具）、
 * lib/pro.js（移植自《角色资料提炼工作台_Pro.html》的清洗/解析/分块/提示词）、
 * lib/scan.js（数据集「已整理 / 未整理」识别与自动整理）、lib/llm.js（模型目录与调用）、
 * lib/util.js（通用工具）。
 */
export { name, inject, apply, createEngine } from './lib/engine.js'
