# AI 自动答题助手

智能浏览器答题插件，自动识别网页题目并通过 AI 大模型获取答案并填入。

## 功能

- **题目识别** — 自动识别单选、多选、填空、选词填空
- **AI 答题** — 调用 AI 大模型分析题目并填入答案
- **API 直取** — U 校园等平台支持从服务端 API 直接获取正解（准确率 100%）
- **站点模板** — 预设常见平台的 DOM 结构，秒级完成题目识别
- **自定义模型** — 兼容所有 OpenAI 格式的 API 服务
- **题库缓存** — 已答题目自动缓存，复用无需重复请求
- **题型覆盖** — 填空（含无 `type` 的 `input` 与 `contenteditable`）、单选、多选、选词填空、下拉选择，以及拖动配对题
- **填入稳定** — 过滤隐藏空位与 Directions/Instructions 说明容器，写入后回读校验，避免「答案整体错位一格」与「多选点了两次又被取消」

## 支持的平台

| 平台 | 策略 | 准确率 |
|------|------|--------|
| U校园 (Unipus) | API 直取 + 模板扫描 | ~100% |
| 问卷星 (WJX) | 模板扫描 + AI | 高 |
| 腾讯问卷 | 模板扫描 + AI | 高 |
| WE Learn | 课程资源 HTML 解析（依课程格式） | 不保证覆盖所有课程 |
| 其他站点 | AI 分析 | 依赖模型 |

## 下载与安装

### 获取源码

```bash
git clone https://github.com/yuanarcsin/unipus_auto.git
```

### 加载扩展

**Edge 浏览器：**

1. 地址栏打开 `edge://extensions/`
2. 开启左下角「开发人员模式」
3. 点击「加载解压缩的扩展」
4. 选择 `AutoUnipus/extension/` 文件夹

**Chrome 浏览器：**

1. 地址栏打开 `chrome://extensions/`
2. 开启右上角「开发者模式」
3. 点击「加载已解压的扩展程序」
4. 选择 `AutoUnipus/extension/` 文件夹

### 验证安装

扩展图标出现在工具栏即安装成功。打开 U 校园练习页，点击扩展图标打开面板。

## 使用方法

### 首次配置

1. 点击工具栏扩展图标打开面板
2. 在「API 设置」中填入 API Base URL 和 Key
3. 点击「保存」

### 自动答题流程

1. 打开 U 校园练习页面
2. 点击扩展图标 → 点击「扫描题目」
3. 确认扫描到的题目数量
4. 点击「开始答题」

### U 校园快速路径（推荐）

对于 U 校园页面，扩展自动从服务端 API 获取正解，无需 AI 调用：

1. 页面加载后，扩展自动检测 U 校园页面
2. 从 URL 提取课程和任务 ID
3. 调用 `/course/api/v3/answer/...` 接口获取加密答案
4. AES-128-ECB 解密后填入页面

### WE Learn 课程资源

在 WE Learn 具体练习页点击面板的「自动答题」。扩展优先在课程 iframe 中读取同源资源；若课程资源明确包含答案标记，会解析并填入对应客观题，但不会自动提交。

带 `et-reveal` 的参考文本题不一定需要录音：扩展按题目配对参考表达，提取问题并可调用 DeepSeek 生成可照读的英语示例。`et-follow-me` 直接展示跟读原文，`et-talk` 展示 A/B 对话稿。参考文本与 AI 示例都不是固定评分答案；这些题不会被自动填答、录音或提交。若同页还有带 key 的客观题，仍按原有逻辑处理。

在「AI 模型管理」编辑内置 DeepSeek 配置，填写自己的 API Key。默认使用 `https://api.deepseek.com` 和 `deepseek-flash`，通过 Chat Completions 的 JSON 输出生成示例；未配置密钥时仍会展示题目和课程参考文本。不要把浏览器 Cookie 当成 DeepSeek API Key。

若提示「课程数据未包含可解析的正解」，说明该课程的资源路径或响应格式需要重新核对。请导出该练习页的浏览器 Network HAR，并先删除 Cookie、Authorization、账号、姓名等敏感信息；不要把原始登录 Cookie 写入扩展、仓库或公开 issue。

## 配置说明

### AI 模型设置

兼容所有 OpenAI 格式的 API：

| 字段 | 说明 |
|------|------|
| API Base URL | API 服务地址，如 `https://api.openai.com/v1` |
| API Key | 调用密钥 |
| 模型名 | 如 `gpt-4o`；官方 DeepSeek 默认使用 `deepseek-flash` |

### 站点模板

模板位于 `templates/` 目录，每个 JSON 文件定义一个站点：

- `unipus.json` — U 校园
- `wjx.json` — 问卷星
- `tencent.json` — 腾讯问卷
- `welearn.json` — WE Learn

## 支持的文件结构

```
extension/
├── manifest.json       # 扩展配置 (MV3)
├── background.js       # Service Worker — AI 调用、代理请求
├── content.js          # 内容脚本 — 题目扫描、答案填入
├── content.css         # 注入样式
├── popup.html          # 控制面板
├── popup.js            # 面板逻辑
├── modules/
│   ├── bank.js         # 题库存储
│   ├── scanner-enhanced.js  # 增强扫描器
│   ├── site-matcher.js # URL 站点匹配
│   ├── template-manager.js  # 模板管理
│   ├── unipus-api.js   # U校园 AES/JWT 客户端
│   └── welearn-api.js  # WE Learn 数据 HTML 解析
├── templates/
│   ├── unipus.json
│   ├── wjx.json
│   ├── tencent.json
│   └── welearn.json
└── icons/
```

## 开发与测试

扩展逻辑用 Node 自带的测试运行器做回归，浏览器 DOM 由 jsdom 模拟，不需要真的打开浏览器：

```bash
npm install   # 只安装开发依赖（jsdom）
npm test      # 运行 tests/ 下的全部用例
```

- `tests/unipus.test.mjs` — U校园：模板选择器是否合法、扫描器是否跳过隐藏容器与 Directions 说明容器、填空空位是否按 DOM 顺序收集且不混入隐藏 `input` / 笔记搜索框、多选答案拆分与「每个选项只点一次」、单选按选项文本兜底、配对题是否只处理本题容器。
- `tests/welearn.test.mjs` — WE Learn：模板匹配、后台代理、参考文本题不自动填答。

页面侧的最小 DOM 夹具写在测试文件里。`content.js` 末尾的 `window.__aiAnswerInternals` 只给测试用，内容脚本运行在隔离世界，页面本身取不到它。

## 常见问题

### 扫描不到题目？
可能是站 DOM 结构与模板不匹配。尝试刷新页面，或等待自动 AI 分析兜底。

### 答案不正确？
U 校园 API 直取的答案准确率 100%；AI 模式下的答案依赖模型质量。

### 扩展图标不显示？
确认扩展已启用。部分页面（如 `chrome://` 开头的页面）扩展无法运行。

## 许可

本项目基于 [AI-ANSWER-ASSISTANT](https://github.com/rehuan/AI-ANSWER-ASSISTANT) 和 [AutoUnipus](https://github.com/CXRunfree/AutoUnipus) 改造。

[GPL-3.0 License](./LICENSE)

> 仅供学习研究，不得用于非法用途。
