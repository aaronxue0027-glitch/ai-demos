[English](./README.md) | 简体中文

# AI 工具实战 Demo 合集

中文页面：**https://aaronxue0027-glitch.github.io/ai-demos/zh/**  
英文主页：**https://aaronxue0027-glitch.github.io/ai-demos/**

持续沉淀每次实测 AI 工具与 Agent 框架产出的可交互小作品，所有 Demo 均为纯静态资源，可直接在浏览器试玩。

## 当前收录

- **[上下文窗口生存 / Context Window Survival](https://aaronxue0027-glitch.github.io/ai-demos/context-window-survival/?lang=zh-CN)**（[English](https://aaronxue0027-glitch.github.io/ai-demos/context-window-survival/?lang=en)，`HKUDS/Game-Anything`，`2026-12-08`）：扮演值班 AI 编程智能体，在 Token 预算归零或上下文窗口达到 100% 幻觉崩溃前修复并测通 5 个线上 Bug。

## 如何新增下一个实战 Demo

1. 将新工具生成的纯静态构建目录放到仓库根目录（例如 `my-next-demo/`），并放一张封面图（如 `my-next-demo/cover.png`）。
2. 在 [`demos.json`](./demos.json) 中追加一条记录，然后提交并推送到 `main` 分支即可自动更新 GitHub Pages：

```sh
git add .
git commit -m "feat: add my-next-demo"
git push
```
