---
title: '芯片IP类型术语大合集'
author: Fu Qilin
categories: [数字IC]
tags: [chip-ip, soc, semiconductor, phy, serdes]
date: 2026-12-19
description: "芯片 IP 类型术语速查：按交付形态、数字 IP 与物理 IP 品类、功能领域、商业模式、主要供应商和概念辨析，系统梳理 SoC 设计里常见的 IP 术语。"
excerpt: "软核、固核、硬核，数字 IP、物理 IP，控制器、PHY、SerDes、基础 IP……把芯片设计里最容易混的 IP 术语一次对上号。"
---
<!-- markdownlint-disable MD013 MD025 MD033 -->

芯片 IP（Intellectual Property Core，知识产权核）是经过验证、可复用的电路功能模块，是 SoC 设计的基础积木。同一块 IP 可以从三个维度理解：**交付形态**（软核、固核、硬核；数字 IP、物理 IP）、**功能领域**（计算、存储、接口、互连、安全、模拟）和**来源与商业模式**（自研、外购、授权、开源）。

全文按「交付形态 → 数字 IP 品类 → 物理 IP 品类 → 功能领域速查 → 商业模式 → 主要供应商 → 概念辨析 → 核心记忆点」组织；同一 IP 可能同时出现在多个维度中。

## 一、按交付形态分类

先看 IP 以什么形式交付：软核、固核、硬核描述的是设计完成度；数字 IP、物理 IP 描述的是设计对象。

### 1.1 软核、固核与硬核

| 形态 | 交付物 | 工艺相关性 | 特点 |
| --- | --- | --- | --- |
| **软核（Soft IP）** | 可综合的 RTL 代码（Verilog、SystemVerilog、VHDL） | 与工艺无关 | 灵活、可配置、可跨工艺移植；PPA 取决于后续综合与后端实现 |
| **固核（Firm IP）** | 门级网表，可带布局与布图约束 | 与特定工艺系列相关 | 灵活性与可预测性的折中，时序表现优于软核 |
| **硬核（Hard IP）** | GDSII 版图或硬宏黑盒 | 绑定特定晶圆厂与制程 | 性能、功耗、面积可预测，集成即可用；不能跨工艺移植 |

### 1.2 数字 IP 与物理 IP

| 术语 | 解释 |
| --- | --- |
| **数字IP** | 以逻辑功能为核心，通常以软核（RTL）或固核（网表）交付；不直接依赖物理制造参数，可跨晶圆厂、跨制程移植，但需重新综合与验证 |
| **物理IP** | 以物理实现为核心，如接口 PHY、模拟/混合信号 IP、基础 IP；与晶圆厂 PDK 和制程强绑定，通常以硬核版图交付，一个制程一套 |

数字 IP 与物理 IP 按「设计对象」划分，软核、固核、硬核按「交付形态」划分，两组概念经常交叉：CPU 核属于数字 IP，可以软核交付，也可以预先做成硬核；DDR PHY 属于物理 IP，几乎只以硬核交付。

## 二、数字 IP 具体品类

