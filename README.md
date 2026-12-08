English | [简体中文](./README.zh-CN.md)

# AI Tool Lab — Playable Demos

Live Gallery: **https://aaronxue0027-glitch.github.io/ai-demos/**  
Chinese Page: **https://aaronxue0027-glitch.github.io/ai-demos/zh/**

A growing collection of playable browser demos produced while hands-on testing AI tools and agent frameworks. Every demo is pure static assets and runs directly in the browser.

## Demos

- **[Context Window Survival](https://aaronxue0027-glitch.github.io/ai-demos/context-window-survival/?lang=en)** ([中文版](https://aaronxue0027-glitch.github.io/ai-demos/context-window-survival/?lang=zh-CN)) — built with `HKUDS/Game-Anything` (`2026-12-08`): Pilot an on-call AI coding agent to diagnose, patch, and unit-test 5 production bugs before your token budget drains or context hits 100% and hallucinates.

## Adding the Next Demo

1. Put the static build folder (e.g. `my-next-demo/` plus `my-next-demo/cover.png`) at the repository root.
2. Append an entry to [`demos.json`](./demos.json), then commit and push to `main` to trigger GitHub Pages deployment:

```sh
git add .
git commit -m "feat: add my-next-demo"
git push
```
