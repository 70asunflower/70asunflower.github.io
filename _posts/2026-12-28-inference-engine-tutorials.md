---
title: "推理引擎三部曲：一个请求，三种引擎"
author: Fu Qilin
categories: [Tutorial]
tags: [inference-engine, vllm, llamacpp, sglang, kv-cache]
date: 2026-12-28
description: "三份可交互的请求生命周期教程（vLLM、llama.cpp、SGLang）与一堂从零手写流式推理引擎的实操课。"
excerpt: "一个请求从 prompt 到流式回复要经过哪些层、被谁接走？这里把 vLLM、llama.cpp、SGLang 的请求链路做成可交互的时间线，并附一堂可以跟着写的微型引擎实操课。"
---
<!-- markdownlint-disable MD013 MD025 MD033 -->

一个请求从输入 prompt 到收到流式回复，要经过哪些层、被谁接走？这套交互式网页把 vLLM、llama.cpp、SGLang 三条请求链路做成可逐段查看的时间线，并附一堂从零写流式推理引擎的实操课。每页都可以独立打开，包含全景图、分段拆解、自测题和动手实验；建议使用桌面浏览器阅读。

## 页面入口

- **推理引擎三部曲（课程首页与第四课）**：汇总三份教程的五个共同问题对照、阅读路径和调度模拟器，并内置第四课「从零写一个能流式输出的推理引擎」——从一个单头注意力模型开始，逐步加上 KV Cache、组批、分页、前缀复用和流式输出，还能下载同一份单文件程序在本地用 Node 运行。

  [打开课程首页 →](/inference-engine-tutorial/)

- **vLLM 请求生命周期时间线**：跟着一个请求从 HTTP 接入、调度准入、Prefill、Decode 循环走到 SSE 输出，重点看 PagedAttention（分页 KV）、continuous batching、CUDA Graph 与双进程隔离。

  [打开 vLLM 时间线 →](/inference-engine-tutorial/vllm-request-timeline.html)

- **llama.cpp 请求生命周期时间线**：从 HTTP 线程、slot 分配到 prompt 处理、采样链和最终输出，讲清 GGUF、量化、mmap、层卸载、slot 复用与 context shift，适合从本地 CPU 推理入门。

  [打开 llama.cpp 时间线 →](/inference-engine-tutorial/llamacpp-request-timeline.html)

- **SGLang 请求生命周期时间线**：沿 Python 接入（可选 Rust 前端）、Radix 缓存、调度、backend 生成到 Router 的完整链路，拆解 RadixAttention、全局前缀树、overlap 调度、EAGLE 与 HiCache。

  [打开 SGLang 时间线 →](/inference-engine-tutorial/sglang-request-timeline.html)

> 页面为纯静态 HTML，无需服务器，也不加载外部脚本或样式；学习进度保存在浏览器本地，跨页同步情况视浏览器对本地存储的限制而定。