| 术语 | 解释 |
| --- | --- |
| **CPU核** | 中央处理器核心，执行指令与控制流的核心运算单元，常见架构有 x86、Arm、RISC-V |
| **GPU核** | 图形处理器核心，用于图形渲染与通用并行计算（GPGPU） |
| **NPU** | 神经网络处理单元，面向 AI 推理加速为主，部分覆盖训练 |
| **FPU** | 浮点运算单元，执行 IEEE 754 浮点运算 |
| **DSP核** | 数字信号处理器，面向音频、通信基带、雷达等实时信号处理 |
| **ISP** | 图像信号处理器，完成降噪、去马赛克、白平衡、HDR 等相机图像处理 |
| **总线 / NoC** | 芯片内连接各模块的通信骨干；总线结构简单，NoC（片上网络）以网络化路由连接多核与多主设备，扩展性更好 |
| **PCIe控制器** | 管理 PCIe 协议的模块，连接 CPU 与 SSD、GPU、网卡等高速外设 |
| **CXL控制器** | 基于 PCIe 物理层的缓存一致性互连控制器，用于 CPU 与加速器、内存池互联 |
| **USB控制器** | 管理 USB 协议（USB 2.0、USB 3.x、USB4）的模块；Type-C 是接口形态，通常还需搭配 USB PD 控制器 |
| **低速接口控制器** | I2C、I3C、SPI、QSPI、UART 等低速外设接口控制器，用于连接传感器、EEPROM、PMIC 等 |
| **以太网MAC** | 以太网媒体访问控制器，负责数据链路层的帧封装、收发与流控 |
| **内存控制器** | 管理 DDR、LPDDR、HBM 内存的读写时序、刷新、ECC 与电源管理 |
| **SATA控制器** | 传统 SATA 存储接口控制器，在 PC 与数据中心中逐步被 PCIe/NVMe 取代 |
| **显示控制器** | 管理显示输出（DP、HDMI、eDP），处理扫描、图层合成、分辨率缩放 |
| **视频编解码器** | 硬件加速 H.264、H.265、AV1、VP9 等视频格式的编码与解码 |
| **音频DSP** | 音频处理单元，用于音频编解码、降噪与音效增强 |
| **加密引擎** | 硬件加速的加解密与哈希模块（AES、SHA、RSA/ECC、SM2/SM3/SM4 等） |
| **TRNG** | 真随机数生成器，为密钥生成和安全协议提供物理熵源 |
| **PUF** | 物理不可克隆函数，利用芯片制造偏差生成唯一密钥或指纹，用于身份认证与密钥派生 |
| **安全启动模块** | 以可信根（Root of Trust）为起点，逐级校验启动固件签名的硬件安全机制 |
| **调试与追踪单元** | JTAG/SWD、指令追踪、性能监测等调试与可观测性模块 |

## 三、物理 IP 具体品类

### 3.1 高速接口物理 IP

| 术语 | 解释 |
| --- | --- |
| **SerDes** | 高速串行/解串器，是 PCIe、以太网、CXL、SATA 等高速接口物理层的基础；112G/224G PAM4 为当前前沿 |
| **PCIe PHY** | PCIe 接口的物理层，负责并串转换、均衡、时钟数据恢复与信号驱动/接收 |
| **CXL PHY** | CXL 接口的物理层，通常与 PCIe PHY 复用或协同设计 |
| **USB PHY** | USB 接口的物理层，覆盖 USB 2.0、USB 3.x、USB4 等速率 |
| **以太网PHY** | 以太网接口的物理层，负责编码、调制与线路驱动 |
| **SATA PHY** | SATA 接口的物理层 |

### 3.2 内存接口物理 IP

| 术语 | 解释 |
| --- | --- |
| **DDR PHY** | DDR4、DDR5、LPDDR4/5/5X 等内存的物理层接口，负责训练、时序对齐与信号驱动 |
| **HBM PHY** | 高带宽内存（HBM2E、HBM3/3E、HBM4）的物理层接口，用于 AI 芯片、高端 GPU |
| **内存PHY** | 内存接口物理层的统称，通常与内存控制器配对使用 |

### 3.3 显示与摄像头接口物理 IP

| 术语 | 解释 |
| --- | --- |
| **HDMI PHY** | HDMI 显示接口的物理层 |
| **DP PHY** | DisplayPort 显示接口的物理层 |
| **eDP PHY** | 嵌入式 DisplayPort 物理层，用于笔记本与移动设备内部显示 |
| **MIPI D-PHY / C-PHY** | MIPI 标准的物理层，用于摄像头（CSI-2）与显示屏（DSI）连接 |

### 3.4 模拟与混合信号 IP

