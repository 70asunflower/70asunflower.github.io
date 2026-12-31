---
title: '从 U 盘启动到系统落地：Live 盘、WinPE 与系统部署的底层逻辑'
author: Fu Qilin
categories: [工程实践]
tags: [boot, uefi, live-usb, winpe, filesystem, system-deployment]
date: 2026-12-30
description: "从 U 盘启动到系统落地：讲清固件引导、Ubuntu Live 与 Windows PE、镜像格式与文件系统、Rufus / Ventoy / dd 原理，以及五个动手实验和排障清单。"
excerpt: "插上 U 盘开机，屏幕为什么有时直接进了原系统？本文沿着固件、引导程序、临时系统和镜像文件系统四层链路，拆开 Live 盘、WinPE、FAT32 的 4 GB 限制与制作工具原理，并配五个由浅入深的实验。"
---
<!-- markdownlint-disable MD013 MD025 MD033 -->

> 阅读提示
>
> - 适用读者：会用电脑、装过或准备装系统 / 刷机，但没有系统学过固件、分区与引导的读者
> - 前置要求：无。第 1 章从一次具体的装机场景讲起，术语在首次出现处解释
> - 预计学习时间：通读 2.5–3 小时；动手实验 2–4 小时（需要 1 个 16 GB 以上 U 盘：实验一 8 GB 即可，实验四多 ISO 需要 16 GB 以上；Ubuntu 26.04.1 与 Windows 11 26H2 的 ISO；1 个虚拟机软件；实验三需 1 块 64 GB 以上移动固态硬盘，可跳过该实验）
> - 版本基准：2026 年 12 月 30 日。文中版本号、容量与界面以该日期可查到的一手资料为准，引用来源见文末
> - 说明：本文讨论的是 PC 上的启动介质与系统部署，第 7.8 节把同一套模型映射到手机刷机

---

## 目录

1. 一次刷机到底发生了什么
2. 固件与引导：谁决定从哪个设备启动
3. 临时系统：Live 盘和 WinPE 是怎么跑起来的
4. 镜像与文件系统：4 GB 的坑从哪来
5. 制作工具与原理：Rufus、Ventoy、dd 到底做了什么
6. 动手实验：五个由浅入深的练习
7. 刷机实战：症状、根因与处置
8. 知识地图、FAQ 与自测
9. 附录

---

## 1. 一次刷机到底发生了什么

假设你面前是一台旧笔记本，硬盘里的系统已经进不去。你下载了一个 5.9 GB 的 Ubuntu 26.04.1 LTS（Long Term Support，长期支持版）桌面版镜像 [32]，用 Rufus（一个 U 盘写入工具，第 5 章细讲）写进 U 盘，插上机器，开机按 F12，在启动菜单里选中 U 盘。如果你装的是 Windows，当前版本是 Windows 11 26H2（2026 年 9 月 29 日发布）[19]。接下来的几秒里，屏幕可能先闪过一行字，再出现 GRUB 菜单；也可能什么都不显示，直接又进了原来的系统。你换成 Windows 安装盘，又可能遇到“文件太大放不进 FAT32（第 4 章会讲这种文件系统的 4 GB 单文件限制）”“这台电脑不满足 Windows 11 要求”“安装程序找不到硬盘”之类的提示。

这些现象看起来分散，背后却是同一条链路。把这条链路走一遍，大部分“玄学问题”都能落到某个具体环节上。

### 1.1 一条完整的时间线

从按下电源键到新系统开始运行，中间大致经过六步：

1. **固件初始化**：主板上的固件程序上电自检，初始化内存、硬盘、USB 控制器，然后按启动顺序挑一个设备。
2. **加载引导程序**：固件从 U 盘读出引导程序。Linux 发行版常用 GRUB（GRand Unified Bootloader，统一引导加载器），Windows 用 bootmgr（Boot Manager，启动管理器），Ventoy 用它自己的引导器。
3. **加载内核和初始内存盘**：引导程序把 Linux 内核 `vmlinuz` 和初始内存盘 `initrd` 读进内存；Windows 安装盘则把 `boot.wim` 读进内存。
4. **启动临时系统**：Linux 用只读的 squashfs 加上一层可写内存层，拼出一个能跑的桌面；Windows 启动 WinPE（Windows Preinstallation Environment，Windows 预安装环境），系统盘是一个内存盘 `X:`。
5. **写入目标系统**：临时系统里的安装器把真正的系统文件写到硬盘分区，再写好引导记录。Ubuntu 安装器解压并部署系统，Windows 的 `setup.exe` 把 `install.wim` 应用到 NTFS 分区，并用 `bcdboot` 写启动文件。
6. **重启进入新系统**：拔掉 U 盘，固件这次从硬盘找到引导程序，进入刚装好的系统。

这条链路可以压成四个层次：

![图 1-1 一次启动的四个层次](/assets/img/posts/usb-boot-four-layers.png)

*图 1-1 一次启动的四个层次。前两条箭头表示控制权向下传递；第三层与最下面一层之间的虚线表示读写镜像与文件系统；右侧是每一层在现实里对应的界面或文件。*

走读这张图：最上面是固件，它只负责“把谁叫起来”；第二层是引导程序，它知道内核或 `boot.wim` 放在哪个分区、启动参数是什么；第三层是临时系统，它在内存里运行，提供安装器、分区工具和修复工具；最下面一层是镜像与文件系统，决定了系统文件以什么格式存放、U 盘和硬盘用什么文件系统、单文件最大能有多大。注意第三层到第四层的箭头是虚线：临时系统不是把控制权交给文件系统，而是在运行中读写它。后面每一章基本对应其中一层或两层。

### 1.2 六种“启动盘”到底差在哪

同样是“插上 U 盘启动”，不同介质的临时系统、可做的事、改动去向都不一样。先把它们放在一张表里：

| 名称 | 临时系统是什么 | 启动后能做什么 | 改动存在哪 | 备注 |
| --- | --- | --- | --- | --- |
| Ubuntu Live USB | 完整 Linux 桌面（squashfs 只读层 + overlayfs 可写层） | 试用、安装系统、修复 | 默认可写层在内存，关机丢失 | 26.04.1 桌面版 ISO 为 5.9 GB [32] |
| Ubuntu Persistent Live | 同一个 Live 系统，可写层改放 U 盘 | 随身携带、保留设置和文件 | U 盘上的持久化分区或文件 | 需要 `persistent` 启动参数 |
| Windows 安装 U 盘 | WinPE + Windows Setup | 安装 Windows、分区、修复 | 不保存，重启即失 | 手动制作要求 U 盘至少 5 GB 可用空间 [14]；Media Creation Tool 要求至少 8 GB [44] |
| WinPE 维护盘 | 定制过的 WinPE，从内存盘启动 | 分区、备份、修复、离线改镜像 | 默认不保存，改动要重新制作镜像 | 基础版 512 MB 内存即可启动 [1] |
| Windows To Go | 完整 Windows，装在 USB 移动硬盘 | 把 Windows 带着走 | 保存在移动硬盘 | 微软在 Windows 10 2004 及之后移除该功能 [17] |
| Ventoy | 引导器 + 存放多个镜像的数据分区 | 一个 U 盘启动多种 ISO / WIM / IMG | 取决于具体镜像 | 不需要反复格式化 U 盘 [25] |

表中的几个词后面会逐个拆开：squashfs 是一种只读压缩文件系统，overlayfs 是把只读层和可写层叠成一个视图的机制（第 3 章）；WIM 是 Windows 的映像格式（第 4 章）；WinPE 是内存里的安装/维护环境，在 3.4 节和 FAQ Q8 讲；Windows To Go 是把完整 Windows 装进 USB 移动硬盘，在 5.3 节和 FAQ Q9 讲。表里的 5 GB 与 8 GB 是两种工具的最低要求，实际按 ISO 大小准备：Ubuntu 26.04.1 桌面版 5.9 GB 用 8 GB 盘，多 ISO 用 16 GB 以上。

### 1.3 为什么这些知识值得单独学

“刷机”这个词在不同场景下指不同的事：给笔记本装 Linux、给旧电脑重装 Windows、给迷你主机装软路由、给手机刷 ROM、给开发板烧固件。具体工具五花八门，底层问题却高度重复：

- 固件认不认这个启动设备，用哪种模式启动；
- 分区表是 MBR 还是 GPT，引导文件放在哪；
- 镜像是什么格式，文件系统能不能放下；
- 临时系统从哪来，改动写到哪；
- 安装器怎样把系统落到硬盘并让它可启动。

把这几件事弄清楚，换一个发行版、换一个工具、换一台机器，只是换参数和界面。反过来，只记“Rufus 点开始”的步骤，遇到启动失败就只能反复重做 U 盘。

下面这些问题里出现的 UEFI、Secure Boot、MBR、GPT 会在第 2 章逐个解释，FAT32、WIM 在第 4 章解释，现在不用记住。

读完本文，你应当能回答下面几个问题：

1. 为什么 UEFI 启动盘常见 FAT32，而 FAT32 的 4 GB 限制又会卡住 `install.wim`？
2. Rufus 的 ISO 模式与 DD 模式差别在哪，什么时候该用哪个？
3. Ubuntu Live 的改动为什么不保存，持久化把它存到了哪里？
4. WinPE 是什么，Windows 安装盘里为什么同时有 `boot.wim` 和 `install.wim`？
5. 开机找不到 U 盘、Secure Boot 拦截、安装完进不去系统，按什么顺序排查？

### 1.4 怎么读本文

第 2 到第 4 章讲机制：固件与引导、临时系统、镜像与文件系统。第 5 章讲工具原理，把 Rufus、Ventoy、`dd` 和手动分区放回前几章的概念里。第 6 章是五个动手实验，第 7 章是排障表和手机刷机的对照，第 8 章是知识地图、FAQ 和自测题。时间紧的话，可以先读第 2、3、4 章，再跳到第 6 章做实验，遇到问题回第 7 章查表。

这条链路就是后面几章的地图。下一章从最上面一层——固件——开始，看看 BIOS 和 UEFI 分别怎样决定“从哪个设备启动”，以及为什么 UEFI 对分区表和文件系统有那么多要求。

## 2. 固件与引导：谁决定从哪个设备启动

上一章把一次启动拆成四层，最上面一层是固件。它决定了电脑从哪个设备启动、用哪种模式启动，也间接决定了 U 盘要格式化成什么、系统盘要用哪种分区表。这一章要回答三个问题：固件怎么找启动程序？BIOS 和 UEFI 的差别为什么会影响装系统？Secure Boot 为什么会让一些启动盘直接失败？

### 2.1 固件做了什么

固件（firmware）是烧在主板上的一块程序。按下电源键后，它先做加电自检（POST，Power-On Self-Test），确认内存、CPU、基本外设可用；接着初始化存储控制器和 USB 控制器，枚举出可启动的设备；最后按启动顺序，把控制权交给某个设备上的引导程序 [39]。

#### 固件镜像：通用框架与板级适配

“上电 → POST → 初始化存储和 USB 控制器 → 枚举可启动设备 → 按启动顺序交控制权”这条流程，是平台固件的通用职责，UEFI/BIOS、coreboot 等固件架构都遵循类似概念。落到每一块主板上，固件又是高度板级相关的：同一芯片组的不同主板，固件也要分别适配。

固件本身通常存放在主板上的 SPI Flash 等非易失存储器里，是一个多阶段、模块化的镜像。UEFI PI（Platform Initialization，平台初始化）架构的固件可能包含 SEC、PEI、DXE、BDS 等阶段（从安全验证、早期初始化到驱动加载和启动设备选择），coreboot 则分为 bootblock、romstage、ramstage 等阶段。通用框架负责通用阶段：UEFI PI 规范、coreboot 框架和芯片组参考代码提供启动流程、PCI 枚举、ACPI 表、启动管理器等机制；板级代码负责这块板子的差异，例如：

- 内存训练参数和内存拓扑
- GPIO、时钟、电源时序
- PCIe lane 分配、USB 端口映射
- ACPI 表、SMBIOS 信息
- 启动顺序默认值、NVRAM 变量
- 安全启动密钥、固件更新策略
- 板载外设和 EC（Embedded Controller，嵌入式控制器）/ 电源管理芯片的交互

固件镜像因此通常按主板型号和版本发布。不同板子的固件一般不能互换，刷错可能无法启动；即使芯片组相同，板级布线、外设和电源设计不同，固件也可能不兼容。POST 测什么、USB 和存储控制器怎么初始化、枚举顺序如何，同样由具体固件和平台代码决定；启动顺序则常由固件设置界面和 NVRAM 变量控制。

你在开机时按 F2、Del、F10 等进入的那个设置界面，就是固件提供的。不同厂商的按键不同，开机画面通常会提示，也可以查厂商文档；Windows 已经装好时，可以在“设置 → 系统 → 恢复 → 高级启动”里选择“UEFI 固件设置”，重启后直接进入固件菜单 [6]。启动时按 F12 一类按键弹出的“一次性启动菜单”，用来临时选择从哪个设备启动。两个入口都在开机时敲，进的是两个界面，下面以 Dell 的 F2 / F12 为例把分工拆开 [57]。

#### 开机按键：F2 进固件设置，F12 选启动设备

F2 和 F12 都是开机时按的功能键，差别在改的东西能留多久。F2 进入固件设置，改动保存后写进固件配置，之后每次启动都生效；F12 弹出一次性启动菜单，只决定这一次从哪个设备启动，选完就忘。Dell 的支持文档把两者的区别写得很直接：F2 打开 BIOS 设置，F12 打开一次性启动菜单，F12 菜单里还带有 BIOS 设置和诊断工具的入口 [57]。

**F2：固件设置（长期配置）** 按 F2 进入的界面，Dell 叫 BIOS、UEFI 或 System Setup，其他厂商叫法不同。这里能改的是固件保存的底层配置：

- **启动顺序**：调整硬盘、U 盘、光驱、网络等设备的默认优先级，保存后每次开机都按这个顺序找系统。
- **安全与虚拟化**：开关 Secure Boot，查看或启用 TPM，打开 Intel VT-x / AMD-V（跑虚拟机和 WSL2 需要）。
- **存储与启动模式**：SATA 模式（AHCI / RAID）、CSM 开关、UEFI 与 Legacy 的选择。
- **系统信息**：机型、服务编号、内存容量、固件版本、当前识别到的硬盘。

改动在保存退出后持续生效，直到有人再改回来；清 CMOS 或主板纽扣电池没电会恢复默认值。改 Secure Boot、CSM 或启动顺序之前，先暂停 BitLocker 或备份恢复密钥（第 7.6 节）。

**F12：一次性启动菜单（临时选择）** 按 F12 弹出的菜单会列出当前能启动的设备：内置硬盘、U 盘、光驱、网络等。选中哪个，这次就从哪个启动。选择只对本次开机有效，固件里保存的启动顺序不变，下次开机仍按原来的顺序走。

这个菜单的用处集中在两类操作：

- **从 U 盘启动**：装系统、进 Live 环境、跑恢复介质，不必先改启动顺序。第 6 章的实验一和实验三都走这个入口；实验二在虚拟机里，由虚拟机的启动菜单选择 ISO。
- **硬件诊断**：Dell 的 F12 菜单里有 Diagnostics，可以在进不了系统时检查内存、硬盘等硬件。

F12 菜单里通常还有一个 BIOS Setup（或 System Setup）条目，它直接跳到 F2 进的那个界面。按 F2 的时机总掌握不好时，可以先按 F12，再从菜单里转进固件设置 [57]。

| 按键 | 进入的界面 | 核心用途 | 改动是否保存 |
| --- | --- | --- | --- |
| F2 | 固件设置（BIOS / UEFI Setup） | 调整启动顺序、Secure Boot、TPM、虚拟化等底层配置 | 保存后持久生效，影响之后每次启动 |
| F12 | 一次性启动菜单（One-Time Boot Menu） | 临时选择本次从哪个设备启动，运行诊断工具 | 只对本次启动有效，不改变默认启动顺序 |

#### 其他厂商的按键与实操细节

F2 和 F12 是 Dell 的约定。其他厂商的键位不同，同一个厂商的消费级和商用系列也可能不同，开机画面通常会写出该按哪个键：

| 厂商 | 固件设置 | 一次性启动菜单 | 备注 |
| --- | --- | --- | --- |
| Dell | F2 | F12 | F12 菜单含 BIOS Setup 与 Diagnostics；部分笔记本需 Fn+F2 [57] |
| HP | Esc → F10（部分机型可直接 F10） | Esc → F9 | Esc 先打开 Startup Menu |
| Lenovo ThinkPad | F1（或 Enter → F1） | F12 | 部分机型需 Fn+F12 |
| Lenovo IdeaPad / Yoga | F2（或 Fn+F2） | F12 或 Novo 针孔键 | Novo 键需在关机状态按 |
| ASUS | F2 或 Del | Esc（笔记本）；部分台式机为 F8 | — |
| Acer | F2 或 Del | F12 | 部分机型需先在固件里开启 F12 Boot Menu |
| MSI | Del | F11 | — |
| Microsoft Surface | 音量加 + 电源 | 音量减 + 电源 | 没有实体 F 键 |

表中是常见约定，具体以开机画面提示和厂商文档为准。几个反复被问到的情况：

- **按了没反应**：开机后大约每秒轻按一次，连按到菜单出现为止。长按可能触发键盘报错；看到 Windows 徽标转圈，说明已经错过窗口，重启再来。
- **F2 变成了调亮度或音量**：笔记本的功能键默认工作在媒体模式，按 Fn+F2（启动菜单同理用 Fn+F12），或者在固件里改 Fn Lock / Action Keys。
- **开机直接进了 Windows**：多半是快速启动在起作用。开启快速启动时，“关机”并不彻底断电，下一次开机会跳过固件监听按键的阶段，窗口被压得很短。快速启动只影响“关机”，不影响“重启”，所以用“重启”或在开始菜单按住 Shift 点“重启”再敲键 [57]。
- **无线键盘没反应**：固件在早期阶段来不及初始化蓝牙和部分 2.4G 接收器，用机身键盘或有线 USB 键盘。
- **按键都进不去**：Windows 还能启动时，走“设置 → 系统 → 恢复 → 高级启动 → UEFI 固件设置”；进不了系统时，按 F12 进启动菜单再选 BIOS Setup。

### 2.2 BIOS 与 UEFI：两种找系统的方式

BIOS 时代的设计有一个天花板：引导代码要塞进磁盘第一个扇区，分区表只能记 4 个主分区，32 位的地址字段又把可寻址空间限制在 2 TiB（第 2.3 节会算这笔账）。磁盘容量变大以后，这套方案不够用了，于是有了 UEFI。

固件有两套主流标准。老的是 BIOS（Basic Input/Output System，基本输入输出系统），新的是 UEFI（Unified Extensible Firmware Interface，统一可扩展固件接口）。两者最大的区别在于：**BIOS 从磁盘扇区里执行引导代码，UEFI 从文件系统里加载 EFI 程序**。

