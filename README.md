# 三棋（Sanqi）

中国民间传统棋类游戏 **三棋**（又称成三直棋）网页版。纯原生 HTML / CSS / JavaScript 构建，零构建依赖，支持直接本地打开或一键部署至 GitHub Pages。

## 游戏特色

- **传统木质棋盘与黑白云子**：大、中、小三口叠套的 24 位木质棋盘（含四角对角线与四边中点连线，共 20 条成三直线），立体黑白围棋子质感与 Web Audio 合成落子音效。
- **完整两阶段规则**：
  - **第一阶段（摆棋阶段）**：黑方先手轮流摆子；连成三子一线可吃掉对方任意一颗活子（双三可吃两子）；被吃的棋子先打朱红标记占位于棋盘且不参与成三；24 位摆满后清除所有标记死子（若无人吃子则判和）。
  - **第二阶段（走棋阶段）**：**后手（白方）先走棋**；每次沿线走一步到相邻空位（无飞子）；走成三子一线即立刻吃掉对方任意一子；任一方剩余棋子低于 3 颗或无路可走即判负（连续 30 回合无吃子判和）。
- **人机对战 AI 与双人同屏**：
  - 支持 **人机对战**（可选执黑先摆 / 执白后摆；内置入门、进阶、大师三档 Alpha-Beta 搜索 AI）与 **本地双人对战**。
  - 支持悔棋、对局步骤记录、成三高亮、吃子提示与规则弹窗。

## 快速开始

### 直接打开

双击或用浏览器打开仓库根目录下的 `index.html` 即可开始对弈。

### 本地启动静态服务

```bash
python3 -m http.server 8080
```

随后在浏览器访问 `http://localhost:8080`。

### 部署到 GitHub Pages

1. 打开仓库 **Settings → Pages**。
2. 在 **Build and deployment** 中选择 **Deploy from a branch**。
3. Branch 选择 `main`，目录选择 `/ (root)`，保存即可获得在线游玩链接。

## 目录结构

```text
sanqi/
├── index.html          # 网页入口与 SVG 棋盘结构
├── styles.css          # 原木宣纸主题样式与响应式布局
├── src/
│   ├── engine.js       # 核心规则引擎（24 位几何、成三检测、两阶段流转与胜负判定）
│   ├── ai.js           # 人机 AI（Alpha-Beta 剪枝与阶段启发式评估）
│   ├── sound.js        # Web Audio API 落子与成三音效合成
│   └── app.js          # 前端交互、动画与状态管理
├── scripts/
│   └── benchmark.mjs   # AI 自对弈胜率统计脚本
└── tests/
    ├── engine.test.mjs # 核心规则单元测试
    └── ai.test.mjs     # AI 战术与完整对局测试
```

## 运行测试与胜率统计

需要 Node.js 18+：

```bash
# 运行规则与 AI 单元测试
node --test tests/*.test.mjs

# 运行 AI 自对弈胜率统计（可调整局数与难度 easy / medium / hard）
node scripts/benchmark.mjs --games 40 --difficulty hard
```