| 术语 | 解释 |
| --- | --- |
| **PLL** | 锁相环，用于时钟生成、倍频与相位对齐 |
| **DLL** | 延迟锁相环，用于 DDR 等接口的精细时序对齐 |
| **ADC** | 模数转换器，将模拟信号转换为数字信号 |
| **DAC** | 数模转换器，将数字信号转换为模拟信号 |
| **带隙基准（Bandgap）** | 提供与温度、电源电压基本无关的基准电压或电流，是模拟与电源模块的基础 |
| **LDO / PMU** | 低压差线性稳压器与电源管理单元，负责片上供电域管理与 DVFS |
| **电压/电流传感器** | 供电状态监测，配合 PMU 实现精确 DVFS |
| **温度传感器** | 芯片结温监测，用于热管理与动态降频 |
| **上电复位（POR）** | 上电时复位所有寄存器，保证逻辑从确定状态启动 |
| **内部振荡器（RC）** | 片上基础时钟源，用于启动和低功耗模式 |
| **晶体振荡器接口** | 外接高精度晶振的振荡器电路 |

### 3.5 基础 IP（Foundation IP）与 I/O

| 术语 | 解释 |
| --- | --- |
| **标准单元库** | 与工艺绑定的基础逻辑单元集合（反相器、触发器、多路选择器等），是数字后端布局布线的底料 |
| **存储器编译器（Memory Compiler）** | 按容量、位宽、端口数等参数生成 SRAM、ROM、寄存器文件等存储宏的版图与模型 |
| **I/O库** | 包含 GPIO、LVDS 等输入输出单元与 ESD 保护的物理库 |
| **GPIO单元** | 通用输入输出引脚电路，负责电平转换与驱动能力配置 |
| **ESD保护单元** | 静电放电保护电路，每个芯片引脚都需要 |
| **OTP / eFuse** | 一次性可编程存储器，用于工艺修调（trim）、配置与密钥存储 |

### 3.6 Chiplet 与封装互连

这一节的 IP 主要是 Die-to-Die 接口；TSV、微凸块、中介层本身是封装工艺或封装结构，不是可授权的 IP 品类，列在这里是为了建立完整概念。

| 术语 | 解释 |
| --- | --- |
| **Die-to-Die接口（D2D）** | 多芯片封装内的裸片间互连接口，常见标准有 UCIe、BoW、OpenHBI、AIB |
| **UCIe** | 通用芯粒互连标准（Universal Chiplet Interconnect Express），定义物理层、Die-to-Die 适配层与协议层，是 Chiplet 间互连的主流方向 |
| **TSV（硅通孔）** | 穿透硅片的垂直互连孔，用于 3D 堆叠封装；属封装工艺而非 IP 品类 |
| **微凸块（Micro-bump）** | 芯片间微米级焊接凸点，用于倒装与 3D 堆叠；属封装工艺而非 IP 品类 |
| **中介层（Interposer）** | 2.5D 封装中承接多颗 Die 的高密度布线层，常与 HBM、Chiplet 配合；属封装结构而非 IP 品类 |

## 四、按功能领域速查

把品类按用途归拢，便于按芯片类型查漏补缺。

| 功能领域 | 代表 IP | 常见交付形态 |
| --- | --- | --- |
| **计算** | CPU 核、GPU 核、NPU、DSP、FPU、ISP | 数字 IP（软核或固核为主） |
| **存储** | 内存控制器、DDR/HBM PHY、Memory Compiler、OTP/eFuse | 控制器为数字 IP，PHY 与编译器为物理 IP |
| **接口** | PCIe、CXL、USB、以太网、SATA、显示接口的控制器与 PHY；SerDes；I2C、I3C、SPI、QSPI 等低速接口 | 控制器为数字 IP，PHY 为物理 IP（含混合信号） |
| **片上互连** | 总线、NoC | 数字 IP |
| **片间互连（Chiplet）** | Die-to-Die 接口、UCIe、D2D PHY | 数字 IP + 物理 IP |
| **安全** | 加密引擎、TRNG、PUF、安全启动、可信执行环境（TEE） | 数字 IP 为主，TRNG/PUF 含模拟电路 |
| **模拟与电源** | PLL/DLL、ADC/DAC、LDO、PMU、带隙基准、POR、传感器 | 物理 IP（模拟/混合信号） |
| **基础库** | 标准单元库、存储器编译器、I/O 库、ESD | 物理 IP（Foundation IP） |
| **调试与测试** | JTAG、追踪单元、DFT/DFx | 数字 IP + 工具与服务 |