#### BIOS 的路径

BIOS 不认文件系统。它把启动磁盘的第 0 扇区（512 字节）读进内存，跳过去执行。这个扇区就是 MBR（Master Boot Record，主引导记录）：前 440 字节是引导代码，随后是 4 字节磁盘签名、2 字节保留、4 个 16 字节的分区表项，最后 2 字节是 0x55AA 结束标志 [39]。引导代码再从分区表里找到标记为“活动”的分区，加载该分区的卷引导记录（VBR，Volume Boot Record），由 VBR 把引导程序（Windows 是 `bootmgr`，Linux 常见的是 GRUB 的第二阶段）拉起来 [39][22]。

Windows 在 BIOS 模式下的链条是：MBR 引导代码 → 活动分区的 VBR → 分区根目录的 `bootmgr` → 同分区 `\Boot\BCD` → `winload.exe` → 内核 [7][8]。BCD（Boot Configuration Data，启动配置数据）是一个数据库文件，记录着启动项、内核路径、启动参数等信息；`bcdedit` 就是用来读写它的工具 [8]。

#### UEFI 的路径

UEFI 固件自带文件系统驱动，能直接读 FAT 分区上的文件。它不执行 MBR 里的引导代码，而是读 NVRAM（Non-Volatile Random Access Memory，非易失性随机存取存储器）里的启动项，按启动顺序找到对应的 EFI 程序（扩展名 `.efi`）并执行 [38][39]。这个 EFI 程序可以是一个引导器（GRUB、systemd-boot），可以是一个启动管理器（Windows Boot Manager），也可以是内核本身（Linux 内核支持 EFI stub 时）。

Windows 在 UEFI 模式下的链条是：固件按 NVRAM 启动项 → ESP（EFI 系统分区，2.4 节详述）里的 `\EFI\Microsoft\Boot\bootmgfw.efi`（Windows Boot Manager）→ 同分区 `\EFI\Microsoft\Boot\BCD` → `winload.efi` → 内核 [7][8]。如果 NVRAM 里没有对应启动项，或者启动的是可移动介质，固件会走默认回退路径：64 位 x86 找 `\EFI\BOOT\BOOTX64.EFI`，32 位 x86 找 `\EFI\BOOT\BOOTIA32.EFI`，ARM64 找 `\EFI\BOOT\BOOTAA64.EFI` [7][38][39]。U 盘启动盘就是靠这条回退路径被固件认出来的。

![图 2-1 BIOS 与 UEFI 的启动路径对比](/assets/img/posts/usb-boot-boot-paths.png)

*图 2-1 同一台 Windows 电脑，在 UEFI 和 Legacy BIOS 两种模式下的启动路径。左侧是 UEFI，右侧是 BIOS。*

走读图 2-1：上半部分左右两条链的起点都是固件，分叉发生在“第一段代码从哪里来”。UEFI 这一列，固件先读 NVRAM 启动项，再从 ESP 这个 FAT32 分区里加载 `bootmgfw.efi`；如果是从 U 盘启动，则加载 `\EFI\BOOT\BOOTX64.EFI`。BIOS 这一列，固件读的是磁盘第 0 扇区，执行 MBR 里的 440 字节引导代码，再顺着活动分区找到 `bootmgr`。两条链在 `bootmgr` 之后开始收敛：都要读 BCD，只是 UEFI 的 BCD 在 `\EFI\Microsoft\Boot\BCD`，BIOS 的 BCD 在 `\Boot\BCD`；加载器也分别是 `winload.efi` 和 `winload.exe`。

UEFI 通常与 GPT 搭配，后者才让系统盘突破 2 TB 和 4 个分区的限制；UEFI 本身还带来了 Secure Boot 这类安全特性 [21]。代价是它对分区表和启动文件的位置有明确要求，下面两节分别讲。

### 2.3 分区表：MBR 与 GPT

分区表记录“磁盘被切成了哪几块、每块从哪开始到哪结束”。BIOS 时代用 MBR，UEFI 时代用 GPT（GUID Partition Table，全局唯一标识分区表；GUID 是 Globally Unique Identifier，全局唯一标识符）。

在实际使用里，分区表、分区和文件系统是三层配合的关系：先用 MBR 或 GPT 分区表在物理磁盘上划出若干分区；再选中一个分区（例如 Windows 的 C: 盘），把它格式化成 FAT32、NTFS、exFAT 或 ext4 等文件系统；操作系统通过文件系统读写分区里的数据，读写时靠分区表定位每个分区的起止边界。

MBR 的局限来自它的字段宽度。分区表项里用 32 位记录起始 LBA（Logical Block Address，逻辑块地址），按每扇区 512 字节算，最大可寻址 2^32 × 512 字节 = 2 TiB；主分区表只有 4 个表项，要更多分区就得用“扩展分区 + 逻辑分区”的套娃结构 [5]。MBR 还没有校验和备份，分区表坏了只能靠工具去猜。

GPT 把 LBA 扩展到 64 位，分区表项数量和大小都大得多。Windows 的实现最多支持 128 个分区，单个分区最大 18 EB（Exabyte，百亿亿字节）[4][5]。GPT 在磁盘开头放一个“保护性 MBR”（分区类型 0xEE），让只认 MBR 的老工具知道这块盘已被占用，不会误当成空盘；在磁盘末尾还存了一份备份分区表，头部和分区表都带 CRC32 校验 [5]。

对装系统来说，有一条硬规则：**Windows 在 UEFI 模式下启动时，系统盘必须是 GPT**。微软的文档写得很直接：UEFI 系统要求启动分区位于 GPT 磁盘上，Windows 不支持从 MBR 磁盘或 0xEF 分区进行 UEFI 启动 [5]。UEFI 规范本身允许 MBR 磁盘上用 0xEF 类型的分区做 ESP，但 Windows 不实现这条路。所以如果你把一台 UEFI 机器切到 Legacy/CSM（Compatibility Support Module，兼容性支持模块，2.6 节详述）模式装了 Windows，之后又想切回纯 UEFI，系统大概率起不来，需要用 `MBR2GPT` 转换或重装 [6]。

### 2.4 ESP 与启动路径：为什么 UEFI 启动盘常见 FAT32

UEFI 用来存放引导文件的分区叫 ESP（EFI System Partition，EFI 系统分区）。在 GPT 磁盘上，它的分区类型 GUID 是 `C12A7328-F81F-11D2-BA4B-00A0C93EC93B`；文件系统必须是 FAT32（UEFI 规范要求固件至少支持 FAT12、FAT16、FAT32）[4][37]。微软对 OEM 的要求是：512 字节扇区的盘，ESP 至少 200 MB；4K 扇区的盘，至少 300 MB；Windows 安装程序创建的 ESP 通常在 100 MB 左右 [5]。Windows 分区的最小 20 GB 是分区文档的下限，Windows 11 的存储要求是 64 GB [4][10]。Windows 分区后面的 Recovery 分区里放着 WinRE（Windows Recovery Environment，Windows 恢复环境）镜像 `winre.wim`，用于启动修复、重置此电脑和 BitLocker 恢复；它平时不参与启动，删掉后系统仍能启动，但会失去这些恢复能力 [45]。

为什么偏偏是 FAT32？因为 UEFI 固件要在没有操作系统的情况下自己读文件系统，最简单的办法是把 FAT 驱动直接做进固件。UEFI 规范把 FAT12/16/32 列为必须支持的最低能力，固件厂商通常会实现它；NTFS、exFAT 不在必选范围里，固件可以选择支持，也可以不支持 [37][24]。U 盘上的 FAT 分区甚至不必是 GPT 意义上的 ESP：只要分区是 FAT，固件就会按回退路径去找 `\EFI\BOOT\BOOTX64.EFI` [40]。

这也解释了“为什么 UEFI 启动盘常见 FAT32”，但要注意一个常见误解：**UEFI 并不是只能从 FAT32 启动**。UEFI 规范要求的是“至少支持 FAT32”，固件可以带额外的文件系统驱动；Rufus 的 UEFI:NTFS 功能就是在 U 盘上放一个很小的 FAT 分区和一个 NTFS 驱动，让固件先加载驱动，再从 NTFS 分区读取启动文件 [24]。Ventoy 的做法类似：它的主数据分区默认是 exFAT，另外划一个 32 MB 的 FAT 分区专门放 EFI 文件 [27]。FAT32 是兼容性最好的“通用语言”，不是唯一选项。

![图 2-2 三种典型启动盘的分区布局](/assets/img/posts/usb-boot-partition-layouts.png)

*图 2-2 三种典型布局：普通 FAT32 启动 U 盘、Ventoy U 盘、Windows 系统盘（UEFI/GPT）。示意图，未按比例。*