接口类 IP 通常按「控制器（数字 IP）+ PHY（物理 IP）」成对交付。当前高价值物理 IP 集中在高速 SerDes/PHY（112G/224G）、HBM PHY 与 D2D/UCIe 等方向，也是国产 IP 厂商追赶的重点。

## 五、按来源与商业模式分类

| 模式 | 解释 |
| --- | --- |
| **自研IP** | 芯片公司内部开发、主要自用，如苹果、英伟达、龙芯的自研 CPU/GPU 核；核心 IP 往往构成差异化壁垒 |
| **外购 / 授权IP** | 向第三方 IP 供应商购买使用权，通常支付一次性授权费（license fee）和按出货量计算的版税（royalty） |
| **开源IP** | 以开源协议发布的可复用核，如 RISC-V 开源核；免费但不等于免验证，仍需自行适配与验证 |
| **配套IP / 设计服务IP** | 与晶圆厂工艺配套、随设计服务交付的 IP，如台积电生态的创意电子、联电生态的智原科技 |
| **代工厂基础IP** | 晶圆厂随 PDK 提供的基础 IP（标准单元库、Memory Compiler、I/O、eFuse 等），按制程授权 |

## 六、主要 IP 供应商与代表产品线

按「第三方 IP 授权商 → 自研 IP 强的全球芯片厂商 → 中国大陆厂商」三层梳理全球主要玩家。第三方 IP 授权商排名参考 IPnest《设计 IP 报告》发布的 2025 年全球设计 IP 收入；芯片厂商按自研 IP 覆盖面与行业地位选取。

### 6.1 全球第三方 IP 授权商 TOP 10（IPnest 2025 年数据）

| 排名 | 供应商 | 总部 | 2025 营收（百万美元） | 2025 份额 | 代表 IP 品类与说明 |
| --- | --- | --- | --- | --- | --- |
| 1 | **Arm** | 英国 | 4,671 | 47% | CPU 核（Cortex-A/R/M、Neoverse）、GPU（Mali/Immortalis）、NPU（Ethos）、AMBA/CMN 互连与 CSS 计算子系统 |
| 2 | **Synopsys（新思科技）** | 美国 | 1,752 | 18% | 接口 IP（PCIe/CXL、USB、以太网、DDR/LPDDR、HBM、UCIe、SerDes）、基础 IP、安全 IP（含 Intrinsic ID PUF）；2026 年将 ARC 处理器 IP 业务出售给 GlobalFoundries，聚焦接口与基础 IP |
| 3 | **Cadence（楷登电子）** | 美国 | 741 | 7% | 接口与存储 IP（PCIe/CXL、USB、DDR/LPDDR/HBM 控制器与 PHY）、SerDes、D2D/Chiplet IP、Tensilica DSP |
| 4 | **Alphawave Semi** | 英国/加拿大 | 279 | 3% | 高速 SerDes、PCIe、CXL、HBM 控制器、UCIe/D2D IP；2025 年 12 月被 Qualcomm 收购，并入高通数据中心业务 |
| 5 | **Rambus** | 美国 | 241 | 2% | DDR/LPDDR/HBM 内存接口 PHY 与控制器、PCIe/CXL 控制器、安全 IP |
| 6 | **Imagination** | 英国 | 169 | 2% | GPU（PowerVR）、NPU、车规 GPU IP |
| 7 | **SST（Silicon Storage Technology，Microchip 旗下）** | 美国 | 131 | 1% | SuperFlash 嵌入式闪存 IP、嵌入式 NVM |
| 8 | **VeriSilicon（芯原股份）** | 中国大陆 | 130 | 1% | GPU、NPU、VPU、DSP、ISP、显示处理器 IP 与数模混合/射频 IP、基础 IP；中国大陆第一、全球前十唯一大陆企业 |
| 9 | **eMemory（力旺电子）** | 中国台湾 | 120 | 1% | OTP/MTP/eNVM 嵌入式非易失存储 IP、PUF 与安全 IP（PUFrt 等） |
| 10 | **CEVA** | 美国 | 110 | 1% | DSP、NPU（NeuPro）、Wi-Fi/蓝牙/蜂窝 IoT 无线连接 IP |

注：表中 2025 年营收与份额来自 IPnest 2026 年 4 月版数据（中泰证券整理；2025 年全球合计 99.93 亿美元，前十合计 83.44 亿美元、占 84%），其中 Alphawave、Imagination 的 2025 年 IP 营收为估算值。IPnest 2026 年 9 月《Design IP Report》修订口径为：2025 年全球设计 IP 市场 94.52 亿美元、同比增长 12.7%，Arm 49.4%（46.71 亿美元、同比 +26.4%，占 CPU IP 93.3%）、Synopsys 18.5%、Cadence 6.4%，前三合计 74.4%；同年安全 IP 增长 22.5%、系统 IP 增长 22.2%、标准单元与 I/O 物理库 IP 下降 4.6%。

### 6.2 其他全球细分领域龙头

| 总部 | 供应商 | 代表 IP 品类 |
| --- | --- | --- |
| 美国/德国 | **Siemens EDA** | 嵌入式存储编译器、USB/以太网/CAN 等基础接口 IP；高速接口 IP 通过 Alphawave 等合作伙伴提供 |
| 美国 | **Arteris** | NoC 互连 IP（FlexNoC 等）、CXL 与系统 IP |
| 美国 | **Silicon Creations** | 高精度 PLL/时钟、SerDes、高速差分 I/O 等模拟/混合信号 IP（台积电多年混合信号 IP 合作伙伴） |
| 美国 | **Credo** | 28G-224G SerDes IP、SerDes Chiplet、高速互连 IP |
| 美国 | **SiFive** | RISC-V 处理器 IP 及配套 SoC IP |
| 美国 | **Analog Bits** | PLL、PVT 传感器、SerDes 等混合信号 IP |
| 美国 | **Omni Design** | 高速 ADC/DAC 数据转换器、光接口 AFE 等模拟/混合信号 IP |
| 美国 | **Mixel（Silvaco 旗下）** | MIPI D-PHY/C-PHY/M-PHY、LVDS、SerDes 等混合信号接口 IP |
| 美国 | **GlobalFoundries（格罗方德）** | 晶圆代工 + 处理器 IP：MIPS（RISC-V 处理器 IP）与 ARC（CPU/DSP/NPU IP）业务 |
| 中国台湾 | **晶心科技（Andes）** | RISC-V 处理器 IP 及配套 SoC IP |
| 中国台湾 | **M31（円星科技）** | 基础 IP（标准单元库、Memory Compiler、I/O）、接口 IP（USB4/PCIe/MIPI）与模拟 IP |
| 中国台湾 | **创意电子（GUC）** | 台积电生态 ASIC 设计服务；HBM、UCIe、SerDes 等 2.5D/3D 互连 IP |
| 中国台湾 | **智原科技（Faraday）** | 联电生态 ASIC 设计服务；接口、存储、模拟 IP 与 eFlash 方案 |
| 德国 | **Codasip** | 可定制 RISC-V 处理器 IP 与设计工具链 |
| 法国 | **Dolphin Design（Soitec 旗下）** | 电源管理、音频、低功耗处理 IP 与基础 IP，兼做 ASIC 设计服务 |
| 法国 | **Secure-IC** | 安全 IP（安全启动、加密、可信执行环境与安全认证） |