走读图 2-2：最上面是普通 FAT32 启动 U 盘，MBR 后面跟一个 FAT32 主分区，EFI 文件、`bootmgr`、`sources\` 目录都放在这个分区里。中间是 Ventoy 的默认 MBR 布局：最前面留 1 MB 间隙给 Legacy BIOS 引导，Part 1 是 exFAT 主分区，用来放 ISO 文件，Part 2 是 32 MB 的 FAT 分区，放 Ventoy 自己的 EFI 文件 [27]。最下面是 Windows 在 UEFI/GPT 下的系统盘：保护性 MBR、ESP、MSR（Microsoft Reserved Partition，微软保留分区，16 MB）、Windows 的 NTFS 分区、以及紧跟在 Windows 分区后面的 Recovery 恢复分区 [4]。图中 ESP 标了安装程序约 100 MB 与 OEM 200–300 MB 两个口径，Windows 分区标了 20 GB 分区下限和 Windows 11 的 64 GB 存储要求 [4][5][10]。注意图里 Ventoy 的 Part 2 和 Windows 的 ESP 都是 FAT，但它们服务的是同一个目的：让固件能读到启动文件。

### 2.5 Secure Boot：签名链与刷机的关系

没有 Secure Boot 时，任何能改写引导扇区或 ESP 的恶意程序都可以在 Windows 启动之前拿到控制权，运行时的杀毒软件管不到这一层。Secure Boot 就是为堵住这个缺口设计的。

Secure Boot（安全启动）是 UEFI 的一项可选功能：固件在加载每个引导组件之前检查它的数字签名，签名不在信任列表里的程序不允许运行 [9]。信任关系由四类数据库维护：

- **PK**（Platform Key，平台密钥）：最顶层的密钥，一台机器只有一把，用来签发 KEK。
- **KEK**（Key Exchange Key，密钥交换密钥）：用来签发 db 和 dbx 的更新。
- **db**（Signature Database，签名数据库）：允许运行的证书或镜像哈希。
- **dbx**（Forbidden Signatures Database，禁止签名数据库）：已吊销的证书或哈希；同一个镜像同时出现在 db 和 dbx 里时，以 dbx 为准 [9]。

开机时，固件先检查固件自身的签名和密钥链，再用 db 验证 Windows Boot Manager 等引导程序；Windows Boot Manager 启动后继续验证 `winload`、内核和启动驱动 [9]。Windows 11 把“支持 UEFI 安全启动”和 TPM 2.0（Trusted Platform Module，可信平台模块）列为最低要求 [10]。

Linux 发行版要在这套体系下启动，走的是 shim 这条路：shim 是一个很小的 EFI 程序，由微软的第三方 UEFI CA（Certificate Authority，证书颁发机构）签名，固件信任它；shim 再验证发行版签名的 GRUB 和内核，或者通过 MOK（Machine Owner Key，机器所有者密钥）让用户自己注册密钥 [43]。Ubuntu 官方镜像自带签名的 shim、GRUB 和内核，所以在 Secure Boot 开启的机器上通常可以直接启动。第三方内核模块（比如 DKMS（Dynamic Kernel Module Support，动态内核模块支持）编译的驱动）需要用自己的 MOK 签名，否则内核在 Secure Boot 开启时会拒绝加载。

这对刷机有两个直接影响。第一，自己拼的、改过的引导文件没有签名，Secure Boot 会直接拦截，屏幕提示 `Verification failed: (0x1A) Security Violation` 之类的错误；第二，Ventoy 这类多启动工具需要额外处理签名。Ventoy 从 1.0.76 起默认支持 Secure Boot，第一次启动会在蓝底的 MokManager 界面要求注册它的密钥；它的默认策略是注册后不再检查后续 EFI 文件，安全性上是一个取舍；1.1.13 及之后的版本因为微软 UEFI CA 2023 的变更需要重新注册新密钥 [28]。Rufus 的 UEFI:NTFS 引导器从 3.17 起也做了 Secure Boot 签名，但部分机器还需要在固件里打开“允许 Microsoft 第三方 UEFI CA”选项 [24]。

还有一个时间点值得留意：微软 2011 年签发的那批 Secure Boot 证书从 2026 年 6 月起陆续到期，微软在推 Windows UEFI CA 2023 [9][43]。这会让一些旧启动盘在新固件上遇到签名或版本校验失败。Rufus 4.10 及之后的版本可以为 Windows 11 25H2 介质选择用 CA 2023 签名的引导文件；Ventoy 1.1.13 及之后也需要重新注册密钥 [24][28]。遇到“以前能启动的盘现在不行了”，除了检查镜像和 U 盘，也要想到证书轮换这件事。

### 2.6 启动顺序、启动菜单与 CSM

2.1 节讲过两个入口的分工：固件设置里的“启动顺序”决定默认从哪个设备启动，一次性启动菜单只对本次开机生效。很多机器同时支持 UEFI 和 Legacy 两种模式，启动菜单里同一个 U 盘可能出现两个条目，一个带 `UEFI:` 前缀，一个不带。它们用的是同一个 U 盘，但固件用不同模式去启动它 [6]。

UEFI 固件里通常有一个 CSM（Compatibility Support Module，兼容性支持模块），用来模拟传统 BIOS，从 MBR 磁盘启动。CSM 打开时，固件会为每块磁盘生成 Legacy 启动项；关掉 CSM 后，就只能走 UEFI 路径。Windows 安装完成后，会按安装时的模式启动：用 UEFI 模式装的，以后就走 UEFI；用 Legacy 模式装的，以后就走 Legacy [6]。所以装系统时在启动菜单里选错条目，后面可能要花更多时间修。

实操上，如果启动菜单里只看到 Legacy 条目、没有 UEFI 条目，先检查 CSM 是否打开、固件是不是处于 UEFI-only 模式；反过来，如果 U 盘是按 UEFI 模式做的却从 Legacy 条目启动，Windows 安装程序可能报分区表或启动方式不匹配。遇到这类报错，先回固件确认 CSM 和启动模式，再怀疑 U 盘。

### 2.7 小结：BIOS 与 UEFI 对照

| 维度 | Legacy BIOS | UEFI |
| --- | --- | --- |
| 启动代码来源 | 磁盘第 0 扇区的 MBR 引导代码（440 字节） | ESP 或可移动介质 FAT 分区里的 `.efi` 文件 |
| 启动项存放 | 无 NVRAM 启动项，靠启动顺序和活动分区 | NVRAM 里的 BootOrder / Boot#### 启动项 |
| Windows 引导文件 | `bootmgr`、`\Boot\BCD`、`winload.exe` | `\EFI\Microsoft\Boot\bootmgfw.efi`、`\EFI\Microsoft\Boot\BCD`、`winload.efi` |
| 系统盘分区表 | MBR，最多 4 个主分区，最大 2 TiB | GPT，Windows 最多 128 个分区，最大 18 EB |
| 默认启动路径 | 活动分区的 VBR | `\EFI\BOOT\BOOTX64.EFI`（x64）等回退路径 |
| Secure Boot | 不支持 | 支持（可选） |
| Windows 11 | 不支持 | 要求 UEFI + 支持 Secure Boot + TPM 2.0 |

固件找到了引导程序，接下来的事就交给它了。下一章看引导程序把内核或 `boot.wim` 加载之后，内存里的那个“临时系统”到底是怎么跑起来的。

## 3. 临时系统：Live 盘和 WinPE 是怎么跑起来的

上一章讲到，固件把控制权交给引导程序，引导程序再加载内核或 `boot.wim`。这一章接着往下走：内核起来之后，内存里的那个“临时系统”是怎样拼出来的？为什么 Ubuntu Live 关机后改动就没了，而持久化能把它留住？WinPE 的 `X:` 盘又是什么？

### 3.1 为什么需要临时系统

装系统或修系统时，目标硬盘上往往没有可用的操作系统：新盘是空的，旧盘的系统已经进不去，或者你根本不想动硬盘上的东西。这时候需要一个不依赖硬盘、直接在内存里跑的环境，提供分区工具、安装器、文件复制工具和驱动。

Linux 和 Windows 各有一套实现：

- **Linux Live**：把整个根文件系统压缩成一个只读的 squashfs 镜像，启动时挂载它，再在上面叠一层可写的内存层，拼出一个完整的桌面。
- **Windows PE**：把精简版 Windows 打包成 `boot.wim`，启动时整个加载到内存盘里，系统盘符是 `X:`，再在内存里运行安装程序或维护工具。

两者的共同点是“临时”：系统文件来自镜像，运行时的改动默认留在内存，关机就消失。差别在于镜像格式、可写层的实现和工具链。

### 3.2 Ubuntu Live 的启动链

先看 Ubuntu 安装镜像里有什么。用解压工具打开 `ubuntu-26.04.1-desktop-amd64.iso`，会看到这样的目录结构：

```text
/EFI/BOOT/BOOTX64.EFI        UEFI 引导程序
/boot/grub/                  GRUB 配置和菜单
/casper/vmlinuz              Linux 内核
/casper/initrd               初始内存盘
/casper/filesystem.squashfs  只读的根文件系统
```

有些版本的文件名会带后缀（例如 `initrd.lz`、`initrd.gz`），有些版本使用分层镜像（例如 `minimal.squashfs`），但核心角色不变：内核、初始内存盘、只读根文件系统。

#### GRUB：把内核加载进内存

GRUB（GRand Unified Bootloader，统一引导加载器）是镜像里的引导装载程序。固件按 2.2 节的两条路径完成自检、按启动顺序找到可启动设备后，把控制权交给它；它读取 `/boot/grub/` 下的菜单配置，再把内核和初始内存盘加载到内存。GRUB 能识别多种文件系统和内核格式，所以配置里写的是内核文件所在的分区和文件名，不用记录内核在磁盘上的物理位置。它还支持在一台机器上引导多个操作系统，开机时看到的启动菜单就是它提供的；第 7.6 节的双系统就靠它列出 Windows 和 Ubuntu 两个条目。

#### initrd 与 initramfs：内核的临时根文件系统

内核启动时需要挂载真正的根文件系统（硬盘上的 `/` 分区）才能运行完整的系统。挂载这个分区所需的驱动（尤其是 NVMe、RAID 卡这类存储控制器驱动）可能没有编译进内核，而是以模块的形式放在硬盘上；内核没有驱动，就读不到硬盘上的驱动模块。初始内存盘解决的就是这个先有鸡还是先有蛋的问题：它是一份随内核一起加载到内存的小型文件系统镜像，里面带着挂载真正根文件系统所需的最小驱动集合和初始化脚本，相当于一个临时启动工具箱。

启动过程因此分成两个阶段：

1. **内核启动并挂载初始内存盘**：GRUB 把内核和初始内存盘镜像加载到内存。内核启动后先把镜像解压成一个临时的、位于内存中的根文件系统，执行其中的初始化脚本（通常是 `/init` 或 `/linuxrc`）。
2. **加载驱动，切换到真正的根文件系统**：临时根文件系统里的脚本加载必要的内核模块（比如存储驱动）。驱动就绪后，内核能识别并挂载硬盘上真正的根文件系统；随后把根目录从临时内存盘切换到硬盘分区（initramfs 常用 `switch_root` 或 `run-init`，早期 initrd 用 `pivot_root`），最后启动真正的 `/sbin/init` 进程。

| 特性 | initrd（传统） | initramfs（现代） |
| --- | --- | --- |
| 本质 | 压缩的文件系统镜像（如 ext2 格式） | gzip 压缩的 cpio 归档（类似 tar 包） |
| 加载方式 | 内核把它解压到独立的 RAM 块设备（`/dev/ram0`） | 内核直接把归档解压到内存文件系统（rootfs / tmpfs），不需要单独的块设备 |
| 当前状态 | 已过时，但内核仍保留兼容支持 | 现代 Linux 发行版的主流做法 |

现在大家口头仍习惯说“initrd”，但绝大多数现代发行版实际用的是 initramfs；Ubuntu 镜像里的 `/casper/initrd` 用的就是 initramfs 格式，文件名仍沿用 initrd。

普通系统的 initramfs 负责找到并挂载硬盘上的根文件系统；Live 系统的 initramfs 里多了一套 casper 脚本，把这一步换成从只读镜像启动、再叠一层可写环境。Ubuntu Live 的启动过程可以拆成六步：

1. 固件加载 U 盘上的 GRUB（UEFI 走 `BOOTX64.EFI`，BIOS 走 MBR/VBR 引导记录）。
2. GRUB 读取菜单配置，把 `vmlinuz` 和 `initrd` 加载到内存，并传入启动参数，其中最关键的是 `boot=casper`。
3. 内核启动后先运行 `initrd` 里的初始化脚本。Ubuntu 的这套脚本由 casper 软件包提供，所以叫“casper 启动”。
4. casper 找到存放根文件系统的介质（U 盘上的 ISO 或分区），把它挂载到 `/cdrom`，再把里面的 `filesystem.squashfs` 挂载成只读的根文件系统。
5. casper 准备可写层 `/cow`：默认是一个 tmpfs（内存文件系统）；然后以 overlayfs 的方式把只读层和可写层合并，挂载为真正的根目录 `/`。
6. 系统启动完成后，第一个 squashfs 挂载点被移动到 `/rofs`，你在终端里能看到它 [34]。

casper 源码里最关键的一行是：

```sh
mount -t overlay -o "upperdir=/cow/upper,lowerdir=$mounts,workdir=/cow/work" "/cow" "$rootmnt"
```

这行命令说明：可写层是 `/cow/upper`，只读层是 `$mounts`（squashfs 的挂载点），工作目录是 `/cow/work`，合并后的视图挂载到根目录 [34]。

![图 3-1 Ubuntu Live 的 overlayfs 结构](/assets/img/posts/usb-boot-live-overlay.png)

*图 3-1 Ubuntu Live 的 overlayfs 结构：只读的 squashfs 作为 lowerdir，可写的 /cow/upper 作为 upperdir，两者合并成根目录 /。*

走读图 3-1：最上面是 U 盘 ISO 里的三个核心文件，其中 `filesystem.squashfs` 被挂载成只读层，进入系统后出现在 `/rofs`。右边是可写层 `/cow/upper`，默认放在 tmpfs 里，也就是内存里；如果启用了持久化，它会被放到 U 盘上的一个分区或文件里。两边的箭头汇到下方的 overlayfs 合并视图：读文件时，upper 里有就从 upper 读，没有就回 lower 读；写文件时，overlayfs 先把 lower 里的文件复制一份到 upper（copy-up），再在 upper 里修改；删除文件则在 upper 里写一个 whiteout 标记，lower 里的原文件保持不动 [35]。这就是“只读镜像 + 可写内存层”能像普通系统一样读写的原因。

squashfs 是一种只读压缩文件系统，支持 zlib、lz4、lzo、xz、zstd 等压缩算法，块大小最大 1 MiB（默认 128 KiB）[36]。它把整个根文件系统压成一个文件，体积小、读取快，适合放在 U 盘或光盘这种只读介质上。代价是不能直接往里写，所以必须叠一层可写层。

### 3.3 持久化 Live：把可写层放到 U 盘

默认的 `/cow` 是 tmpfs。tmpfs 是 Linux 的内存文件系统，文件放在内存里，卸载或断电就没了。所以 Ubuntu Live 默认是“失忆”的：你建的文档、改的设置、装的软件，重启后都不在。

要让改动留下来，需要做两件事：给内核加 `persistent` 启动参数；在 U 盘上准备一个带特定卷标的文件系统或文件，让 casper 把它挂成 `/cow` [34]。

卷标的名字有一个容易踩的坑。很多老教程写的是 `casper-rw`，但 casper 源码里写得很清楚：Ubuntu 20.04 之后默认的持久化卷标是 `writable`，只有在找不到 `writable`、但找到了 `casper-rw` 时才会退回使用旧标签 [34]。所以在新版本上，最稳妥的做法是把持久化分区格式化成 ext4，卷标设为 `writable`；如果你的工具只认 `casper-rw`，它仍然能工作，但要知道这是兼容路径。

持久化可以是一个分区，也可以是一个文件：

- **分区**：用 GParted、GNOME Disks 或命令行在 U 盘上切一个 ext4 分区，卷标设为 `writable`，剩下的空间留给 FAT32 或 ISO 分区。
- **文件**：在 U 盘已有的 FAT32 分区上放一个名为 `writable` 的文件，casper 会用 loop 设备把它挂起来；这种方式不需要改分区表，但文件大小固定，扩容麻烦。
- **指定目录**：启动参数 `persistent-path=` 可以告诉 casper 去哪个目录找持久化文件；`nopersistent` 则强制关闭持久化 [34]。

Rufus 在写 Ubuntu 这类使用 casper 的镜像时会提供一个“持久化分区大小”的滑块；Ventoy 则用插件配置一个后端镜像文件，Ubuntu 用的卷标是 `casper-rw` [30]。工具不同，最后落到 casper 眼里的东西是一样的：一个带卷标的文件系统（通常是 ext4），挂到 `/cow`。

持久化 Live 和“把 Ubuntu 正常装到 U 盘”是两件事，容易混淆：

| 对比项 | 持久化 Live | 完整安装到 U 盘 / 移动固态 |
| --- | --- | --- |
| 根文件系统 | squashfs 只读层 + overlay 可写层 | 普通的 ext4 分区 |
| 内核来源 | 始终来自 ISO 里的 `vmlinuz` | 硬盘上的 `/boot`，可正常升级 |
| 改动保存 | 保存到持久化分区/文件 | 保存到整个系统分区 |
| 空间上限 | 受持久化分区/文件大小限制 | 受 U 盘容量限制 |
| 性能 | 读 squashfs 有解压开销，写 overlay 有 copy-up 开销 | 接近普通硬盘 |
| 适用场景 | 随身试用、应急维护、保留少量设置 | 长期当系统用 |

持久化 Live 的内核升级有一个隐蔽问题：你 `apt upgrade` 装的新内核会写进可写层，但 GRUB 仍然从 ISO 里加载原来的 `vmlinuz`，除非你同时修改启动配置。所以它不适合当长期系统用，长期用请选完整安装（见第 6 章实验 3）。

### 3.4 Windows PE：boot.wim 与内存盘

Windows 这边的临时系统叫 WinPE。Windows 安装程序（Windows Setup）本身是一个可启动的程序，用来安装或升级 Windows [2]；它运行的安装环境就是 WinPE [3]。微软对 WinPE 的定义很直白：一个用来安装、部署和修复 Windows 的小型操作系统，可以分区、应用镜像、抓取镜像、离线修改系统、恢复数据 [1]。

WinPE 的启动方式和 Linux Live 不同。Windows 安装盘里有两个关键文件：

- `sources\boot.wim`：WinPE 镜像。Windows 安装介质里的 `boot.wim` 通常包含 WinPE 基础环境和带 Windows Setup 的安装环境；具体索引号随版本变化，可以用 DISM 查看。
- `sources\install.wim`（或 `install.esd`）：真正的 Windows 系统镜像，里面按索引存放家庭版、专业版等不同版本 [13]。

为什么不把 `setup.exe` 直接塞进 `install.wim`？安装器本身要先在一个能运行的环境里跑起来，而目标镜像要按索引装多个版本、可以被替换和拆分，两者的生命周期不同，所以拆成 `boot.wim`（运行环境）和 `install.wim`（被写入的目标）。

启动时，`bootmgr` 把 `boot.wim` 加载到内存盘里，WinPE 以 `X:` 作为系统盘启动，然后运行 `setup.exe` 进入安装界面 [1][3]。WinPE 完全在内存里运行，不需要硬盘；基础版本 512 MB 内存就能启动，加了驱动、语言包或应用之后需要更多内存 [1]。它对内存的要求里还有一条：从内存盘启动时，物理内存里必须有一块连续区域能放下整个 WIM 镜像 [1]。

WinPE 的“临时”体现在几个硬限制上：

- 重启后所有改动丢失，包括驱动、盘符和注册表改动；要永久修改，必须重新制作 `boot.wim` [1]。
- 从 Windows 10 1803 起，WinPE 连续运行 240 小时会自动重启 shell；更早的版本是 72 小时 [1]。
- 默认用 FAT32 格式，受 FAT32 单文件 4 GB、卷最大 32 GB 的限制 [1]；微软的 MakeWinPEMedia 工具默认也只创建一个 FAT32 分区 [15]。
- 微软明确说它不是通用操作系统，不应用作硬件验证、瘦客户端或嵌入式系统 [1]。

WinPE 里常用的工具包括 `diskpart`（分区）、DISM（Deployment Image Servicing and Management，部署映像服务和管理，用来挂载、应用、拆分镜像）、`bcdboot`（写启动文件）、`wpeinit`（初始化设备和网络）、`notepad`、`cmd` 等；网络、PowerShell、BitLocker 支持属于可选组件 [1]。

Windows 安装盘启动后，`setup.exe` 做的事情可以分成两个阶段 [3]：

1. **WinPE 阶段**：选择语言和安装选项，创建或选择磁盘分区，把 `install.wim` 里的系统文件应用到 Windows 分区，准备好启动信息（写 ESP、写 BCD、在 NVRAM 里注册 Windows Boot Manager）。
2. **首次启动阶段**：重启进入刚装好的系统，完成 offlineServicing（离线服务）和 OOBE（Out-of-Box Experience，开箱体验），创建账户、设置网络，进入桌面。安装进行到哪个阶段，注册表和 `%WINDIR%\Setup\State\State.ini` 里都有对应的状态值 [20]。

![图 3-2 Windows 安装盘的两级启动与安装流程](/assets/img/posts/usb-boot-windows-setup.png)

*图 3-2 Windows 安装盘的两级结构：先用 boot.wim 启动 WinPE，再由 setup.exe 把 install.wim 写到硬盘并写引导。*

走读图 3-2：第一行是阶段一，固件加载 U 盘上的引导程序（UEFI 是 `bootx64.efi`；BIOS 先走 MBR/VBR，再加载 `bootmgr`），引导程序把 `boot.wim` 加载到内存盘 `X:`，WinPE 启动并运行 `setup.exe`。第二行是阶段二，`setup.exe` 在安装界面里让你选磁盘、创建 ESP / MSR / Windows / 恢复分区，然后把 `install.wim` 应用到 NTFS 分区，用 `bcdboot` 把 `bootmgfw.efi` 放进 ESP 并在 NVRAM 里加启动项，最后重启进入 OOBE。底部面板是 U 盘根目录里常见的文件清单：`\EFI\BOOT\BOOTX64.EFI` 和 `\bootmgr` 分别是 UEFI 和 BIOS 的引导程序，`\sources\boot.wim` 是 WinPE + Setup，`\sources\install.wim` 是系统镜像；部分官方介质会用 `install.esd`，或者把大镜像拆成 `install.swm` 分卷。

### 3.5 RAMDisk、tmpfs 与 copy-on-write

这三个概念经常一起出现，容易混。用一句话分别说清：

- **RAMDisk（内存盘）**：把一块内存当作磁盘来用，有一个盘符或设备节点，可以格式化、挂载。WinPE 的 `X:` 就是内存盘，`boot.wim` 被解到里面运行。
- **tmpfs**：Linux 的内存文件系统，挂载后像普通目录一样读写，内容放在内存里。Ubuntu Live 默认把 `/cow` 放在 tmpfs 上。
- **copy-on-write（写时复制）**：一种“读的时候共享，写的时候才复制”的策略。overlayfs 的 copy-up 就是典型实现：lower 里的文件被修改前，先复制到 upper，再改 upper 里的副本 [35]。

它们解决的问题不同：内存盘和 tmpfs 解决“没有硬盘也能跑系统”，copy-on-write 解决“只读镜像上如何做修改”。把它们组合起来，就是 Live 系统的基本架构。

| 对比项 | Ubuntu Live | Windows PE |
| --- | --- | --- |
| 只读系统镜像 | `filesystem.squashfs` | `boot.wim` |
| 运行时系统盘 | overlayfs 合并视图 `/` | 内存盘 `X:` |
| 可写层 | `/cow`（默认 tmpfs） | 内存盘本身 |
| 默认是否保存改动 | 否 | 否 |
| 持久化方式 | `persistent` + `writable` / `casper-rw` 分区或文件 | 无（重新制作 `boot.wim`） |
| 连续运行限制 | 无硬性限制 | 240 小时自动重启 shell |
| 常见工具 | 安装器、GParted、终端 | `diskpart`、DISM、`bcdboot`、注册表编辑器 |

临时系统能跑起来，靠的是镜像格式和文件系统的配合。下一章回到“镜像与文件系统”这一层：ISO、WIM、squashfs 各自是什么，FAT32、exFAT、NTFS、ext4 该怎么选，4 GB 的限制又是从哪来的。

## 4. 镜像与文件系统：4 GB 的坑从哪来

上一章讲到，Ubuntu Live 用 squashfs，Windows 安装盘用 WIM。这一章把“镜像”和“文件系统”这两件事拆开：ISO、WIM、ESD、squashfs 各自是什么；FAT32、exFAT、NTFS、ext4 各自适合放什么；哪些存储介质能直接格式化这些文件系统，哪些不能；为什么 UEFI 启动盘常见 FAT32，为什么 FAT32 又会在 4 GB 这个数字上卡住 `install.wim`。

### 4.1 镜像格式：ISO、WIM、ESD、squashfs

**ISO 9660** 是光盘的文件系统标准。早期的系统镜像就是一个 ISO 9660 文件系统，加上 El Torito 引导记录，刻到光盘上就能启动。后来为了支持大文件和长文件名，又有了 UDF（Universal Disk Format，通用磁盘格式），很多 DVD 和蓝光镜像用 UDF 或 ISO 9660 + UDF 混合格式。

问题在于：光盘镜像的布局和 U 盘的布局不一样。光盘没有分区表，U 盘启动需要 MBR 或 GPT 分区表；直接复制 ISO 里的文件到 U 盘，固件不一定认。于是出现了**混合 ISO**（hybrid ISO，Ubuntu 文档里叫 ISOHybrid）：同一个镜像文件既是合法的 ISO 9660 光盘镜像，又带了一套磁盘分区表和引导代码，写到 U 盘上可以直接启动 [33]。Ubuntu 官方教程里明确说，Rufus 检测到 ISOHybrid 镜像时会让你选择“ISO 镜像模式”或“DD 镜像模式”，默认选 ISO 镜像模式 [33]。

**squashfs** 是 Linux 的只读压缩文件系统，第 3 章已经讲过。它把整个根文件系统压成一个文件，适合放在只读介质上，Ubuntu Live 的 `filesystem.squashfs` 就是它 [36]。

**WIM**（Windows Imaging Format，Windows 映像格式）是微软的文件级镜像格式。一个 WIM 文件里可以放多个“映像索引”（index），每个索引对应一个 Windows 版本，比如家庭版、专业版、教育版；多个索引之间相同的文件只存一份（single instancing），所以把多个版本合并进一个 WIM 不会让体积成倍增加 [12][13]。WIM 支持 XPRESS、LZX、LZMS 等压缩算法，可以用 DISM 挂载、修改、应用，也可以应用到大小不同的分区上 [12]。

**ESD**（Electronic Software Download，电子软件下载）是微软用于电子分发的 WIM 变体，压缩率更高，常见于官方下载渠道和部分安装介质，文件名通常是 `install.esd`。DISM 可以读取和应用 ESD；如果要挂载修改，通常先用 `DISM /Export-Image` 把需要的索引导出成 WIM。ESD 和 WIM 的关系可以理解为“同一种镜像容器的不同压缩/封装档位”，不是两种完全不同的东西。

**SWM**（Split WIM，分卷 WIM）是把一个大 WIM 拆成多个不超过指定大小的文件，文件名依次是 `install.swm`、`install2.swm`……Windows 安装程序只要在 `sources` 目录里看到 `install.swm`，就会自动从分卷安装 [14]。

**IMG / FFU / VHD** 属于另一类：它们更接近“按扇区/按块”的整盘镜像。FFU（Full Flash Update，完整闪存更新）用于工厂或设备刷机，VHD/VHDX 是虚拟磁盘；它们和本文重点的“文件级安装介质”不是一回事，这里只作为镜像版图的一部分提一下 [12]。

### 4.2 WIM 深入：为什么一个文件能装下多个版本

WIM 的关键特性有四个：一个文件装多个版本、相同文件只存一份、可以离线修改、可以按大小拆分。

- **多索引**：`install.wim` 里每个索引是一个独立的 Windows 版本。安装时 `setup.exe` 让你选版本，本质上就是选索引；命令行可以用 `DISM /Get-WimInfo /WimFile:...` 列出所有索引，用 `/Index:N` 指定。
- **单实例化**：不同索引里内容相同的文件只存一份，WIM 用哈希表记录文件内容；所以家庭版和专业版共用的系统文件不会重复占用空间 [12]。
- **可挂载**：用 `DISM /Mount-Image` 把某个索引挂到一个目录，就能像改普通文件夹一样加驱动、加更新、改配置，再用 `/Unmount-Image /Commit` 保存 [13]。
- **可拆分**：用 `DISM /Split-Image` 按大小拆成多个 `.swm`，解决 FAT32 单文件 4 GB 的限制 [14]。

`boot.wim` 也是 WIM，只是里面装的是 WinPE 和 Windows Setup，不是完整的 Windows 系统。Windows 安装盘里同时有 `boot.wim` 和 `install.wim`，分别对应“临时系统”和“目标系统”两个角色。

### 4.3 文件系统：FAT32、exFAT、NTFS、ext4

文件系统决定了分区里的文件怎么组织、单个文件最大能有多大、断电后容不容易坏。下面这张表只列和启动盘、装系统最相关的几项：

| 文件系统 | 单文件上限 | 卷上限 | 日志/权限 | 典型用途 |
| --- | --- | --- | --- | --- |
| FAT32 | 4 GiB − 1 字节 | 2^32 个块（512 B 扇区时约 2 TiB）；Windows 格式化工具限制 32 GB | 无日志、无 ACL | UEFI 启动盘、ESP、小容量 U 盘 |
| exFAT | 2^64 − 1 字节 | 2^32 − 1 个簇 | 无日志、无 ACL | 大容量 U 盘、移动硬盘、Ventoy 主分区 |
| NTFS | 2^64 − 1 字节 | 16 TB（4 KB 簇）到 256 TB（64 KB 簇） | 有日志、有 ACL、支持压缩和加密 | Windows 系统分区、Windows 安装盘（配合 UEFI:NTFS） |
| ext4 | 受块大小限制（常见 16 TB 级） | 1 EiB 级 | 有日志、有 Unix 权限 | Linux 根分区、持久化分区 |

表中 FAT32、exFAT、NTFS 的上限来自微软的文件系统对比文档 [11]；ext4 的数值是文件系统本身的规格，日常使用不需要记具体数字，记住“Linux 根分区和持久化分区用它”就够了。

为什么 UEFI 启动盘常见 FAT32？第 2 章从固件角度讲过一遍，这里从介质角度补全：UEFI 固件内置 FAT 驱动，能直接读 FAT12/16/32；Windows 的 ESP 必须是 FAT32 [4][37]；FAT32 在 Windows、Linux、macOS 上都能读写，兼容性最好。FAT32 的缺点是单文件 4 GiB 和 Windows 格式化工具的 32 GB 卷限制 [1][11]。后一个限制只约束 Windows 自带的格式化界面，用第三方工具或 Linux 的 `mkfs.fat` 可以格式出更大的 FAT32 卷；但 4 GiB 的单文件上限是 FAT32 格式本身决定的，改不了。

“UEFI 是不是只能用 FAT32”这个问题，2.4 节已经从固件角度讲过：UEFI 规范要求固件至少支持 FAT，Windows 要求 ESP 是 FAT32，固件可以额外支持其他文件系统；Rufus 的 UEFI:NTFS 和 Ventoy 的 FAT ESP + exFAT 主分区都是绕道实现 [24][27]。这里只补充介质角度的结论：FAT32 兼容性最好，但不是唯一选择。

### 4.4 存储介质与文件系统：带 FTL 的块设备与裸闪存

前面讲的 FAT32、exFAT、NTFS、ext4 都是“块设备上的文件系统”。能格式化，不等于任何介质都能随便换文件系统。判断一种介质能不能用某个文件系统，主要看五件事。

1. **是否作为普通块设备暴露**。U 盘、SD 卡、eMMC、SSD、NVMe（Non-Volatile Memory Express，非易失性内存主机控制器接口规范）都带有控制器和 FTL（Flash Translation Layer，闪存转换层）。FTL 把 NAND 闪存的擦除块、坏块、磨损均衡和垃圾回收藏在控制器里，对主机呈现为按扇区读写的“假硬盘”：文件系统看到的是线性的 LBA（Logical Block Address，逻辑块地址），不需要知道底层是哪种闪存 [50]。所以这些介质通常可以使用 FAT32、exFAT、NTFS、ext4、XFS、Btrfs 等块设备文件系统（XFS、Btrfs 是 Linux 常用文件系统）。
2. **是否有特殊擦写限制**。裸 NAND（raw NAND）没有 FTL，系统通过 MTD（Memory Technology Device，内存技术设备）子系统直接访问它：读写按擦除块进行（典型擦除块约 128 KiB），改写前必须先擦除整块，擦除次数有限，还会产生坏块 [49]。这种介质不能直接 `mkfs.ext4`，通常要使用 MTD 之上的 UBI（Unsorted Block Images，未排序块映像）和 UBIFS，或者 JFFS2、YAFFS 等面向闪存的文件系统 [49]。NOR/QSPI Flash 容量小、按擦除块写入，通常用来存放 bootloader、固件和分区表，不适合当普通根文件系统。
3. **引导程序是否支持**。即使你能格式化，板子的 BootROM 或 bootloader 也必须能识别这种文件系统或分区布局。以 Jetson 为例：QSPI NOR 里存放的是引导分区（如 `A_cpu-bootloader`、`A_MB1_BCT`）和 QSPI 的分区表/GPT，QSPI 分区配置里的 `filesystem_type` 是 `basic`，也就是 raw 分区，不是 ext4 根目录 [47][48]；根文件系统放在 NVMe、USB、SD 或 eMMC 上 [47][48]。
4. **主机系统和驱动是否支持**。Windows 默认可读写的常见文件系统是 NTFS、exFAT、UDF、FAT32，不能把 ext4 分区当普通盘读写 [11]；FAT32 有单文件 4 GiB 上限；exFAT 适合大容量 U 盘、SD 卡和移动硬盘；ext4 更适合 Linux 系统盘。文件系统本身支持，还要主机有对应驱动才能挂载。
5. **介质类型限制**。光盘通常是 ISO 9660（ECMA-119）或 UDF（ECMA-167 的 profile）[51][52]；磁带是顺序访问介质，使用 LTFS 等面向磁带的格式；只读 ROM 和固化固件不能随便改写。

拿 Jetson 刷机场景对照一下：

| 介质 | 是否块设备（带 FTL） | 能否直接 `mkfs.ext4` | 在 Jetson 上的典型用途 |
| --- | --- | --- | --- |
| NVMe SSD | 是，SSD 控制器带 FTL | 能 | Ubuntu 根分区（APP 分区）[48] |
| U 盘 / SD 卡 | 是，控制器带 FTL | 能 | 刷机工作盘、启动盘、根文件系统 [48] |
| eMMC | 是，控制器带 FTL | 能 | 部分模块的板载存储和根文件系统 [47] |
| QSPI NOR Flash | 否，裸闪存按擦除块访问 | 不能当普通硬盘格式化 | 放 bootloader、UEFI、BCT、QSPI 分区表/GPT [47][48] |
| 裸 NAND | 否，无 FTL | 不能直接 `mkfs.ext4` | 需要 MTD + UBI + UBIFS 或 JFFS2 等 [49] |

一句话：**带 FTL 的块设备（U 盘、SD 卡、eMMC、SSD、NVMe）通常能换多种文件系统，但还要同时看容量、引导方式、驱动和用途；QSPI NOR、裸 NAND、光盘、磁带、只读 ROM 这类介质，并不是什么格式都能刷。** 这也解释了第 2 章 ESP 为什么必须是 FAT32：那是“固件能不能读启动文件”的问题；这一节讲的是“介质本身能不能按块设备来格式化”。两件事经常同时出现，原因不同。

### 4.5 4 GB 限制的来龙去脉

FAT32 的目录项里，文件大小字段是 32 位的，最大只能表示 2^32 − 1 字节，也就是 4 GiB − 1 字节 [11]。单个文件超过这个值，FAT32 根本表达不了。

Windows 11 的 `install.wim` 很容易超过 4 GB：一个镜像里塞了家庭版、专业版、教育版等多个索引，即使有单实例化，总体积也常常在 4 GB 以上。把这样的 ISO 直接解压复制到 FAT32 U 盘，复制到 `install.wim` 时就会失败。

常见的解决办法有四种：

1. **NTFS + UEFI:NTFS（Rufus 的做法）**：把 U 盘格式化成 NTFS，再放一个很小的 FAT 分区和签名的 NTFS 驱动。UEFI 固件先加载驱动，再从 NTFS 分区读取启动文件。这样单文件不再受 4 GB 限制，Windows 安装盘可以直接用 [24]。

2. **拆分 WIM（微软官方做法）**：用 DISM 把 `install.wim` 拆成多个不超过 3.8 GB 的 `.swm` 文件，放到 `sources` 目录。Windows 安装程序会自动识别 `install.swm` 并从分卷安装 [14]。命令示例：

   ```cmd
   Dism /Split-Image /ImageFile:D:\sources\install.wim /SWMFile:E:\sources\install.swm /FileSize:3800
   ```

   这里 `D:` 是挂载后的 ISO，`E:` 是 U 盘；拆分后要确认所有 `.swm` 文件都在 `sources` 目录里。

3. **使用 ESD 或高压缩镜像**：官方介质有时直接提供 `install.esd`，体积通常比同内容的 WIM 小，很多版本能落在 4 GB 以内；也可以用 DISM 把 WIM 导出为 ESD（`/Compress:recovery`），代价是压缩/解压更慢，而且后续修改不如 WIM 方便。

4. **用 Ventoy**：Ventoy 的主分区默认是 exFAT，支持大于 4 GB 的 ISO 文件，直接把 ISO 拷进去就能启动，不需要解包 [25]。

选哪种取决于你的场景：用 Rufus 做 Windows 安装盘，它会自动处理；手动做盘，拆分 WIM 最稳妥；一个 U 盘要放多个系统，Ventoy 最省事。

### 4.6 下载后先校验：SHA-256 与 GPG

镜像下载不完整、被中间人替换、或者下错了版本，都会表现为各种奇怪的启动失败。先校验再写盘，可以排除这一类问题。

Ubuntu 官方发布页会提供 `SHA256SUMS` 和对应的签名文件 `SHA256SUMS.gpg`。在 Linux 上可以这样校验：

```bash
sha256sum -c SHA256SUMS --ignore-missing
gpg --keyid-format long --verify SHA256SUMS.gpg SHA256SUMS
```

在 Windows 上可以用 `certutil` 计算 SHA-256，再和官网给出的值逐字比对：

```cmd
certutil -hashfile ubuntu-26.04.1-desktop-amd64.iso SHA256
```

Windows 11 镜像可以在微软下载页面或安装介质里看到版本信息，下载后同样建议比对哈希；如果拿到的介质来自第三方，至少要用 `DISM /Get-WimInfo` 确认 `install.wim` 里的版本和索引是否符合预期 [13]。校验通过只能说明文件完整，不能说明来源可信；来源可信靠的是从官方站点下载并验证签名。

镜像和文件系统的边界清楚了，工具的选择就有了依据。下一章讲 Rufus、Ventoy、`dd` 和手动分区，到底对 U 盘做了什么。

## 5. 制作工具与原理：Rufus、Ventoy、dd 到底做了什么

前面几章讲的是启动链和镜像格式。这一章回到你手里的工具：把一个 ISO 变成可启动 U 盘，本质上只有两条路——把文件解包复制并重建引导，或者把镜像原样按块写入。Rufus、Ventoy、`dd`、Windows 的 Media Creation Tool，都是这两条路的不同包装。

### 5.1 两条路线：解包复制与按块写入

**路线一：解包复制（ISO 模式）**。工具先在 U 盘上创建分区、格式化文件系统，再把 ISO 里的文件解压复制进去，最后在 U 盘上安装引导程序（BIOS 的 MBR/VBR 引导代码、UEFI 的 `\EFI\BOOT\BOOTX64.EFI` 等）。写完后 U 盘仍然是一个普通文件系统，你可以往里加文件、改启动配置、留出空间做持久化分区。Rufus 的 ISO 镜像模式、多数传统“制作启动盘”工具、以及手动复制文件，都属于这条路 [24][40]。

**路线二：按块写入（DD 模式）**。工具把 ISO 文件从头到尾按字节写到 U 盘的块设备上，不关心里面是什么文件系统。写完后 U 盘的布局就是 ISO 里带的布局：分区表、引导代码、文件系统全部原样复制。这条路要求 ISO 是混合 ISO，否则写进去的镜像在 U 盘上无法启动 [33][40]。

| 对比项 | ISO 模式（解包复制） | DD 模式（按块写入） |
| --- | --- | --- |
| 写进去的是什么 | ISO 里的文件和重新安装的引导程序 | ISO 的原始字节 |
| U 盘文件系统 | 工具创建（FAT32 / NTFS / exFAT） | 镜像自带（常见是 ISO 9660 + 混合分区表） |
| Windows 能否直接浏览 | 能 | 通常不能，可能提示格式化 |
| 能否加文件 / 做持久化 | 能 | 不能（除非镜像本身支持） |
| 是否要求混合 ISO | 不要求 | 要求 |
| 典型场景 | Windows 安装盘、Ubuntu 启动盘 | 树莓派 `.img`、Armbian、OpenBSD、特殊定制镜像 |

Rufus 的作者在 FAQ 里专门解释过为什么默认推荐 ISO 模式：DD 模式写完后 Windows 往往读不了 U 盘上的 Linux 分区，用户会以为盘坏了；DD 模式不能加额外文件、不能做持久化分区、不能做启动时的介质校验；用 GPT 方案时，DD 写入还可能因为 U 盘容量和镜像大小不一致而破坏备份 GPT 表 [24]。DD 模式不是“更高级”，它是 ISO 模式不适用时的兜底。

### 5.2 dd：写镜像与复制文件的区别

`dd` 是类 Unix 系统上的块设备复制工具，Linux 和 macOS 都有。它不认文件系统，只认字节。下面以 Linux 为例，把 ISO 写到 U 盘整盘设备：

```bash
lsblk
sudo dd if=ubuntu-26.04.1-desktop-amd64.iso of=/dev/sdX bs=4M status=progress conv=fsync
```

macOS 上设备名不同：先用 `diskutil list` 找到 U 盘，再写 `/dev/rdiskN`（原始设备），块大小写作 `bs=4m`，其余思路相同。

这里有三个容易出错的点：

- **写整盘设备，不是分区**：`of=` 后面用 `/dev/sdX`，不要写 `/dev/sdX1`。写到分区上，分区表和引导代码不会按镜像的布局写进去，BIOS 很可能找不到启动代码 [40]。
- **先确认设备名**。`lsblk` 看容量、型号、挂载点；U 盘上的分区要先卸载。写错设备会把内置硬盘的数据一起抹掉。
- **写完要落盘**：用 `conv=fsync` 或 `sync`，确保数据真正写进 U 盘再拔；`status=progress` 只显示进度，不保证写完。

“直接复制文件到 U 盘”和 `dd` 的区别在于：复制文件只是在已有文件系统里新增文件，不会改 MBR 引导代码，不会设置活动分区，也不会安装 BIOS 阶段的引导程序。对于纯 UEFI 启动，如果 U 盘是 FAT32、ISO 内容完整、`\EFI\BOOT\BOOTX64.EFI` 存在，复制文件有时确实能启动 [40]；但 BIOS 启动需要 MBR 引导代码和活动分区标记，单纯复制文件不够 [22][40]。`dd` 把镜像里已经做好的引导代码、分区表和文件系统一起写进去，所以混合 ISO 用 `dd` 最省事；代价是 U 盘变成镜像的样子，不能再当普通 U 盘用。

### 5.3 Rufus：ISO 模式、DD 模式、Windows To Go

Rufus 是 Windows 上的开源 U 盘写入工具，当前版本 4.16（2026 年 11 月 17 日发布），支持 Windows 8 及以上，GPLv3 许可 [23]。它的界面选项对应了前面几章的概念：

- **设备（Device）**：选择目标 U 盘。Rufus 默认只列可移动设备，避免误选内置硬盘 [24]。
- **引导选择（Boot selection）**：选择 ISO 或镜像文件。
- **分区方案（Partition scheme）**：MBR 或 GPT。给老机器或需要 BIOS/UEFI 双启动的 U 盘，通常选 MBR；纯 UEFI 机器可以选 GPT。
- **目标系统（Target system）**：BIOS（或 UEFI-CSM）与 UEFI（非 CSM）二选一。
- **文件系统（File system）**：FAT32、NTFS、exFAT 等。选 Windows ISO 且 `install.wim` 超过 4 GB 时，Rufus 会改用 NTFS 并启用 UEFI:NTFS。
- **持久化分区大小**：写 Ubuntu 等使用 casper 的镜像时，Rufus 会提供滑块，在 U 盘上切出一块持久化空间。

Rufus 的三种写入方式：

1. **ISO 镜像模式**：默认模式。解包 ISO、重建引导；对 ISOHybrid 镜像，Rufus 会弹窗让你确认用 ISO 模式还是 DD 模式，默认 ISO 模式 [33]。
2. **DD 镜像模式**：按块写入。ISO 模式写出来的盘启动失败时，可以重做一次并选 DD 模式 [24]。
3. **Windows To Go 模式**：把完整 Windows 安装到 USB 移动硬盘，做成可以带着走的系统。微软在 Windows 10 2004 及之后移除了 Windows To Go 功能 [17]，但 Rufus 仍然提供这个模式。它对介质要求很高：Rufus 的 FAQ 说，Windows To Go 创建过程涉及大量随机小文件写入，普通 U 盘的随机写速度往往撑不住；如果创建过程超过 20 分钟，说明这块盘不适合跑 Windows To Go [24]。

### 5.4 Ventoy：把 ISO 当虚拟光驱

Ventoy 的思路和 Rufus 不同：它不需要你每次重写 U 盘，而是先在 U 盘上安装一次引导器，之后把 ISO 文件直接拷进去就能启动。当前版本 1.1.19（2026 年 12 月 4 日发布）[25]。

Ventoy 安装后会创建两个分区 [27]：

- **Part 1**：主数据分区，默认 exFAT，用来放 ISO / WIM / IMG / VHD(x) / EFI 文件；也可以当普通 U 盘存文件。可以手动重新格式化为 FAT32、NTFS、UDF、XFS、Btrfs、ext2/3/4，但选 XFS/ext 后 Windows 无法读取，也不能用来安装 Windows [27]。
- **Part 2**：32 MB 的 FAT 分区，放 Ventoy 自己的 EFI 文件；这是为了满足 UEFI 对 FAT 启动分区的要求 [27]。
- 两个分区之前还留了 1 MB 间隙，用来放 Legacy BIOS 的引导代码 [27]。

启动时，Ventoy 的引导器（基于 GRUB2）会递归扫描 U 盘上的镜像文件，按字母顺序列在菜单里；选中某个 ISO 后，Ventoy 把 ISO 文件模拟成一块虚拟光驱，让 ISO 自带的引导程序以为自己在从光盘启动 [29]。Windows 官方 ISO 还可以用 WIMBOOT 模式启动：在菜单里按 `w` 或 `Ctrl+W` 切换，Ventoy 直接加载 ISO 里的 `boot.wim`，绕过部分固件对虚拟光驱兼容性的问题 [29]。

Ventoy 的扩展能力包括：

- **持久化**：通过 `ventoy.json` 或图形化工具 VentoyPlugson 配置后端镜像文件，Ubuntu 用的卷标是 `casper-rw`，启动时 Ventoy 会提示选择是否使用持久化 [30]。
- **Secure Boot**：同 2.5 节，Ventoy 第一次启动需要在 MokManager 里注册密钥，1.1.13 及之后因为 CA 2023 变更需要重新注册 [28]。
- **自动安装、菜单主题、密码保护、注入文件**等插件，普通用户可以先不碰。

Ventoy 的代价是多了引导器这一层：有些 ISO 在别的工具上能启动，在 Ventoy 上可能因为固件兼容性失败，这时可以试 WIMBOOT 模式或换 Rufus 验证镜像本身是否可启动 [29]。

### 5.5 其他常见工具

**Windows 的 Media Creation Tool** 是微软官方工具，用来下载 Windows 11 并制作 U 盘或 DVD 安装介质。它的优点是来源官方、步骤少；限制是只能在 Windows 上运行，且微软说明它只能为 x64 处理器创建安装介质，不能用于基于 ARM 的 PC；需要 ARM64 介质时，微软另外提供了 Arm64 ISO 下载页 [44]。

**balenaEtcher** 是跨平台的镜像写入工具，界面简单，适合写 Linux 等混合 ISO；它本质上是按块写入，不提供 Rufus 那样的分区方案、文件系统选择和持久化选项。写 Windows 安装盘时，优先用 Rufus、Ventoy 或 Media Creation Tool。

**mkusb** 是 Ubuntu 社区常用的持久化 Live 制作工具，能自动处理 casper 持久化分区；**Win32DiskImager** 适合写 `.img` 镜像；**Raspberry Pi Imager** 适合给树莓派写系统卡。它们各自解决特定场景，底层仍然是第 5.1 节的两条路线。

PXE/iPXE 网络启动和 WDS/MDT 批量部署也属于“固件 → 引导程序 → 镜像”的链路，只是把镜像来源从 U 盘换成网络；它们涉及服务器配置，不在本文范围内，需要时另找资料。

| 工具 | 平台 | 写入方式 | 多 ISO | 持久化 | 适合场景 |
| --- | --- | --- | --- | --- | --- |
| Rufus | Windows | ISO / DD / Windows To Go | 否（一个盘一个镜像） | 部分镜像支持 | 单系统安装盘、Windows 安装盘 |
| Ventoy | Windows / Linux | 安装一次，拷贝 ISO | 是 | 插件支持 | 多系统随身盘 |
| Media Creation Tool | Windows | 官方写入 | 否 | 否 | 官方 Windows 11 安装盘 |
| balenaEtcher | Windows / macOS / Linux | 按块写入 | 否 | 否 | Linux 混合 ISO |
| `dd` | Linux / macOS | 按块写入 | 否 | 否 | 命令行、脚本、`.img` 镜像 |
| `diskpart` + 复制 | Windows | 手动分区 + 复制 | 否 | 手动 | 理解原理、修复启动盘 |

### 5.6 手动做启动盘：分区、格式化、引导记录、激活分区

理解原理之后，可以手动做一次启动盘。以 Windows 的 `diskpart` 为例，目标是一个 FAT32 的 MBR U 盘：

```cmd
diskpart
list disk
select disk 2
clean
convert mbr
create partition primary
active
format fs=fat32 quick
assign letter=U
exit
```

逐条解释：`list disk` 列出所有磁盘，按容量确认哪一块是 U 盘；`select disk 2` 选中它（数字只是示例，实际以你的 `list disk` 为准）；`clean` 清空分区表和引导扇区；`convert mbr` 写入 MBR 分区表；`create partition primary` 创建一个主分区；`active` 把该分区标记为活动分区，告诉 BIOS 从这里找引导程序 [22]；`format fs=fat32 quick` 格式化成 FAT32；`assign letter=U` 分配盘符，方便后面复制文件。

注意两个前提：Windows 自带的 FAT32 格式化上限是 32 GB，U 盘容量超过 32 GB 时 `format fs=fat32` 可能失败，这种情况用第三方工具格式化，或改用 NTFS/exFAT 加 UEFI:NTFS，或直接用 Ventoy [1][11]；`clean` 会清空整块盘，执行前再确认一次 `select disk` 的编号。

注意 `active` 只是“标记”，它不会检查分区里有没有启动文件；如果标了一个空分区为活动分区，电脑可能直接启动失败 [22]。对 UEFI 启动来说，`active` 不是必需的；固件会按回退路径找 FAT 分区里的 `\EFI\BOOT\BOOTX64.EFI` [7][40]。把 ISO 内容复制进去后，Windows 安装盘就做好了；微软官方的手动制作步骤也是格式化 FAT32、标记活动分区、复制全部文件 [14]。

Linux 下可以用 `parted` / `lsblk` / `mkfs.fat` 做同样的事。先卸载自动挂载的分区（如果已经挂载）：`sudo umount /dev/sdX*`。

```bash
lsblk
sudo parted /dev/sdX mklabel msdos
sudo parted /dev/sdX mkpart primary fat32 1MiB 100%
sudo parted /dev/sdX set 1 boot on
sudo mkfs.fat -F 32 /dev/sdX1
sudo mount /dev/sdX1 /mnt
sudo cp -r /path/to/iso/* /mnt/
sudo umount /mnt
```

如果是纯 UEFI 的 GPT 盘，把 `mklabel msdos` 换成 `mklabel gpt`，分区时创建 ESP（例如 `mkpart ESP fat32 1MiB 512MiB`，`set 1 esp on`），再把文件复制进去。BIOS 启动还需要额外的 MBR 引导代码（例如 `syslinux` 的 `mbr.bin`），只复制文件不够 [40]。

### 5.7 安全与风险

- **选错盘是最大的风险**。写盘前拔掉其他 U 盘和移动硬盘，按容量和型号确认目标；`diskpart clean` 和 `dd` 都不会问你“确定吗”。
- **改固件设置前备份 BitLocker 恢复密钥**。切换 Secure Boot、CSM、启动顺序都可能触发 BitLocker 恢复；密钥不在手边会很麻烦。
- **Secure Boot 优先用官方签名介质**。Ubuntu、Windows 官方镜像、Ventoy（注册密钥后）都能在 Secure Boot 开启时启动；只有自己改过的引导文件才需要考虑临时关闭 Secure Boot，装完再打开。
- **U 盘的随机写速度比顺序速度重要**。做 Windows To Go 或持久化 Live 时，大量小文件写入会暴露 U 盘的真实性能 [24]。
- **介质选购**：容量按用途选，单系统 8 GB 足够，多 ISO 或持久化建议 16 GB 以上；优先 USB 3.x 移动固态或口碑好的 U 盘，避开虚标容量的“扩容盘”；新盘可以用 H2testw、f3 之类工具做一次全盘写入校验，确认没有坏块或掉盘；TF 卡加读卡器只适合临时用，长期做启动盘或系统盘容易掉速、掉盘。
- **UASP**：USB Attached SCSI Protocol，USB 附加 SCSI 协议，是 USB 3.0 之后的一种传输协议；移动固态和硬盘盒支持 UASP 时，随机读写和队列深度通常比传统 BOT 协议好，做 Windows To Go 或持久化 Live 时差别明显。
- **写错盘之后**：如果只是把启动盘写到了不用的 U 盘，用 `diskpart` 的 `clean` 或 Rufus 的“非启动盘”模式重建分区即可；如果写到了内置硬盘，立即停止写入，用备份恢复数据，必要时找专业数据恢复。

工具的原理讲完了，该动手了。下一章用五个实验把前面讲的概念在真实系统里看一遍。

## 6. 动手实验：五个由浅入深的练习

第 5 章说工具只有两条路线：解包复制并重建引导，或者按块写入。这一章在真实介质上把这两条路线和前面的概念验证一遍。五个实验从简单到复杂：实验一、四需要 U 盘，实验二需要虚拟机软件和 Windows 11 ISO，实验三需要 64 GB 以上移动固态硬盘（可跳过），实验五用一个不用的 U 盘或虚拟机里的空磁盘。每个实验都给出“预期看到什么”和“怎么判断自己做对了”。

> **警告**：写盘、清空分区、安装系统都会不可逆地删除数据。开始之前：备份 U 盘和目标硬盘上的重要文件；确认目标设备的容量和型号；在虚拟机里练手时，不要挂载真实硬盘。下面所有命令里的 `/dev/sdX`、`disk 2`、`D:` 都是示例，以你机器上的实际设备为准。

### 6.1 实验一：用 Rufus 做 Ubuntu Live 盘，观察 /rofs 与 /cow

**准备**：一个 8 GB 以上的 U 盘（Ubuntu 26.04.1 桌面版 ISO 为 5.9 GB [32]）、Rufus 4.16 [23]、Ubuntu 26.04.1 LTS 桌面版 ISO [31]。

**步骤**：

1. 从 `releases.ubuntu.com/26.04/` 下载 ISO，按第 4.6 节的方法校验 SHA-256。
2. 打开 Rufus，确认“设备”是目标 U 盘；在“引导选择”里选中 ISO；分区方案保持默认（通常为 MBR），目标系统保持默认；点击“开始”。
3. Rufus 检测到 ISOHybrid 镜像时会弹窗，选择“以 ISO 镜像模式写入（推荐）”，确认警告后等待写入完成 [33]。
4. 把 U 盘插到目标电脑，开机按一次性启动菜单键，选择带 `UEFI:` 前缀的 U 盘条目（如果机器只支持 Legacy，选不带前缀的条目）。在 GRUB 菜单里选“Try Ubuntu”。

**观察**：进入 Live 桌面后打开终端，依次执行：

```bash
lsblk -o NAME,SIZE,TYPE,FSTYPE,LABEL,MOUNTPOINTS
cat /proc/cmdline
findmnt /
findmnt /rofs /cow /cdrom
df -h /
```

预期会看到类似这样的结构（设备名和挂载点顺序随版本略有差异）：

- 用 Rufus 的 ISO 镜像模式写入时，U 盘是一个 FAT32 分区（`lsblk` 里显示 `vfat`），挂载在 `/cdrom`；
- 如果改用 DD 模式写入，`lsblk` 里可能显示 `iso9660` 或多个分区，`/cdrom` 的类型也会跟着变；
- `/rofs` 是 `squashfs`，来自 ISO 里的 `filesystem.squashfs`；
- `/cow` 是 `tmpfs`，也就是内存；
- `/` 是 `overlay`，挂载选项里能看到 `lowerdir=/rofs`、`upperdir=/cow/upper`、`workdir=/cow/work` 这样的字段。

**验证“改动不保存”**：在桌面或主目录新建一个文件，例如 `touch ~/live-test.txt`，再执行 `sudo touch /usr/local/live-test`（往系统目录写，验证 overlay 可写）。重启后选择直接启动硬盘上的系统（或再次进入 Live），文件都不在了。原因在第 3.3 节：`/cow` 在内存里。

**判读要点**：如果 `findmnt /` 显示的不是 overlay，或者 `/rofs` 不存在，先确认你启动的是官方 Live 镜像而不是安装到硬盘的系统；如果 `/cow` 显示的是 ext4 分区，说明你启动时带了 `persistent` 参数并且 U 盘上有 `writable` 或 `casper-rw` 分区/文件。这个实验把第 2 章的 UEFI 启动、第 3 章的 overlayfs、第 4 章的 squashfs 串在了一起。

### 6.2 实验二：在虚拟机里看 Windows 安装盘的 WinPE

**准备**：VirtualBox、VMware 或 Hyper-V；4 GB 以上内存、2 个虚拟 CPU、64 GB 虚拟磁盘；Windows 11 26H2 的 x64 ISO [44]。如果要装 Windows 11，虚拟机需要启用 UEFI、Secure Boot 和虚拟 TPM；只观察 WinPE 的话，不启用 TPM 也能进到安装界面。

**步骤**：

1. 新建虚拟机，把 ISO 挂到虚拟光驱，从光驱启动。出现“Press any key to boot from CD or DVD”时按任意键。

2. 进入 Windows 安装界面后按 `Shift+F10` 打开命令提示符。如果没反应，说明该版本默认关闭了安装界面的诊断命令提示符；可以在启动 `setup.exe` 时加 `/DiagnosticPrompt Enable`（Windows 11 24H2 起支持），或者直接用 WinPE 维护盘启动 [16]。

3. 在命令提示符里执行：

   ```cmd
   ver
   diskpart
   list disk
   list vol
   exit
   dism /Get-WimInfo /WimFile:D:\sources\install.wim
   ```

   这里的 `D:` 是挂载 ISO 的虚拟光驱盘符，实际盘符可以用 `diskpart` 的 `list vol` 看卷标确认；如果介质里是 `install.esd`，把文件名换掉即可。

**预期**：

- `ver` 显示 Windows 版本号，说明你正运行在 WinPE 环境里；
- `list disk` 能看到那块 64 GB 的虚拟磁盘，通常是空的；
- `list vol` 能看到 `X:`（WinPE 的内存盘）和光驱盘符；
- `dism /Get-WimInfo` 列出 `install.wim` 里的索引，比如 Windows 11 Home、Windows 11 Pro 等 [13]。

**判读要点**：`X:` 不是硬盘，而是 WinPE 从 `boot.wim` 解出来的内存盘；安装界面里的“选择磁盘、新建分区、格式化”最终都会通过 WinPE 里的工具落到那块 64 GB 虚拟磁盘上。你可以试着在 WinPE 里执行 `dir X:\`，看看 `Windows`、`Program Files`、`sources` 这些目录；它们都来自 `boot.wim`，重启后对 `X:` 的改动都会消失 [1]。

**进阶：把 Windows 11 装完**。如果虚拟机启用了 UEFI、Secure Boot 和虚拟 TPM，可以继续走完安装流程：选择语言和键盘，点“现在安装”，选择“自定义：仅安装 Windows”，选中那块未分配的 64 GB 虚拟磁盘，点“下一步”，安装程序会自动创建 ESP、MSR、Windows 和 Recovery 分区；在版本列表里选一个索引（例如 Windows 11 Pro），等待文件复制和重启。重启后进入 OOBE，按提示创建账户。装完后在磁盘管理里应该能看到 2.4 节和图 2-2 讲的那几个分区（ESP、MSR、Windows、Recovery），这就把图 3-2 的两个阶段都走完了 [3][4]。如果虚拟机没有虚拟 TPM 或 Secure Boot，安装程序会在检查兼容性时停下，这时退回“只观察 WinPE”即可 [10]。

### 6.3 实验三：把 Ubuntu 装到移动固态硬盘

**准备**：一块 64 GB 以上的 USB 移动固态硬盘（SSD + USB 3 硬盘盒，或成品移动固态），备份里面的数据；第 6.1 节做好的 Ubuntu Live 盘。

**步骤**（两种做法选一种）：

- **在物理机上装**：拆掉或断开内置硬盘（如果是台式机），或者进 Live 桌面后用 GParted 确认目标盘是移动固态；运行安装器，选择手动分区（新版安装器通常写作 Manual partitioning，旧版叫 Something else；以实际界面为准），在移动固态上创建 ESP（512 MB，FAT32）和 ext4 根分区（剩余空间），把“引导器安装位置”选为移动固态，然后安装。
- **在虚拟机里装**（更安全）：用 VirtualBox 的 `VBoxManage internalcommands createrawvmdk -filename ssd.vmdk -rawdisk \\.\PhysicalDriveN` 把移动固态映射成虚拟盘，挂到虚拟机里，从 Live ISO 启动，安装到这块虚拟盘。这样不会误伤内置硬盘。

**验证**：装完后从移动固态启动，进入系统后执行：

```bash
lsblk -f
findmnt /
uname -r
```

这次 `/` 应该是 ext4 分区，而不是 overlay；`/rofs` 和 `/cow` 不存在；你可以正常 `sudo apt update && sudo apt upgrade`，内核升级也会写进 `/boot`。这说明它已经从“临时系统”变成了“完整安装”。

**判读要点**：如果启动后进了 GRUB 命令行或找不到系统，先检查固件启动模式（UEFI 还是 Legacy）、Secure Boot 是否开启、ESP 是否在移动固态上；如果系统能启动但很慢，瓶颈通常在 U 盘的随机读写性能，而不是 CPU。移动固态的 UASP 支持和 USB 3.x 接口会明显影响体验。

### 6.4 实验四：用 Ventoy 做一个多 ISO 启动盘

**准备**：一个 16 GB 以上的 U 盘（要放 Ubuntu 5.9 GB + Windows 11 ISO，8 GB 不够）、Ventoy 1.1.19 [25]。

**步骤**：

1. 在 Windows 上运行 `Ventoy2Disk.exe`，选中目标 U 盘，分区样式选 MBR，点击“安装”。安装会清空 U 盘，并创建第 5.4 节讲的两个分区 [27]。

2. 把 `ubuntu-26.04.1-desktop-amd64.iso`、Windows 11 ISO、MemTest86 之类的镜像拷到 U 盘根目录或任意子目录；Ventoy 会递归扫描并按字母顺序列出 [26]。

3. 重启目标电脑，从 U 盘启动，进入 Ventoy 菜单。选 Ubuntu 镜像，确认能进入 Live 桌面；再选 Windows 11 ISO，先按默认模式启动，如果失败，回到菜单按 `w` 切换到 WIMBOOT 模式再试 [29]。

4. 持久化（可选）：先在 Linux 或 WSL 里创建后端镜像文件，命名为 `ubuntu-persist.dat`：

   ```bash
   dd if=/dev/zero of=ubuntu-persist.dat bs=1M count=4096 status=progress
   mkfs.ext4 -F -L casper-rw ubuntu-persist.dat
   ```

   把生成的 `ubuntu-persist.dat` 拷到 U 盘的 `/persistence/` 目录。Ventoy 的 Ubuntu 持久化沿用旧卷标 `casper-rw`；casper 找不到 `writable` 时会回退使用它 [30][34]。然后用 VentoyPlugson 配置 `ventoy.json`，或在 U 盘根目录建 `/ventoy/ventoy.json`，加入：

   ```json
   {
     "persistence": [
       {
         "image": "/ubuntu-26.04.1-desktop-amd64.iso",
         "backend": "/persistence/ubuntu-persist.dat"
       }
     ]
   }
   ```

   启动 Ubuntu 时 Ventoy 会弹出提示，选择使用持久化；进入系统后用 `findmnt /cow` 确认 `/cow` 已经是 ext4，再新建文件、重启验证文件还在 [30]。

**Secure Boot**：如果目标机器开启了 Secure Boot，第一次启动 Ventoy 会出现蓝底的 MokManager 界面，按提示选择“从磁盘注册密钥”，选中 Ventoy 的 FAT 分区里的证书文件，确认后重启 [28]。如果仍然报错，检查固件里是否允许 Microsoft 第三方 UEFI CA。

**判读要点**：Ventoy 能启动，说明它的引导器和虚拟光驱机制工作正常；某个 ISO 在 Ventoy 上失败、在 Rufus 上成功，说明问题更可能出在 Ventoy 与这个 ISO/固件的兼容性，先试 WIMBOOT，再考虑换工具。

### 6.5 实验五：用 diskpart 和 lsblk 手动分区

**准备**：一个不用的 U 盘，或一块虚拟机里的空磁盘。这个实验会清空分区表。

**Windows 侧**（在管理员命令提示符里）：

```cmd
diskpart
list disk
select disk 2
clean
convert mbr
create partition primary
active
format fs=fat32 quick
assign letter=U
list partition
exit
```

`list partition` 里应该能看到一个主分区，`Active` 列有 `*`。然后可以把第 6.1 节里 ISO 的内容复制到 `U:`（Windows 10/11 可以直接右键挂载 ISO 后复制），再重启虚拟机或目标机器，看能否从 U 盘启动。

**Linux 侧**（用 `lsblk` 确认设备；先 `sudo umount /dev/sdX*` 卸载已挂载的分区）：

```bash
lsblk
sudo parted /dev/sdX print
sudo parted /dev/sdX mklabel msdos
sudo parted /dev/sdX mkpart primary fat32 1MiB 100%
sudo parted /dev/sdX set 1 boot on
sudo mkfs.fat -F 32 /dev/sdX1
lsblk -f
```

把 `mklabel msdos` 换成 `mklabel gpt`、把分区类型换成 ESP（`mkpart ESP fat32 1MiB 512MiB`、`set 1 esp on`），就是 UEFI/GPT 方案。用 `parted /dev/sdX print` 确认 `Partition Table` 是 `msdos` 还是 `gpt`，用 `lsblk -f` 确认文件系统是 `vfat`。

**判读要点**：MBR + 活动分区 + FAT32 + 完整的启动文件，是 BIOS 和 UEFI 都能启动的组合；纯 UEFI 只需要 FAT 分区和 `\EFI\BOOT\BOOTX64.EFI`；GPT + FAT32 ESP 适合纯 UEFI。把其中任何一个条件去掉（比如 MBR 盘没设活动分区、U 盘不是 FAT、缺 `BOOTX64.EFI`），启动就会失败，这正是第 7 章排障表的来源。

五个实验做下来，你应该见过启动失败的各种样子了。下一章把这些现象整理成排障表：遇到问题时，按什么顺序查。

## 7. 刷机实战：症状、根因与处置

前六章把原理和实验都走了一遍。这一章换一个方向：从故障现象倒推原因。遇到启动失败时，最忌讳的是反复重做 U 盘；按层次从上往下查，通常几分钟就能定位到问题出在固件、引导、镜像还是驱动。

### 7.1 排障顺序：从外到内四步

1. **固件层**：机器是 UEFI 还是 Legacy？CSM 开没开？Secure Boot 开没开？启动菜单里选的是不是对应模式的条目？启动顺序和一次性启动菜单有没有生效？
2. **引导层**：U 盘是不是 FAT32？有没有 `\EFI\BOOT\BOOTX64.EFI`（UEFI）或 `bootmgr` + 活动分区（BIOS）？BCD 在不在？
3. **镜像与介质层**：ISO 校验通过没有？写入模式对不对（ISO 还是 DD）？有没有碰到 FAT32 4 GB 限制？U 盘本身有没有坏块或掉盘？
4. **驱动与硬件层**：安装程序认不认硬盘（存储驱动）？显卡能不能点亮（`nomodeset`）？内存够不够？CPU/TPM 满不满足 Windows 11 要求？

这四步对应第 2、3、4 章的层次。下面把常见症状整理成表，方便直接查。

### 7.2 症状、根因与处置

表中“固件 / 引导 / 镜像 / 驱动”分别对应 7.1 节的固件层、引导层、镜像与介质层、驱动与硬件层。

| 层 | 症状 | 可能根因 | 处置 |
| --- | --- | --- | --- |
| 固件/引导 | 开机直接进原系统，启动菜单里看不到 U 盘 | U 盘不可启动；启动顺序不对；Windows 快速启动让按键窗口太短；USB 口或固件禁用了 USB 启动 | 换一个 USB 口重试；开机连按 F12 / F11 / Esc 调出一次性启动菜单；在 Windows 里选“重启”而不是“关机”再开机；确认镜像写盘成功；进固件确认 USB boot 没有被禁用 |
| 固件 | 按 F2 / F12 没反应，直接进了 Windows | 快速启动跳过了固件按键窗口；按键太晚或长按；功能键处于媒体键模式；无线键盘未被固件识别 | 用“重启”而不是“关机”再试；开机后每秒轻按一次，不要长按；笔记本试 Fn+F2 / Fn+F12；换有线 USB 键盘；Windows 能启动时走“设置 → 系统 → 恢复 → 高级启动 → UEFI 固件设置”，或按 F12 进菜单再选 BIOS Setup [57] |
| 固件 | 启动菜单里同一个 U 盘出现两个条目 | 固件同时提供 UEFI 和 Legacy 两种启动路径 | 装 Windows 11 选带 `UEFI:` 的条目；老机器选 Legacy；安装完成后保持同一模式启动 [6] |
| 引导 | `Verification failed: (0x1A) Security Violation` 或 Secure Boot 报错 | Secure Boot 拦截了未签名、签名过期或被吊销的引导程序 | 优先换官方签名镜像；Ventoy 按提示注册 MOK；更新 Rufus / Ventoy 到支持 CA 2023 的版本；检查固件是否允许 Microsoft 第三方 UEFI CA；万不得已再临时关闭 Secure Boot，装完恢复 [9][28] |
| 固件/硬件 | “This PC doesn't meet Windows 11 requirements” | 缺 TPM 2.0、Secure Boot、内存不足 4 GB、CPU 不在支持列表 | 进固件打开 TPM（Intel PTT / AMD fTPM）、Secure Boot、UEFI 模式；硬件确实不支持就改装 Linux（Windows 10 已于 2025 年 10 月 14 日结束支持 [18]）；不建议用绕过工具硬装 [10] |
| 镜像 | 复制 `install.wim` 时提示文件过大 | FAT32 单文件上限 4 GiB | 用 Rufus 让它自动转 NTFS + UEFI:NTFS；用 DISM 拆成 `install.swm`；或改用 Ventoy 的 exFAT 主分区 [14][24] |
| 驱动 | Windows 安装程序找不到硬盘或分区 | 缺存储控制器驱动（Intel VMD（Volume Management Device，卷管理设备）/ RST（Rapid Storage Technology，快速存储技术）、NVMe、RAID） | 在固件里关闭 VMD 或把 SATA 模式改为 AHCI；在安装界面点“加载驱动程序”并插入厂商驱动；或按 7.5 节把驱动注入 `boot.wim`；确认硬盘接触良好 [1] |
| 引导 | “Windows cannot be installed to this disk” 或 GPT/MBR 相关报错 | 固件启动模式与目标盘分区表不匹配 | UEFI 启动就用 GPT，Legacy 启动就用 MBR；用 `diskpart` 的 `clean` / `convert` 转换（会清空数据）；转换前备份 [5][6] |
| 驱动 | Ubuntu Live 启动黑屏、卡 logo | 显卡驱动不兼容；镜像损坏；U 盘写入失败 | GRUB 菜单选“Ubuntu (safe graphics)”；按 `e` 在 `linux` 行末尾加 `nomodeset`；校验 ISO；换 USB 口或重写 U 盘 |
| 镜像 | U 盘写完后 Windows 提示“需要格式化”，容量变小 | DD 模式写入了混合 ISO，Windows 不认识 U 盘上的 ISO 9660 / 多分区布局 | 正常现象；用完在 `diskpart` 里 `clean` 再重建分区即可恢复 [40] |
| 引导 | Ventoy 选中 ISO 后黑屏或报错 | Ventoy 虚拟光驱与固件/ISO 兼容性问题 | 回到菜单按 `w` 用 WIMBOOT 模式；更新 Ventoy；用 Rufus 验证同一个 ISO 是否能启动；换 USB 口 [29] |
| 驱动 | WinPE 里没有网络或看不到硬盘 | WinPE 镜像缺少对应驱动 | 按 7.5 节用 DISM 把网卡/存储驱动注入 `boot.wim`；或使用厂商提供的 WinPE；临时用 USB 网卡或手机 USB 共享网络 [1] |
| 引导 | 安装完重启又进安装界面 | U 盘仍排在启动顺序前面；或引导文件没写进硬盘 | 拔掉 U 盘；进固件把硬盘调到第一；用安装盘启动后按 7.4 节重建引导（如用 `bcdboot` 把启动文件写回 ESP）[7] |
| 固件 | 改完固件设置后 BitLocker 要求恢复密钥 | 固件改动触发 BitLocker 恢复流程 | 改设置前备份 48 位恢复密钥或暂停 BitLocker；密钥通常保存在微软账户里 |
| 固件 | 旧电脑只支持 Legacy，UEFI 启动盘起不来 | 固件没有 UEFI 或 CSM 被关闭 | 用 MBR 分区方案 + BIOS 目标重新制作启动盘；FAT32 加活动分区 [14][22] |
| 驱动/硬件 | WinPE 启动失败或报内存不足 | WinPE 基础版需要 512 MB 内存，且需要一块连续内存放下整个 `boot.wim` | 加内存；换精简版 WinPE；确认固件没有预留过多内存 [1] |
| 驱动/硬件 | Ubuntu Live 明显卡顿 | Ubuntu 26.04 官方建议 6 GB 内存 | 加内存；换 Xubuntu、Lubuntu 等轻量版本；关闭不必要的应用 [32] |

### 7.3 刷机前的检查清单

动手前花五分钟做这几件事，能省掉后面几小时：

- **备份**：U 盘和目标硬盘上的重要文件先拷走；Windows 用户确认 BitLocker 恢复密钥已经备份或已暂停 BitLocker。
- **确认目标盘**：用 `diskpart` 的 `list disk`（Windows）或 `lsblk`（Linux）按容量和型号确认目标设备；写盘时拔掉其他 U 盘和移动硬盘。
- **确认固件模式**：Windows 里按 `Win+R` 运行 `msinfo32`，看“BIOS 模式”是 UEFI 还是 Legacy，“安全启动状态”是开还是关；Linux 里用 `mokutil --sb-state`、`efibootmgr -v`、`lsblk` 查看。
- **校验镜像**：核对 SHA-256；Windows 镜像再用 `DISM /Get-WimInfo` 确认版本和索引 [13]。
- **准备后手**：另一个 U 盘存驱动、网卡驱动、备份；确认能进固件设置；知道怎么改启动顺序。
- **记录原状态**：原系统的激活方式、Wi-Fi 和存储控制器型号、分区布局（`diskpart list partition` 或 `lsblk -f`），装完可能需要。

### 7.4 装完起不来：先判断，再修引导

装完系统进不去，先别急着重装。按 7.1 节的顺序确认：固件模式和安装时一致、目标盘分区表匹配、引导文件在正确的位置。确认之后，按系统选修复路径。

**Windows：用安装盘或 WinRE 重建引导** 1. 用 Windows 安装盘启动，在安装界面按 `Shift+F10` 打开命令提示符；或者进入 WinRE（开机连续失败两次会自动进入，也可以在 Windows 里按住 Shift 点“重启”→“疑难解答”→“高级选项”）[45]。
2. 用 `diskpart` 的 `list vol` 找到两个分区：装 Windows 的那个分区（记作 `X:`）和 ESP（UEFI，FAT32，记作 `S:`）或活动分区（BIOS）。WinPE 里盘符不一定是 `C:`，不要照抄教程里的 `C:`。
3. 执行 `bcdboot X:\Windows /s S: /f UEFI`（BIOS 用 `/f BIOS`，双启动用 `/f ALL`），把启动文件写进 ESP 并创建 BCD 存储；UEFI 下它还会在 NVRAM 里注册 Windows Boot Manager [7]。
4. 如果是分区表或活动分区的问题，用 `diskpart` 检查分区类型和活动标记；UEFI 启动要求 GPT，Legacy 启动要求 MBR 加活动分区 [5][22]。
5. 重启，进固件确认启动顺序里硬盘排在 U 盘前面。

**Linux：用 Live 盘重装 GRUB** 1. 用 Ubuntu Live 盘启动，打开终端，用 `lsblk -f` 找到原系统的根分区（ext4）和 ESP（vfat）。
2. 挂载根分区并 chroot（下面的 `sdX2` 是根分区，`sdX1` 是 ESP，以 `lsblk -f` 为准）：
   ```bash
   sudo mount /dev/sdX2 /mnt
   sudo mount /dev/sdX1 /mnt/boot/efi
   for d in dev dev/pts proc sys run; do sudo mount --bind /$d /mnt/$d; done
   sudo chroot /mnt
   grub-install --target=x86_64-efi --efi-directory=/boot/efi --bootloader-id=ubuntu
   update-grub
   exit
   ```
3. 如果不想手动 chroot，可以用 Boot Repair 工具，在 Live 桌面里按提示选择“Recommended repair”；它会挂载系统、重装 GRUB 并更新菜单。
4. 双系统下 GRUB 菜单里没有 Windows 条目时，先在 Ubuntu 里确认能读到 Windows 的 ESP，再执行 `sudo update-grub`；如果仍然没有，检查 `/etc/default/grub` 里的 `GRUB_DISABLE_OS_PROBER` 设置 [46]。

**先判断是不是引导问题**：如果开机直接进固件界面、屏幕提示 `No bootable device`，多半是固件没找到引导文件；如果出现 GRUB 命令行或 `grub>` 提示符，说明 GRUB 起来了但配置或分区找不到；如果出现 Windows 徽标后蓝屏，问题更可能在驱动或系统文件，不在引导链。不同现象对应不同层，先定位再动手。

### 7.5 给 WinPE 注入存储驱动（可选）

如果 Windows 安装程序或 WinPE 看不到硬盘，除了在固件里改 VMD/AHCI，还可以把驱动注入 `boot.wim`。步骤（在 Windows 上以管理员身份运行 DISM）：

```cmd
Dism /Get-WimInfo /WimFile:C:\media\sources\boot.wim
Dism /Mount-Image /ImageFile:C:\media\sources\boot.wim /Index:2 /MountDir:C:\mount
Dism /Add-Driver /Image:C:\mount /Driver:D:\drivers /Recurse
Dism /Unmount-Image /MountDir:C:\mount /Commit
```

`C:\media` 是解压后的安装介质，`D:\drivers` 是驱动目录（里面是 `.inf` 文件）。`/Index` 要选带 Windows Setup 的那个索引，具体编号先用 `/Get-WimInfo` 确认；不确定时给两个索引都注入一遍。改完后重新制作启动盘，或者把改好的 `boot.wim` 替换回 U 盘的 `sources` 目录 [1][13]。注入驱动会增加镜像体积，也会让启动稍微变慢，只加缺的驱动即可。

### 7.6 双系统：共用 ESP 与启动顺序

在同一块硬盘上装 Windows + Ubuntu 时，记住四件事：

- **安装顺序**：先装 Windows，再装 Ubuntu。Windows 安装程序会创建 ESP、MSR、Windows 和 Recovery 分区；Ubuntu 安装器会复用已有的 ESP，把 `\EFI\ubuntu\` 放进去，不会覆盖 `\EFI\Microsoft\` [46]。
- **共用 ESP**：一块盘上不要建两个 ESP，额外的 ESP 可能让 Windows 无法启动；两个系统各自在 ESP 里占一个目录，靠固件启动项或 GRUB 菜单选择 [46]。
- **快速启动与休眠**：Windows 的快速启动（Fast Startup）会让“关机”变成混合休眠，共享的 NTFS 分区和 ESP 在 Linux 读写时可能损坏；装 Linux 前在 Windows 里关闭快速启动，必要时用管理员命令 `powercfg /H off` 关闭休眠 [46]。
- **BitLocker 与启动顺序**：Windows 11 可能默认开启设备加密；改 Secure Boot、CSM 或启动顺序会触发 BitLocker 恢复，改之前备份恢复密钥或暂停 BitLocker。通过 GRUB 链式启动 Windows 可能触发 BitLocker 恢复，更稳的做法是从固件启动菜单直接选 Windows Boot Manager [46]。

### 7.7 Windows 本地账户与登录恢复：新建管理员账户

前面几节解决的是“系统起不来”；这一节处理“系统起来了，但登录不进去”。Windows 的本地账户和本地组存放在 SAM（Security Accounts Manager，安全账户管理器）数据库里，本地登录由 LSA（Local Security Authority，本地安全机构）对照 SAM 校验 [55]。密码忘了、唯一的管理员账户进不去时，可以在恢复环境里借助系统权限新建一个本地管理员账户。先说明正常创建账户的方法，再讲恢复环境下的做法和边界。

#### 7.7.1 正常创建本地账户

Windows 11 的图形界面路径是“设置 → 账户 → 其他用户 → 添加账户”。命令行方式（在已登录的 Windows 上，以管理员身份打开命令提示符）：

```cmd
net user alice * /add
net localgroup administrators alice /add
```

`net user` 用来添加、修改、删除本地或域用户账户；`*` 表示交互式输入密码，输入时不回显 [53]。新账户默认是标准用户，`net localgroup administrators alice /add` 把它加入本地 Administrators 组后才是管理员 [56]。可以用 `net localgroup administrators` 查看当前管理员组成员；如果提示找不到组，先运行 `net localgroup` 看本机上的实际组名（中文系统可能显示为“管理员”或“Administrators”）。

内置的 Administrator 账户 SID 以 `-500` 结尾；Windows 安装程序默认禁用它，并另外创建一个属于 Administrators 组的本地账户 [54]。需要启用内置 Administrator 时，可以执行：

```cmd
net user administrator /active:yes
net user administrator *
```

第二条命令用于设置密码。`net user` 创建的是本地账户，只在本机有效；Microsoft 账户由微软在线验证，密码重置走微软账户的恢复流程，两者不要混在一起 [55]。

#### 7.7.2 关键区别：WinPE 里的 net user 管不到硬盘上的 Windows

用安装 U 盘启动到 WinPE、按 `Shift+F10` 打开命令提示符，或者进入 WinRE（Windows Recovery Environment，Windows 恢复环境）的命令提示符，直接运行 `net user`，改的是这个临时系统自己的 SAM（在内存里），重启就没了；硬盘上那套 Windows 的账户不会变化。原因是 `net user` 操作的是“当前正在运行的系统”的本地 SAM，而 WinPE/WinRE 的系统盘是内存盘 `X:`，不是 `C:\Windows` [1][45][53][55]。

要让命令作用于硬盘上的 Windows，有两条路：让命令在已安装的 Windows 里以 SYSTEM 权限运行（下一节），或者用第三方工具离线编辑 `C:\Windows\System32\config\SAM`（7.7.4 节）。

#### 7.7.3 通过 U 盘恢复环境获得 SYSTEM 命令提示符

思路：从安装 U 盘启动 WinPE，把登录界面的“辅助功能”程序 `utilman.exe` 临时替换成 `cmd.exe`；重启回到登录界面后，点击辅助功能图标，Windows 会以 SYSTEM 权限启动这个“辅助功能”程序，于是得到一个 SYSTEM 命令提示符，再用 `net user` 新建管理员账户。`sethc.exe`（粘滞键，连按五次 Shift）是同样的原理。

**步骤**：

1. 准备一个与目标系统版本相近的 Windows 安装 U 盘，从 U 盘启动，在安装界面按 `Shift+F10` 打开命令提示符。如果按了没反应，按 6.2 节的方法启用 `/DiagnosticPrompt Enable`，或者直接用 WinPE 维护盘启动。

2. 确认硬盘上 Windows 分区的盘符。WinPE 里盘符不一定是 `C:`：

   ```cmd
   diskpart
   list vol
   exit
   ```

   根据卷标和容量找到装 Windows 的分区，下面假设是 `C:`。

3. 备份并替换辅助功能程序：

   ```cmd
   C:
   cd \Windows\System32
   ren utilman.exe utilman.exe.bak
   copy cmd.exe utilman.exe
   ```

4. 重启电脑（可以执行 `wpeutil reboot`），回到 Windows 登录界面。点击右下角的“辅助功能”图标（如果替换的是 `sethc.exe`，就连按五次 Shift），会弹出命令提示符。

5. 在命令提示符里新建本地账户并加入管理员组：

   ```cmd
   net user recover * /add
   net localgroup administrators recover /add
   ```

   然后用 `recover` 账户登录。登录后可以在“设置 → 账户”里改密码、把账户改成 Microsoft 账户，或者用完后删除临时账户。

6. **恢复原文件**：再次从 U 盘启动进入 WinPE，执行：

   ```cmd
   C:
   cd \Windows\System32
   del utilman.exe
   ren utilman.exe.bak utilman.exe
   ```

   确认 `utilman.exe` 已经恢复。如果不恢复，任何人在这台电脑的登录界面点一下辅助功能就能拿到 SYSTEM 权限，等于留了一个后门。

#### 7.7.4 离线 SAM 方法与边界

如果不想替换登录界面程序，也可以用第三方工具离线修改 SAM。常见的有 Linux Live 里的 `chntpw`、WinPE 里的 `NTPWEdit`：挂载 Windows 分区后，清空或修改本地账户密码，或把账户加入管理员组。它们直接改 SAM 文件，不经过 Windows 的账户管理接口；不同版本功能不同，有的只支持清空/修改密码和提升权限，不一定能完整新建账户。操作前备份 `C:\Windows\System32\config\SAM`，改完正常关机；SAM 损坏可能导致所有本地账户无法登录 [55]。

无论用哪种方法，都有几个边界：

- **BitLocker / 设备加密**：系统盘被 BitLocker 加密时，WinPE 读不到 `C:`，替换文件也无从谈起；从 U 盘启动或改动引导还可能触发 BitLocker 恢复，先确认手上有 48 位恢复密钥。
- **不恢复密码**：这类方法创建的是新账户，不会告诉你原账户的密码；原账户的 EFS 加密文件、证书、浏览器配置仍属于原账户的 SID，新账户不能直接继承。
- **安全策略**：部分企业设备启用了 WDAC/AppLocker、EDR 或登录限制，`cmd.exe` 可能被拦截，操作也可能触发安全告警；不同 Windows 版本的行为有差异，先在自己的虚拟机里验证。
- **授权**：这只适用于自己的设备或获得明确授权的设备。绕过登录验证属于安全边界操作，不要用在别人的电脑上。

| 方法 | 命令在哪运行 | 作用对象 | 能否新建管理员 | 适用场景 |
| --- | --- | --- | --- | --- |
| 设置 / 控制面板 | 已登录的 Windows | 本机 SAM | 能 | 正常管理账户 |
| 管理员命令提示符的 `net user` | 已登录的 Windows | 本机 SAM | 能 | 已知管理员密码，补建账户 |
| WinPE / WinRE 里的 `net user` | 临时系统 | 临时系统自己的 SAM | 不能影响硬盘系统 | 常见误区 |
| 替换 `utilman.exe` / `sethc.exe` 后得到的 SYSTEM 命令提示符 | 已安装 Windows 的登录界面 | 本机 SAM | 能 | 本地账户密码忘了、需要临时管理员 |
| 离线 SAM 工具（chntpw / NTPWEdit） | Linux Live / WinPE | 硬盘上的 SAM 文件 | 视工具而定 | 清空/修改密码、提升权限 |

> **警告**：这一节的方法会绕过 Windows 登录验证。只在自己的设备或获得明确授权的设备上操作；操作前备份 BitLocker 恢复密钥，操作后确认 `utilman.exe` / `sethc.exe` 已恢复原样；企业设备可能触发审计或安全告警。

### 7.8 延伸到手机刷机：同一套模型

手机刷机和 PC 装系统看起来是两件事，底层模型却高度相似。Android 设备的启动由厂商的 bootloader 负责：它初始化内存、校验 `boot` / `recovery` 等分区、在 A/B 双槽设备上选择当前槽位，然后加载 `boot.img`（内核 + ramdisk）启动系统 [42]。

把 PC 上的概念映射过去：

| PC 上的概念 | 手机上的对应物 |
| --- | --- |
| 固件（BIOS / UEFI） | 厂商 bootloader（可进入 fastboot / Odin / 下载模式） |
| 引导程序（GRUB / bootmgr） | bootloader 的启动逻辑、recovery 里的引导 |
| 临时系统（Live / WinPE） | recovery（TWRP 等）或 `fastboot boot` 临时启动的 ramdisk |
| 系统镜像（install.wim / squashfs） | `boot.img`、`system.img`、`vendor.img`、`super.img` |
| 安装器写分区 | `fastboot flash <分区> <镜像>` |
| 从 U 盘启动不写盘 | `fastboot boot <镜像>`（加载到内存启动，不写入分区） |
| 双分区冗余与回退 | A/B 无缝更新：两个槽位，更新写非活动槽，启动失败自动回退 [41] |
| 厂商刷机工具 / 固件级恢复 | Odin、SP Flash Tool、EDL（9008）等厂商专用模式 |

A/B 槽位的设计值得多看一眼。设备正常运行在 A 槽时，系统更新会把新版本写到 B 槽；写完后把 B 槽标记为可启动并设为活动槽，重启尝试从 B 槽启动；如果 B 槽起不来，bootloader 会把活动槽切回 A 槽 [41]。这和 PC 上“保留一个可启动的旧系统/恢复分区”的思路一致，只是手机把它做成了标准化的双份分区。

嵌入式开发板（比如 Jetson）刷机也是同一套模型：QSPI NOR 放 bootloader、UEFI、BCT（Boot Configuration Table，启动配置表）和分区表，NVMe / SD / USB / eMMC 放根文件系统；刷机工具按分区配置分别写这两类介质 [47][48]。不要把 QSPI 当成普通硬盘去 `mkfs.ext4`，也不要用 PC 上的“把 U 盘格式化成 ext4”的思路去处理裸 NAND [49]。

手机刷机的风险也比 PC 高：解锁 bootloader 通常会清空数据；刷错分区或刷入不匹配的固件可能变砖；A/B 设备刷写时要确认当前槽位；厂商的 EDL/9008 模式不是公开标准，不同厂商的工具和授权方式不同。原理相同，操作前更要确认镜像来源和设备型号。

排障表、引导修复、账户恢复和手机刷机的对照都在这一章了。最后一章把整份文档收成一张知识地图、常见问题和自测题。

## 8. 知识地图、FAQ 与自测

前面七章从一次装机场景出发，走过了固件、引导、临时系统、镜像、文件系统、工具和排障。这一章把内容收成一张地图、一组常见问题和一套自测题，方便你以后查漏补缺。

### 8.1 一张知识地图

```text
启动与系统部署
├─ 固件与引导
│  ├─ BIOS：MBR 引导代码（440 字节）→ 活动分区 VBR → bootmgr → BCD → winload.exe
│  ├─ UEFI：NVRAM 启动项 → ESP（FAT32）→ bootmgfw.efi → BCD → winload.efi
│  ├─ 分区表：MBR（4 主分区、2 TiB）vs GPT（128 分区、18 EB、保护性 MBR、备份表）
│  ├─ ESP：FAT32、类型 GUID C12A7328-…、默认回退路径 \EFI\BOOT\BOOTX64.EFI
│  └─ Secure Boot：PK / KEK / db / dbx、shim / MOK、CA 2011 → CA 2023
├─ 临时系统
│  ├─ Linux Live：vmlinuz + initrd + casper + filesystem.squashfs
│  │  └─ overlayfs：lowerdir=/rofs、upperdir=/cow/upper、workdir=/cow/work
│  ├─ 持久化 Live：persistent + writable（旧版 casper-rw）分区或文件
│  └─ WinPE：boot.wim → 内存盘 X: → setup.exe / diskpart / DISM / bcdboot
├─ 镜像与文件系统
│  ├─ 镜像：ISO 9660 / hybrid ISO、squashfs、WIM、ESD、SWM、IMG / FFU / VHD
│  ├─ 文件系统：FAT32（4 GiB 单文件）、exFAT、NTFS、ext4
│  └─ 存储介质：带 FTL 的块设备（U 盘 / SD / eMMC / SSD / NVMe）vs 裸闪存（MTD / UBI / UBIFS / QSPI NOR）
├─ 工具
│  ├─ Rufus：ISO 模式 / DD 模式 / Windows To Go / UEFI:NTFS / 持久化滑块
│  ├─ Ventoy：两个分区、虚拟光驱启动 ISO、WIMBOOT、持久化插件、Secure Boot MOK
│  └─ dd / diskpart / bcdboot / DISM / Media Creation Tool
└─ 实践
   ├─ Windows 安装、Ubuntu 安装、移动固态安装
   ├─ 引导修复（bcdboot、WinRE、chroot 重装 GRUB、Boot Repair）
   ├─ 双系统（共用 ESP、快速启动、BitLocker）
   ├─ Windows 账户恢复（SAM、net user、utilman / SYSTEM）
   └─ 手机刷机（bootloader、recovery、fastboot、A/B 槽位）
```

用这张地图自查的方法：对每个分支，试着说出“输入是什么、处理过程是什么、输出到哪里”。比如“UEFI 引导”这一支：输入是固件和磁盘上的 ESP，处理是按 NVRAM 启动项或回退路径加载 `.efi` 文件，输出是 Windows Boot Manager 或 GRUB；说不出来就回到对应章节。

### 8.2 学习路径与资料

建议按“机制 → 工具 → 实践”的顺序：

1. **机制**：第 2 章（固件、分区、Secure Boot）、第 3 章（Live 与 WinPE）、第 4 章（镜像与文件系统）。遇到不懂的术语，先查附录 A 的术语表。
2. **工具**：第 5 章。重点理解 ISO 模式与 DD 模式的分工，以及 Rufus、Ventoy 各自的取舍。
3. **实践**：第 6 章的五个实验。没有备用 U 盘时，至少把实验 2（虚拟机看 WinPE）和实验 5（虚拟机手动分区）做完。
4. **排障**：第 7 章的表。遇到具体问题时，先按 7.1 节的四层顺序定位，再查表；装完起不来、要装双系统或找回本地账户，看 7.4–7.7 节。

不在本文范围的内容：PXE/iPXE 网络启动与 WDS/MDT 批量部署、固件（BIOS/UEFI）更新、系统迁移与整盘备份。它们都建立在同一套“固件 → 引导程序 → 镜像”的链路上，但各自涉及服务器配置、厂商工具或额外的断电风险，需要时再单独查官方文档。

一手资料优先看这些：

- 微软 Learn：Windows PE、Windows Setup、UEFI/GPT 分区、BCDBoot、Secure Boot、Windows 11 要求 [1][3][4][7][9][10]。
- Ubuntu：26.04.1 发布页、Rufus 制作教程、casper 源码 [31][33][34]。
- Linux 内核文档：overlayfs、squashfs [35][36]。
- Rufus 官网与 FAQ、Ventoy 官方文档 [23][24][25]–[30]。
- Android AOSP：Bootloader 概述、A/B 无缝更新 [41][42]。
- 存储介质与文件系统：Linux 内核 UBIFS 文档、FTL 条目、ECMA-119、UDF、NVIDIA Jetson 分区与刷机指南 [47]–[52]。

### 8.3 常见问题 FAQ

**Q1：Live 盘和“把系统装到 U 盘”有什么区别？**
Live 盘每次从只读镜像启动，改动默认在内存里；装到 U 盘是把系统文件写到 U 盘的 ext4/NTFS 分区，有独立的 `/boot` 和内核，可以升级，关机后改动还在。前者适合试用和修复，后者适合长期使用（见 3.3 节的对比表）。

**Q2：Ubuntu Live 加了** **`persistent`** **还是没保存，为什么？**
先确认启动参数真的传进去了（`cat /proc/cmdline` 里要有 `persistent`），再确认 U 盘上有卷标为 `writable`（或旧版 `casper-rw`）的 ext4 分区或文件 [34]。如果用的是 Rufus，检查写盘时持久化分区滑块是不是 0；如果用的是 Ventoy，检查 `ventoy.json` 里的 `backend` 路径和 `image` 路径是否匹配 [30]。

**Q3：32 GB 的 U 盘做 Windows 安装盘，为什么还提示文件太大？**
限制来自 FAT32 的单文件 4 GiB 上限，和 U 盘总容量无关 [11]。用 Rufus 让它自动转 NTFS + UEFI:NTFS，或者把 `install.wim` 拆成 `install.swm`，或者改用 Ventoy 的 exFAT 主分区 [14][24]。

**Q4：Rufus 的 ISO 模式和 DD 模式怎么选？**
默认选 ISO 模式；ISO 模式写出来的盘启动失败，再重做一次选 DD 模式 [24]。`.img` 镜像（树莓派、Armbian 等）通常只能用 DD 模式。Windows 安装盘用 ISO 模式或 Rufus 的默认流程即可；DD 模式写完后 Windows 读不了 U 盘是正常现象。

**Q5：Ventoy 会不会影响 U 盘正常存文件？**
不会。Ventoy 的主分区（Part 1）默认是 exFAT，可以像普通 U 盘一样存文件；Part 2 只有 32 MB，放 Ventoy 自己的 EFI 文件，不要动它 [27]。升级 Ventoy 不会破坏主分区里的文件 [26]。

**Q6：Secure Boot 开着，能启动 Ubuntu 和 Ventoy 吗？**
Ubuntu 官方镜像带微软第三方 CA 签名的 shim、发行版签名的 GRUB 和内核，通常可以直接启动 [43]。Ventoy 1.0.76 起支持 Secure Boot，第一次启动需要在 MokManager 里注册密钥 [28]。如果机器是 Secured-core PC（微软的安全核心电脑认证机型），可能没有预置 Microsoft 第三方 UEFI CA，需要在固件里打开或改用官方签名的安装盘。

**Q7：UEFI 必须用 GPT 吗？MBR 的盘还能用吗？**
Windows 在 UEFI 模式下启动时，系统盘必须是 GPT；数据盘可以是 MBR [5]。UEFI 规范本身允许 MBR + 0xEF 分区，但 Windows 不支持从这种盘做 UEFI 启动。已经有 MBR 的 Windows 系统，可以用 `MBR2GPT` 转换，或者备份后重装。

**Q8：WinPE 能当日常系统用吗？**
不能。微软明确说 WinPE 不是通用操作系统，只用于部署和恢复；它默认重启丢失改动，连续运行 240 小时会自动重启 shell，默认 FAT32 还有 4 GB / 32 GB 限制 [1]。要随身 Windows，用 Rufus 的 Windows To Go 模式，或直接把 Windows 装到移动固态。

**Q9：Windows To Go 还能用吗？**
微软在 Windows 10 2004 及之后移除了 Windows To Go 功能 [17]，但 Rufus 仍然提供“Windows To Go”模式 [24]。它对 U 盘要求很高，需要随机读写性能接近 SSD 的移动硬盘；普通 U 盘做出来会很卡，创建过程超过 20 分钟通常说明介质不合适 [24]。

**Q10：装完 Windows 后，U 盘里的** **`install.wim`** **还要留着吗？**
不需要。安装完成后系统文件已经写到硬盘，U 盘可以格式化回普通存储盘；建议保留原始 ISO 文件，以后修复系统、做新启动盘或给别人装系统时还能用。

**Q11：为什么 Jetson 的 QSPI 不能** **`mkfs.ext4`** **，NVMe 却可以？**
QSPI NOR 是裸闪存，没有 FTL，按擦除块访问；Jetson 的分区布局把它当作存放 bootloader、BCT 和分区表的引导介质 [47][48]。NVMe SSD 带控制器和 FTL，对主机是普通块设备，所以可以分区、格式化 ext4 并作为根文件系统 [48][50]。

**Q12：用 U 盘启动到 WinPE，为什么** **`net user`** **建不了硬盘上 Windows 的账户？** WinPE 里的 `net user` 操作的是 WinPE 自己内存盘里的 SAM，重启就没了，和硬盘上的 Windows 无关 [1][53][55]。要新建硬盘系统上的管理员账户，得让命令在已安装的 Windows 里以 SYSTEM 权限运行（例如 7.7 节的 utilman 方法），或者用离线 SAM 工具直接改硬盘上的 SAM 文件。

**Q13：开机按 F2 进不去固件设置，F12 也进不去怎么办？** 先改用“重启”而不是“关机”，开机后每秒轻按一次；笔记本加按 Fn；无线键盘换有线 USB 键盘。仍然不行时，如果 Windows 能启动，走“设置 → 系统 → 恢复 → 高级启动 → UEFI 固件设置”；或者按 F12 进一次性启动菜单，选里面的 BIOS Setup [57]。

### 8.4 五句话总结

1. 一次启动经过四层：固件 → 引导程序 → 临时系统 → 镜像与文件系统。
2. BIOS 从 MBR 扇区执行引导代码；UEFI 从 FAT 分区加载 EFI 程序，Windows 要求 GPT 系统盘 + FAT32 ESP。
3. Ubuntu Live 用 squashfs + overlayfs（`/rofs` 只读层 + `/cow` 可写层），WinPE 用 `boot.wim` + 内存盘 `X:`；两者默认都不保存改动。
4. 4 GB 限制来自 FAT32 的 32 位文件大小字段；解法是 NTFS + UEFI:NTFS、拆 `install.swm`、转 ESD 或改用 Ventoy。
5. 工具只有两条路线：解包复制并重建引导（ISO 模式）和按块写入（DD 模式）；排障按固件 → 引导 → 镜像 → 驱动四层查。

### 8.5 自测题

先自己回答，再看后面的要点。

1. UEFI 固件在 NVRAM 没有启动项时，会去 FAT 分区的哪个路径找 x64 引导程序？
2. MBR 磁盘最多有几个主分区？2 TiB 的限制是怎么算出来的？
3. 为什么 Windows 的 ESP 必须是 FAT32？UEFI 是否只能从 FAT32 启动？
4. Ubuntu Live 的 `/cow` 默认是什么？持久化时卷标是什么？
5. WinPE 的 `X:` 是什么？重启后对 `X:` 的改动去哪了？
6. `boot.wim` 和 `install.wim` 各是什么角色？
7. FAT32 单文件上限是多少？Windows 安装盘遇到 `install.wim` 超限有哪几种解法？
8. Rufus 的 ISO 模式和 DD 模式差别在哪？什么时候用 DD？
9. Ventoy 为什么能一个 U 盘放多个 ISO？它的主分区默认是什么文件系统？
10. 开机找不到 U 盘，按哪四层排查？

**参考答案要点**：

1. `\EFI\BOOT\BOOTX64.EFI`（x64；IA32 是 `BOOTIA32.EFI`，ARM64 是 `BOOTAA64.EFI`）[7][38]。
2. 4 个主分区；32 位 LBA × 512 字节 = 2^32 × 512 = 2 TiB [5][39]。
3. UEFI 规范要求固件至少支持 FAT，Windows 要求 ESP 为 FAT32；UEFI 不是只能从 FAT32 启动，固件可带其他文件系统驱动，Rufus 的 UEFI:NTFS 和 Ventoy 的 FAT ESP + exFAT 主分区都是例子 [24][27][37]。
4. 默认是 tmpfs（内存）；持久化默认卷标是 `writable`，找不到时退回 `casper-rw` [34]。
5. `X:` 是 WinPE 从 `boot.wim` 解出来的内存盘；重启后改动丢失，要永久修改得重新制作 `boot.wim` [1]。
6. `boot.wim` 是 WinPE / Windows Setup 的临时系统镜像；`install.wim` 是真正的 Windows 系统镜像，按索引存放不同版本 [1][13]。
7. 4 GiB − 1 字节；解法有 NTFS + UEFI:NTFS、拆 `install.swm`、转 ESD/高压缩镜像、用 Ventoy 的 exFAT 主分区 [11][14][24][25]。
8. ISO 模式解包文件并重建引导，U 盘可读可加文件；DD 模式按块写入混合 ISO，U 盘布局随镜像，Windows 通常读不了；ISO 模式失败、写 `.img` 镜像或特殊镜像时用 DD [24][40]。
9. Ventoy 安装一次引导器，启动时把 ISO 模拟成虚拟光驱；主分区默认 exFAT，另有 32 MB FAT 分区放 EFI 文件 [27][29]。
10. 固件层（UEFI/Legacy、Secure Boot、启动顺序）→ 引导层（FAT32、`BOOTX64.EFI`、`bootmgr`、活动分区、BCD）→ 镜像与介质层（校验、写入模式、4 GB 限制）→ 驱动与硬件层（存储驱动、显卡、内存、TPM）。

地图、FAQ 和自测都在这一章了。附录 A 是术语表，附录 B 是编号参考资料；遇到不熟的词或想追来源时再翻。

## 9. 附录

### 附录 A 术语表

“首见”列是术语第一次在正文中解释或出现的章号，方便回查。

| 术语 | 首见 | 一句话解释 |
| --- | --- | --- |
| 固件（firmware） | 1 | 主板上负责上电初始化和启动设备选择的程序 |
| POST | 2 | Power-On Self-Test，加电自检 |
| EC | 2 | Embedded Controller，嵌入式控制器，负责键盘、电池、风扇等低速外设与电源时序 |
| BIOS | 1 | Basic Input/Output System，传统固件标准，从磁盘扇区执行引导代码 |
| UEFI | 1 | Unified Extensible Firmware Interface，现代固件标准，从 FAT 分区加载 EFI 程序 |
| MBR | 2 | Master Boot Record，主引导记录；第 0 扇区里的引导代码 + 分区表 |
| GPT | 2 | GUID Partition Table，全局唯一标识分区表；UEFI 时代的磁盘分区格式 |
| ESP | 2 | EFI System Partition，EFI 系统分区，FAT32，存放引导文件 |
| VBR | 2 | Volume Boot Record，卷引导记录，分区开头的引导代码 |
| BCD | 2 | Boot Configuration Data，Windows 的启动配置数据库 |
| NVRAM | 2 | 非易失性随机存取存储器，UEFI 用它保存启动项和固件变量 |
| CSM | 2 | Compatibility Support Module，UEFI 里模拟传统 BIOS 的兼容模块 |
| 一次性启动菜单 | 2 | 开机时按 F12 等键调出的启动设备选择菜单，只对本次启动有效 |
| Secure Boot | 2 | 安全启动，固件按签名白名单/黑名单校验引导组件 |
| PK / KEK / db / dbx | 2 | Secure Boot 的四类密钥数据库：平台密钥、密钥交换密钥、允许列表、禁止列表 |
| shim | 2 | 由微软第三方 UEFI CA 签名的 Linux 第一级引导程序 |
| MOK | 2 | Machine Owner Key，机器所有者密钥，shim 信任的用户自定义密钥 |
| GRUB | 1 | GRand Unified Bootloader，Linux 常用引导程序 |
| initrd / initramfs | 1 | 初始内存盘：随内核加载的小型根文件系统，负责加载挂载真正根分区所需的驱动 |
| bootmgr | 1 | Windows Boot Manager，Windows 的启动管理器 |
| winload | 2 | Windows 的 OS 加载器（UEFI 为 winload.efi，BIOS 为 winload.exe） |
| WinPE | 1 | Windows Preinstallation Environment，Windows 预安装环境 |
| WIM | 1 | Windows Imaging Format，文件级 Windows 映像格式 |
| ESD | 4 | Electronic Software Download，高压缩的 WIM 变体，常用于电子分发 |
| SWM | 4 | Split WIM，拆分后的 WIM 分卷（install.swm 等） |
| ISO 9660 | 4 | 光盘文件系统标准；常用来泛指 ISO 镜像 |
| hybrid ISO | 4 | 混合 ISO，同时带光盘文件系统和磁盘分区表/引导代码的镜像 |
| squashfs | 1 | Linux 只读压缩文件系统，Ubuntu Live 的根文件系统 |
| overlayfs | 1 | 把只读 lower 层和可写 upper 层合并成一个视图的联合文件系统 |
| lowerdir / upperdir / workdir | 3 | overlayfs 的只读下层、可写上层和内部工作目录 |
| copy-up | 3 | 写时复制：修改 lower 文件前先复制到 upper |
| whiteout | 3 | overlayfs 在 upper 里标记“已删除”的机制 |
| tmpfs | 3 | Linux 内存文件系统，Ubuntu Live 默认把 /cow 放在这里 |
| RAMDisk | 3 | 内存盘，把内存当磁盘用；WinPE 的 X: 就是内存盘 |
| casper | 3 | Ubuntu 的 Live 启动脚本集合，负责挂载 squashfs 和 overlayfs |
| /rofs | 3 | Ubuntu Live 中只读 squashfs 的挂载点 |
| /cow | 3 | Ubuntu Live 中可写层的挂载点（默认 tmpfs） |
| persistent | 3 | casper 的持久化启动参数 |
| writable / casper-rw | 3 | 持久化分区/文件的卷标；20.04+ 默认 writable，旧标签 casper-rw 兼容 |
| FAT32 | 2 | 兼容性最好的 FAT 文件系统，单文件上限 4 GiB |
| exFAT | 4 | 面向大容量闪存的 FAT 扩展，支持大文件，无日志 |
| NTFS | 4 | Windows 的日志文件系统，支持 ACL、压缩、加密 |
| ext4 | 4 | Linux 常用日志文件系统 |
| DISM | 3 | Deployment Image Servicing and Management，Windows 映像管理工具 |
| bcdboot | 3 | 写 Windows 启动文件并创建 BCD 存储的工具 |
| diskpart | 3 | Windows 的命令行分区工具 |
| OOBE | 3 | Out-of-Box Experience，Windows 首次开机的初始化体验 |
| TPM | 2 | Trusted Platform Module，可信平台模块，Windows 11 要求 2.0 |
| Windows To Go | 1 | 把完整 Windows 装到 USB 移动硬盘的功能，Windows 10 2004 起移除 |
| Ventoy | 1 | 多 ISO 启动盘工具，安装一次后直接拷贝镜像 |
| Rufus | 1 | Windows 上的 U 盘写入工具，支持 ISO / DD / Windows To Go |
| UEFI:NTFS | 2 | Rufus 用 FAT 分区加载 NTFS 驱动、从 NTFS 分区启动 UEFI 的机制 |
| WIMBOOT | 5 | Ventoy 用 ISO 里的 boot.wim 直接启动 Windows 安装程序的模式 |
| A/B 槽位 | 7 | Android 的双分区无缝更新机制，两个槽位轮流启动和回退 |
| fastboot | 7 | Android bootloader 的 USB 刷机协议和工具 |
| WinRE | 2 | Windows Recovery Environment，Windows 恢复环境，存放在 Recovery 分区 |
| SAM | 7 | Security Accounts Manager，安全账户管理器，存放本地账户和组的数据库 |
| SID | 7 | Security Identifier，安全标识符，账户和组的唯一标识 |
| net user | 7 | Windows 的本地/域用户账户管理命令 |
| utilman.exe | 7 | 登录界面“辅助功能”调用的程序，恢复场景中常被临时替换 |
| FTL | 4 | Flash Translation Layer，闪存转换层，把裸 NAND 抽象成按扇区读写的块设备 |
| MTD | 4 | Memory Technology Device，Linux 的裸闪存子系统，按擦除块访问 |
| UBI / UBIFS | 4 | 裸 NAND 上的卷管理层（UBI）和闪存文件系统（UBIFS） |
| JFFS2 | 4 | 基于 MTD 的闪存文件系统，常用于裸 NAND/NOR |
| QSPI NOR | 4 | 小容量 NOR 闪存，常用于存放 bootloader、固件和分区表 |
| NVMe | 4 | Non-Volatile Memory Express，PCIe SSD 的块设备接口协议 |
| BCT | 7 | Boot Configuration Table，启动配置表，Jetson 引导配置分区 |

### 附录 B 参考资料

以下资料均在 2026 年 12 月 30 日至 31 日访问。正文中的 `[n]` 与下表编号对应；版本号、容量和界面以各来源页面当日内容为准。

1. Microsoft Learn. Windows PE (WinPE). https://learn.microsoft.com/en-us/windows-hardware/manufacture/desktop/winpe-intro
2. Microsoft Learn. Windows Setup Technical Reference. https://learn.microsoft.com/en-us/windows-hardware/manufacture/desktop/windows-setup-technical-reference
3. Microsoft Learn. Windows Setup Installation Process. https://learn.microsoft.com/en-us/windows-hardware/manufacture/desktop/windows-setup-installation-process
4. Microsoft Learn. UEFI/GPT-based hard drive partitions. https://learn.microsoft.com/en-us/windows-hardware/manufacture/desktop/configure-uefigpt-based-hard-drive-partitions
5. Microsoft Learn. Windows and GPT FAQ. https://learn.microsoft.com/en-us/windows-hardware/manufacture/desktop/windows-and-gpt-faq
6. Microsoft Learn. Boot to UEFI Mode or Legacy BIOS mode. https://learn.microsoft.com/en-us/windows-hardware/manufacture/desktop/boot-to-uefi-mode-or-legacy-bios-mode
7. Microsoft Learn. BCDBoot Command-Line Options. https://learn.microsoft.com/en-us/windows-hardware/manufacture/desktop/bcdboot-command-line-options-techref-di
8. Microsoft Learn. BCDEdit Command-Line Options. https://learn.microsoft.com/en-us/windows-hardware/manufacture/desktop/bcdedit-command-line-options
9. Microsoft Learn. Secure boot. https://learn.microsoft.com/en-us/windows-hardware/design/device-experiences/oem-secure-boot
10. Microsoft Learn. Windows 11 requirements. https://learn.microsoft.com/en-us/windows/whats-new/windows-11-requirements
11. Microsoft Learn. File System Functionality Comparison. https://learn.microsoft.com/en-us/windows/win32/fileio/filesystem-functionality-comparison
12. Microsoft Learn. WIM vs. VHD vs. FFU: comparing image file formats. https://learn.microsoft.com/en-us/windows-hardware/manufacture/desktop/wim-vs-ffu-image-file-formats
13. Microsoft Learn. Capture, apply, and work with Windows images. https://learn.microsoft.com/en-us/windows-hardware/manufacture/desktop/work-with-windows-images
14. Microsoft Learn. Install Windows from a Flash Drive. https://learn.microsoft.com/en-us/windows-hardware/manufacture/desktop/install-windows-from-a-usb-flash-drive
15. Microsoft Learn. Creating a Bootable WinPE USB Drive. https://learn.microsoft.com/en-us/windows-hardware/manufacture/desktop/winpe-create-usb-bootable-drive
16. Microsoft Learn. Windows Setup Command-Line Options. https://learn.microsoft.com/en-us/windows-hardware/manufacture/desktop/windows-setup-command-line-options
17. Microsoft Learn. Windows To Go: feature overview. https://learn.microsoft.com/en-us/previous-versions/windows/it-pro/windows-10/deployment/windows-to-go/windows-to-go-overview
18. Microsoft Learn. Windows 10 Home and Pro — Microsoft Lifecycle. https://learn.microsoft.com/en-us/lifecycle/products/windows-10-home-and-pro
19. Microsoft Learn. Windows 11 release information. https://learn.microsoft.com/en-us/windows/release-health/windows11-release-information
20. Microsoft Learn. Windows Setup States. https://learn.microsoft.com/en-us/windows-hardware/manufacture/desktop/windows-setup-states
21. Microsoft Learn. UEFI firmware requirements. https://learn.microsoft.com/en-us/windows-hardware/design/device-experiences/oem-uefi
22. Microsoft Learn. active. https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/active
23. Rufus. https://rufus.ie/en/
24. Rufus FAQ (GitHub wiki). https://github.com/pbatard/rufus/wiki/FAQ
25. Ventoy. https://www.ventoy.net/en/index.html
26. Ventoy. Get start. https://www.ventoy.net/en/doc_start.html
27. Ventoy. Disk Layout. https://www.ventoy.net/en/doc_disk_layout.html
28. Ventoy. Secure Boot. https://www.ventoy.net/en/doc_secure.html
29. Ventoy. WIMBOOT Mode. https://www.ventoy.net/en/doc_wimboot.html
30. Ventoy. Persistence Plugin. https://www.ventoy.net/en/plugin_persistence.html
31. Ubuntu. Ubuntu 26.04.1 LTS (Resolute Raccoon). https://releases.ubuntu.com/26.04/
32. Ubuntu. Download Ubuntu Desktop. https://ubuntu.com/download/desktop
33. Ubuntu. Create a bootable USB stick with Rufus on Windows. https://ubuntu.com/tutorials/create-a-usb-stick-on-windows
34. Ubuntu. casper source package. https://git.launchpad.net/ubuntu/+source/casper
35. Linux kernel documentation. Overlay Filesystem. https://docs.kernel.org/filesystems/overlayfs.html
36. Linux kernel documentation. Squashfs 4.0 Filesystem. https://docs.kernel.org/filesystems/squashfs.html
37. Arch Wiki. EFI system partition. https://wiki.archlinux.org/title/EFI_system_partition
38. Arch Wiki. Unified Extensible Firmware Interface. https://wiki.archlinux.org/title/Unified_Extensible_Firmware_Interface
39. Arch Wiki. Arch boot process. https://wiki.archlinux.org/title/Arch_boot_process
40. Arch Wiki. USB flash installation medium. https://wiki.archlinux.org/title/USB_flash_installation_medium
41. Android Open Source Project. A/B (Seamless) System Updates. https://source.android.com/docs/core/ota/ab
42. Android Open Source Project. Bootloader overview. https://source.android.com/docs/core/architecture/bootloader
43. Arch Wiki. Secure Boot. https://wiki.archlinux.org/title/Secure_Boot
44. Microsoft. Download Windows 11. https://www.microsoft.com/en-us/software-download/windows11
45. Microsoft Learn. Windows Recovery Environment (Windows RE) technical reference. https://learn.microsoft.com/en-us/windows-hardware/manufacture/desktop/windows-recovery-environment--windows-re--technical-reference
46. Arch Wiki. Dual boot with Windows. https://wiki.archlinux.org/title/Dual_boot_with_Windows
47. NVIDIA. Jetson Linux Developer Guide — Partition Configuration. https://docs.nvidia.com/jetson/archives/r36.4.3/DeveloperGuide/AR/BootArchitecture/PartitionConfiguration.html
48. NVIDIA. Jetson Linux Developer Guide — Flashing Support. https://docs.nvidia.com/jetson/archives/r36.4.3/DeveloperGuide/SD/FlashingSupport.html
49. Linux kernel documentation. UBI File System (UBIFS). https://docs.kernel.org/filesystems/ubifs.html
50. Wikipedia. Flash translation layer. https://en.wikipedia.org/wiki/Flash_translation_layer
51. Ecma International. ECMA-119 — Volume and file structure of CD-ROM for information interchange. https://ecma-international.org/publications-and-standards/standards/ecma-119/
52. Wikipedia. Universal Disk Format. https://en.wikipedia.org/wiki/Universal_Disk_Format
53. Microsoft Learn. net user. https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/net-user
54. Microsoft Learn. Local accounts. https://learn.microsoft.com/en-us/windows/security/identity-protection/access-control/local-accounts
55. Microsoft Learn. Credentials Processes in Windows Authentication. https://learn.microsoft.com/en-us/windows-server/security/windows-authentication/credentials-processes-in-windows-authentication
56. Microsoft Learn. Net localgroup (previous versions). https://learn.microsoft.com/en-us/previous-versions/windows/it-pro/windows-server-2012-R2-and-2012/cc725622(v=ws.11)
57. Dell Support. 如何在戴尔计算机上进入 BIOS 或 UEFI 设置. https://www.dell.com/support/kbdoc/zh-cn/000126121