### 6.3 自研 IP 实力强的全球芯片厂商

以下公司以芯片产品为主，但自研 IP 覆盖 CPU/GPU/NPU、SerDes、互连、通信等关键领域，部分同时对外提供 IP 授权或 ASIC 定制服务。

| 地区 | 公司 | 自研 IP 与代表方向 |
| --- | --- | --- |
| 美国 | **Qualcomm（高通）** | Oryon CPU、Adreno GPU、Hexagon NPU/DSP、5G 基带与射频前端；2025 年完成收购 Alphawave Semi，新增高速 SerDes、PCIe/CXL、HBM 控制器与 UCIe 等互连 IP |
| 美国 | **NVIDIA（英伟达）** | GPU 架构、Tensor Core、NVLink/NVSwitch 互连、网络与 DPU IP |
| 美国 | **Broadcom（博通）** | 高速 SerDes、以太网交换与路由、定制 ASIC（含大型云厂商 TPU/加速器项目）、存储与无线连接 IP |
| 美国 | **AMD** | Zen CPU、RDNA/CDNA GPU、Infinity Fabric 互连、自适应 SoC（Xilinx）IP |
| 美国 | **Intel（英特尔）** | x86 CPU、GPU、以太网/SerDes、FPGA（Altera）、AI 加速器 IP |
| 美国 | **Apple（苹果）** | A/M 系列 SoC：自研 CPU/GPU/NPU、ISP、显示、电源管理、蜂窝基带与无线连接 IP |
| 美国 | **Marvell（美满电子）** | 定制 ASIC、高速 SerDes、光 DSP、存储控制器与交换芯片 IP |
| 韩国 | **Samsung（三星）** | Exynos SoC（CPU/GPU/NPU/基带）、存储、图像传感器与先进封装/代工 IP |
| 中国台湾 | **MediaTek（联发科）** | 天玑 SoC（CPU/GPU/NPU/ISP/5G 基带）、Wi-Fi 7/蓝牙/卫星通信；数据中心 ASIC 方向拥有 28G/56G/112G/224G SerDes、UCIe、HBM4、PCIe 5/6/7 等 IP |

此外，Google（TPU）、Amazon（Trainium/Inferentia）、Meta（MTIA）等系统厂商也在自研 AI 芯片 IP，主要自用；SK 海力士、美光、德州仪器、意法半导体、恩智浦、英飞凌、瑞萨等 IDM 公司的 IP 也以自用为主，未作为独立 IP 供应商展开。

### 6.4 中国大陆厂商

| 供应商 | 类型 | 代表 IP 品类 |
| --- | --- | --- |
| **海思（HiSilicon）** | 自研 IP（芯片厂商） | 麒麟 SoC、昇腾 AI 芯片、鲲鹏 CPU、5G 基带与 ISP 等自研 IP，主要自用 |
| **寒武纪（Cambricon）** | 自研 IP + AI 芯片 | 云端与边缘 AI 芯片及 NPU IP（早期对外授权） |
| **平头哥（T-Head）** | 数字IP | 玄铁 RISC-V 处理器 IP |
| **芯来科技（Nuclei）** | 数字IP | RISC-V 处理器 IP（N、U、UX 系列） |
| **芯原股份（VeriSilicon）** | 数字IP + 物理IP | GPU、NPU、VPU、DSP、ISP、显示处理器 IP，数模混合/射频 IP，基础 IP（标准单元库、存储器编译器、I/O） |
| **芯动科技（Innosilicon）** | 物理IP + 数字IP | 高速接口 IP（HBM、GDDR、LPDDR、PCIe、UCIe、SerDes 等）与芯片定制服务 |
| **奎芯科技（MSquare）** | 物理IP + 数字IP | 接口与 Chiplet IP（HBM、UCIe、LPDDR、ONFI、PCIe、USB、eDP、SerDes、MIPI）及 D2D/IO Die 产品 |
| **灿芯股份（Brite）** | 数字IP + 物理IP | YouIP 系列接口 IP（DDR、SerDes、PCIe、MIPI、USB 等）、ADC/DAC/PLL 模拟 IP、Wi-Fi/BLE/Zigbee 射频 IP，并提供一站式芯片定制 |
| **锐成芯微（Actt）** | 物理IP | 低功耗模拟/混合信号 IP、eNVM（LogicFlash 等）、无线射频 IP、USB/MIPI/SerDes 接口 IP、基础 IP |
| **纳能微** | 物理IP | 高速接口 IP（SerDes、PCIe/USB/SATA/MIPI PHY、JESD204B PHY、PLL 等） |
| **澜起科技（Montage）** | 互连芯片（非通用 IP 授权） | 内存接口芯片（DDR5 RCD/DB、MRCD/MDB、CKD）、PCIe/CXL Retimer、CXL MXC 等；自研高速 SerDes IP 主要服务于自家芯片 |
| **龙芯** | 自研（芯片厂商） | 自研 LoongArch CPU 核与 SoC，IP 主要自用，非独立 IP 授权商 |

## 七、关键概念辨析

| 概念对 | 核心区分 |
| --- | --- |
| **软核 vs 固核 vs 硬核** | 按交付形态区分：RTL 源码、门级网表、GDSII 版图；灵活性依次降低，PPA 可预测性依次提高 |
| **数字IP vs 物理IP** | 按设计对象区分：数字 IP 以逻辑功能为主，工艺无关性较强；物理 IP 面向物理实现，与制程和 PDK 强绑定 |
| **控制器 vs PHY** | 控制器属数字 IP，负责协议处理、调度与纠错；PHY 属物理 IP（常含混合信号），负责信号收发与电气层；两者通常配对使用 |
| **MAC vs PHY** | 以太网等接口中，MAC 处理数据链路层的帧收发与流控，是数字 IP；PHY 处理物理层编码与线路驱动，两者组合成完整接口 |
| **片上 vs 片外** | 片上模块集成在芯片 Die 内（如 NoC、内存控制器）；片外模块是主板上的独立芯片（如外置 PHY、Retimer、时钟芯片） |
| **总线 vs NoC** | 总线结构简单、成本低，适合模块较少的 SoC；NoC 用网络化路由连接多核与多主设备，并行带宽和可扩展性更高 |
| **IP vs 芯片** | IP 是可复用的设计模块，需集成进 SoC 并流片后才成为芯片；IP 供应商通常不直接销售整颗芯片 |
| **IP vs EDA** | EDA 是设计工具链（仿真、综合、布局布线、验证）；IP 是被工具集成和验证的设计成果，二者同属半导体设计生态但角色不同 |
| **自研 vs 外购** | 大厂自研核心 IP 构建差异化壁垒；中小厂商外购成熟 IP 缩短周期、降低研发风险与一次性投入 |

## 八、核心记忆点

- 数字 IP 看架构与协议，物理 IP 看工艺与信号完整性；判断一块 IP 先问三件事：**控制器还是 PHY？数字还是物理？软核、固核还是硬核？**
- 接口类 IP 按「控制器（数字 IP）+ PHY（物理/混合信号）」成对交付，SerDes 是高速接口 PHY 的共同底座。
- 高价值物理 IP 集中在高速 SerDes/PHY（112G/224G）、HBM PHY 与 D2D/UCIe；基础 IP（标准单元库、Memory Compiler、I/O）则是每个 SoC 都绕不开的底料。
- 国产厂商已覆盖处理器 IP（芯原、芯动、芯来、平头哥等）与接口 IP（奎芯、灿芯、锐成芯微、纳能微等），高端 SerDes/HBM PHY 仍是重点追赶方向。
