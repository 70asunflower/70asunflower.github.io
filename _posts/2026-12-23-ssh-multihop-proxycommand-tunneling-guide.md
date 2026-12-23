---
title: 'SSH 多级跳板与隧道教程：从一条三层 ProxyCommand 链路讲透端口转发'
author: Fu Qilin
categories: [Tutorial]
tags: [ssh, networking, port-forwarding, proxycommand, linux, troubleshooting]
date: 2026-12-23
mermaid: true
description: "从一条三层 ProxyCommand 跳板链路出发，讲透 SSH 协议三层结构、-L/-R/-D/-W 端口转发、进程嵌套、性能取舍、动手实验、工程加固与故障排查。"
excerpt: "一条 ssh inner-dev 背后发生了什么？从三层协议栈、端口转发到进程嵌套与排障，用一条脱敏链路把多级跳板讲透。"
---
<!-- markdownlint-disable MD013 MD025 MD033 -->

> 文档信息
>
> - 适用读者：会编程、用过 `ssh user@host` 登录、但对端口转发与跳板机内部机制只是一知半解的工程师
> - 前置要求：知道网际协议（IP，Internet Protocol）地址、端口和 TCP（Transmission Control Protocol，传输控制协议）三次握手是什么；能在命令行里执行 `ssh`、`ss`、`cat`。其余概念在文中随用随讲
> - 预计学习时间：通读约 1.5 小时；第 6 章动手实践约 1 小时
> - 版本基准：2026 年 12 月 23 日整理；OpenSSH（OpenBSD 项目维护的开源 SSH 实现）10.6p2 为当前版本基准，引用来源见文末

> **警告**：本文是一份脱敏教程。为保护真实环境，文中所有域名、IP 地址、端口号、账号名均已替换为占位示例：域名使用 `example.com` 系列保留名，IP 使用 RFC 5737 文档网段（`192.0.2.0/24`、`198.51.100.0/24`、`203.0.113.0/24`），与任何真实生产环境无关。

## 第 1 章　先看清这条三层链路

本教程从一个具体的三层 `ProxyCommand` 跳板案例切入，逐步拆解安全外壳协议（SSH，Secure Shell）的协议结构、端口转发、进程嵌套、性能取舍、动手实验、工程加固与排障。第 1 章的任务是把这条链路和术语摆清楚，让后面的机制讨论有一个看得见的对象。

### 1.1 一台掉在两级内网里的机器

SSH 是一套用来在不可信网络上安全登录远程主机、执行命令和转发流量的协议族。下面假设你手里有一台公网云主机，上面跑着一个 SSH 服务端守护进程 `sshd`，账号是 `jumpuser`，域名 `jump.example.com`，端口 `2202`。这台机器同时还是一个内网入口：从它本机访问 `127.0.0.1:41022`，流量会被转发到另一台机器 `gate` 的 22 端口。`gate` 位于内网，外面无法直接路由到它。再往里一层，`192.0.2.50` 这台开发机只和 `gate` 处在同一个二层网络里，从公网和 `jump` 都不可达，账号是 `dev`。

你最终想做的，只是在自己电脑上敲一条 `ssh inner-dev`，然后落到 `192.0.2.50` 上。整条路径有三段：

- 本机到公网跳板 `jump.example.com:2202`，中间只隔运营商的网络地址转换（NAT，Network Address Translation）；
- 跳板到入口机 `gate:22`，经过跳板上的 `127.0.0.1:41022` 端口映射；
- 入口机到目标机 `192.0.2.50:22`，走内网直连。

本机上写好的 `~/.ssh/config` 简化后是下面这样（已脱敏）：

```sshconfig
Host jump
    HostName jump.example.com
    Port 2202
    User jumpuser
    IdentityFile ~/.ssh/id_ed25519

Host gate
    HostName 127.0.0.1
    User ops
    ProxyCommand ssh -W 127.0.0.1:41022 jump

Host inner-dev
    HostName 192.0.2.50
    User dev
    ProxyCommand ssh -W %h:%p gate
```

这里出现了两条 `ProxyCommand ... -W`。`gate` 让本机先 `ssh jump`，再把结果接到跳板的 `127.0.0.1:41022`；`inner-dev` 让本机先 `ssh gate`，再把结果接到 `192.0.2.50:22`。最终执行 `ssh inner-dev` 时，本机的进程树里会同时挂着三条 `ssh` 客户端进程，它们通过标准输入输出串成一根管子。

### 1.2 四种常被混着说的东西

初学者最容易糊涂的地方，是「跳板」「隧道」「端口转发」「SOCKS 代理」这几个词被混用。其实它们说的是不同层面的事情，可以拆成四问：

| 名称 | 回答的问题 | 典型形态 | 加密在哪一层 |
| --- | --- | --- | --- |
| 跳板机（jump host） | 从哪台机器绕过去 | 先登录 A 再登录 B | 每一跳各自加密 |
| SSH 隧道（tunnel） | 如何把一种连接装进 SSH 连接里带走 | 一条 SSH 连接里开出额外通道 | 套在通道外面 |
| 本地 / 远程端口转发 | 在客户端还是服务端开监听口 | `ssh -L`、`ssh -R` | 监听端到对端的整段路径 |
| 动态转发 | 把 SSH 客户端变成 SOCKS5 代理（RFC 1928 定义的代理协议第 5 版） | `ssh -D 1080` | 同上 |

用一句话串起来：**跳板解决的是「登录路径」问题，端口转发解决的是「在已有 SSH 连接里再开一条逻辑通道」的问题**。本文的 `ProxyCommand ssh -W` 属于跳板方案；它并不需要你在每一跳上手动敲三次登录命令，但也谈不上什么「隧道复用」——每一段都建立起了一条独立的 SSH 连接，三层连接首尾相接。

> **提示**：日常口语里说的「堡垒机」通常指带网页界面、操作审计和账号托管的集中运维系统。本文案例里的跳板只是一台普通 Linux 主机上的 `sshd`，没有额外的审计平台。文中的「跳板」均指后者。

### 1.3 全景图：三段连接、三条加密

图 1 画出了整条链路的拓扑和每一段上实际承载的 SSH 连接。请花半分钟记住几个框从左到右的顺序：左端是你的工作站，中间是公网的 `jump` 和内网的 `gate`，右端才是目标机。

![图 1　三层 ProxyCommand 跳板拓扑](/assets/img/posts/ssh-tunnel-fig1-three-hop-topology.png)

*图 1　三层 ProxyCommand 跳板拓扑。每条连线表示一段独立的 TCP 连接，其上各承载一条 SSH 会话；最右侧一段的远端落在 `192.0.2.50:22`。*

图里有两处容易看漏：

1. `jump` 到 `gate` 的流量并不是直接发往 `gate` 的地址：`gate` 的 22 端口经端口映射暴露成跳板上的 `127.0.0.1:41022`，所以从 `jump` 的视角，它只是去连了本机的一个高位端口。
2. `192.0.2.50` 对外不可见，但在 `gate` 看来它就是同网段的一台普通主机，所以第三跳由 `gate` 直接发起 TCP 连接到 `192.0.2.50:22`。

整个链路里没有任何一段是「端到端的直连」。这一点决定了后面所有的性能与排障特征：每一段都要单独握手、单独加密、单独保活。

### 1.4 本章小结与下一步

这一章只做了一件事：把「一条命令登录到内网深处」拆成三条首尾相接的 SSH 连接，并把四种常被混用的术语各归各位。下一章不急着讲 `ProxyCommand`，先退一步看 SSH 协议本身的三个子协议——传输层、用户认证、连接协议各自负责什么，通道与端口转发为什么能长在同一根连接上。看懂这三层关系，第 3 章的 `-W`、`-L`、`-R`、`-D` 都只是同一套机制的不同入口而已。

## 第 2 章　SSH 协议的三层结构

第 1 章把一条命令拆成了三段首尾相接的 SSH 连接，但还没有回答一个根本问题：SSH 究竟在一条 TCP 连接里装了什么，才能既加密又同时跑终端和转发？这一章先不碰配置，把 SSH 协议自身的三层结构拆开，为第 3 章逐条解释 `-L`、`-R`、`-D`、`-W` 补上概念底座。

### 2.1 一份协议，三个子协议

RFC 4251（Request for Comments，互联网工程任务组发布的标准文档系列）把 SSH 协议架构拆成三层，各管各的一段职责：

| 子协议 | 规范 | 解决的问题 | 关键动作 |
| --- | --- | --- | --- |
| 传输层协议（SSH Transport Layer Protocol） | RFC 4253 | 在不可信网络上建立一条保密、完整、可认证的字节流 | 版本交换、密钥交换、服务器主机认证、加密与消息认证 |
| 用户认证协议（SSH Authentication Protocol） | RFC 4252 | 证明「这条连接另一头的人是谁」 | `publickey`、`password`、`keyboard-interactive` 等认证方法 |
| 连接协议（SSH Connection Protocol） | RFC 4254 | 在一条加密连接上同时跑多个逻辑通道 | 通道开会话、执行命令、转发 TCP 连接 |

三层之间是严格的依赖关系：传输层先建立保密、完整的字节流，其上才谈得上用户认证；认证通过后，连接协议才能在同一条安全通道里开出 `session` 等不同类型的通道。调用 `ssh user@host` 时，三层依次启动；进入交互 shell 以后，实际承载终端输入输出的是连接协议里的一个 `session` 类型通道。

### 2.2 版本交换与密钥协商

一条 SSH 连接的第一步并不是加密，而是双方互相报家门。建立 TCP 连接后，客户端和服务端各自先发一个明文版本串，形如 `SSH-2.0-OpenSSH_10.6`。这一步只用来商定版本和扩展能力，不含敏感数据。

紧接着是密钥交换（Key Exchange，KEX）。双方各自发送 `SSH_MSG_KEXINIT`，里面列了一长串「我支持的算法候选表」：密钥交换算法、主机密钥算法、加密算法、消息认证码、压缩算法。两边各自从对方列表里挑出共同支持的第一项，决定这条连接用什么算法组合。

随后执行密钥交换算法本身。以常见的椭圆曲线 Diffie-Hellman（ECDH，Elliptic Curve Diffie-Hellman）算法为例，客户端发 `SSH_MSG_KEX_ECDH_INIT`，服务端回 `SSH_MSG_KEX_ECDH_REPLY`。这个回复里带三样东西：

1. 服务端的主机公钥；
2. 服务端的临时 Diffie-Hellman（DH）公钥；
3. 用服务端主机私钥对交换内容哈希做的签名。

双方各自算出同一个共享秘密，再结合会话标识推导出会话密钥。客户端此时要做的，是用 `known_hosts` 里预先记住的主机公钥验证那个签名——签名对得上，说明对面确实是那台机器，而不是中途顶包的路由器。验证通过后双方互发 `SSH_MSG_NEWKEYS`，从下一条消息开始内容全部加密。

> **提示**：这一步只认证「机器」，不认证「人」。所以你在第一次连某台机器时看到 `Are you sure you want to continue connecting (yes/no/[fingerprint])?`，那是在请你决定要不要把这个陌生主机公钥写进 `known_hosts`；这和你的账号密码并不是一回事。

### 2.3 用户认证

传输层建好后，登录方开始证明身份。RFC 4252 规定的流程是客户端用 `SSH_MSG_USERAUTH_REQUEST` 发送认证请求，服务端逐次回答 `SSH_MSG_USERAUTH_SUCCESS` 或 `SSH_MSG_USERAUTH_FAILURE`（附带服务器愿意接受的下一种方法）。常见的两种方式是：

- **`publickey`**：客户端先声明「我要用这把公钥登录」，服务端检查该公钥是否在目标用户的 `authorized_keys` 里；如果在，就发一个随机挑战，客户端用私钥签名后发回，服务端用公钥验签。私钥全程不离开客户端。
- **`password`**：客户端直接把密码放进加密后的 SSH 消息里发送。传输层已经加密，所以它不像 telnet 那样明文传输，但服务端仍会看到原始密码。

还有基于键盘交互的 `keyboard-interactive`，它把若干轮问答交给服务器决定，常见于一次性验证码或二次认证；以及基于主机密钥的 `hostbased` 认证，日常较少使用。

对于多级跳板来说，关键结论是：**认证是逐跳独立的**。你本机通过公钥过了 `jump` 那一关，不等于 `gate` 会认你的公钥；`gate` 只看到一条来自跳板方向的 TCP 连接，它仍然会按自己的 `authorized_keys` 和 `sshd_config` 重新对你做一遍认证。想少敲几次密码，需要在每一跳上分别配置信任关系，或者借助连接复用把「认证一次」的结果用在同一跳的后续操作上——第 7 章会专门讲。

### 2.4 连接协议：一条连接里开多条通道

三层里需要单独讲清的是 RFC 4254 定义的连接协议。原文讲得很直白：SSH 的所有终端会话、转发连接以及 X11 转发，都是「通道」（channel），可以被双向打开，也可以多路复用进同一条 SSH 连接。

图 2 把三层协议栈与一条 SSH 连接里的多个通道放在一起对照。

![图 2　SSH 协议栈与通道复用](/assets/img/posts/ssh-tunnel-fig2-protocol-stack-channels.png)

*图 2　左侧是单跳 SSH 自下而上的四层结构；右侧说明一条 TCP 连接上的 SSH 传输层可以承载多个独立通道，交互 shell、本地转发与远端转发互不干扰。*

一个通道从开到关，经历下面几类消息：

| 消息 | 作用 |
| --- | --- |
| `SSH_MSG_CHANNEL_OPEN` | 请求开通道，携带通道类型、发送方通道号、初始窗口大小、最大包长 |
| `SSH_MSG_CHANNEL_OPEN_CONFIRMATION` | 对方接受，并带上它那一侧的通道号与窗口参数 |
| `SSH_MSG_CHANNEL_OPEN_FAILURE` | 对方拒绝，附带原因码，例如 `1` 表示「管理员禁止」 |
| `SSH_MSG_CHANNEL_DATA` | 通道里传输的原始字节 |
| `SSH_MSG_CHANNEL_WINDOW_ADJUST` | 通知对端我的接收窗口变大了，可以继续发 |
| `SSH_MSG_CHANNEL_EOF` / `SSH_MSG_CHANNEL_CLOSE` | 数据发完了 / 关闭通道 |

通道类型决定了这条通道用来做什么。交互登录用 `session`；端口转发用另外两种：客户端主动发起的转发叫 `direct-tcpip`，服务端反向发起的转发叫 `forwarded-tcpip`。这两种类型的消息里都带着「目标主机、目标端口」，服务端拿它去发起真正的 TCP 连接；区别只在于请求是谁发起的。第 3 章讲 `-L` 和 `-R` 时，你会看到它们恰好对应这两种通道类型。

每个通道各有一套自己的滑动窗口：接收方在 `SSH_MSG_CHANNEL_OPEN` 里声明初始窗口，数据收多了就发 `SSH_MSG_CHANNEL_WINDOW_ADJUST` 扩大窗口。这套窗口和 TCP 的接收窗口是两回事，互相独立。这条细节解释了后面第 7 章的一个问题：为什么**一个慢速的转发通道可能拖慢同一连接里的其他通道**，即使底层 TCP 没丢包。

### 2.5 本章小结与下一步

把这三层关系理清之后，后面所有命令都能对上号：`-W` 走的是连接协议里的 `direct-tcpip` 通道；`-L` 也是 `direct-tcpip`，只是本地多了一个监听口；`-R` 反过来用 `forwarded-tcpip`；`-D` 则是把本地连进来的 SOCKS 请求逐个翻译成 `direct-tcpip`。下一章逐一拆这四种转发，再回头看 `ProxyCommand` 为什么在它们之上多迈了一步。

## 第 3 章　端口转发、动态转发与 ProxyCommand

上一章拆出了传输、认证、连接三层结构，也认识了 `direct-tcpip` 与 `forwarded-tcpip` 两种通道类型。这一章把它们对应到日常命令：先分别看清 `-L`、`-R`、`-D`、`-W` 各自开了什么、谁在监听，再回头看本文主链路 `ProxyCommand` 为什么是在这些机制之上搭起来的。

### 3.1 本地转发 `-L`：客户端开监听口

本地转发的命令形式是 `ssh -L [绑定地址:]本地端口:目标主机:目标端口 登录主机`。它的数据路径分五步：

1. `ssh` 客户端在本机（绑定地址，默认回环地址 `localhost`）监听一个 TCP 端口；
2. 本机的某个应用连上这个端口；
3. `ssh` 客户端在这条 SSH 连接上开一个 `direct-tcpip` 通道，通道参数里写着「目标主机、目标端口、来源地址」；
4. 对端 `sshd` 收到通道打开请求，从**它所在的那台机器**发起 TCP 连接去访问目标主机和目标端口；
5. 两端搭好后，应用发的字节经本地 `ssh`、加密隧道、远端 `sshd` 抵达目标。

有两个经常被记反的细节。第一，**目标主机名是在远端解析的**：`ssh -L 8080:db.internal:3306 jump` 里的 `db.internal` 由 `jump` 去解析，本机的域名系统（DNS，Domain Name System）不参与。第二，**监听口默认只绑回环地址**，因为 `ssh_config(5)` 里本地转发的绑定行为跟随客户端的 `GatewayPorts` 设定，而它的默认值是 `no`，即只允许本地回环访问。想让自己电脑之外的设备也能连进来，得显式绑 `0.0.0.0` 并在客户端侧放行 `GatewayPorts`；这一步风险不小，第 6 章细说。

拿本文的链路做个半程演练。如果你只敲 `ssh -L 2222:127.0.0.1:41022 jump`，然后另开终端连 `ssh -p 2222 ops@127.0.0.1`，你确实能从本机摸到 `gate` 的 22 端口。这就是把 `gate` 这一跳用 `-L` 硬拼出来的效果。它的代价是：你本机得先占着一个 2222 端口，而且每要多加一跳，就得再开一个终端、再维护一个转发进程。`ProxyCommand` 想做的，正是把「先开本地端口，再让另一个 ssh 去连这个端口」这两步粘成一次调用。

### 3.2 远程转发 `-R`：服务端开监听口

远程转发把方向反了过来：`ssh -R [绑定地址:]服务端端口:目标主机:目标端口 登录主机`。这一次，监听套接字不在你的笔记本上，而在你登录的那台 SSH 服务端上。

流程是：客户端通过连接协议的全局请求 `tcpip-forward` 请 `sshd` 在指定地址和端口上监听（`sshd_config(5)` 称服务端做这件事的许可由 `AllowTcpForwarding` 控制，默认 `yes`）。有外面的 TCP 连接到这个监听口时，`sshd` 反过来向客户端开一个 `forwarded-tcpip` 通道，请客户端从它那一侧连到「目标主机:目标端口」。通道打通后，字节仍是双向流动的。

这里有两道门默认是关着的，初学远程转发常踩：

- 服务端的 `GatewayPorts` 默认是 `no`，所以 `-R 8080:localhost:80` 只监听服务端的 `127.0.0.1:8080`，外网或同局域网的其他机器访问不到。要让局域网其他人访问，需要在**服务端**的 `sshd_config` 里设 `GatewayPorts clientspecified`（允许客户端自己指定 `0.0.0.0` 或某个地址）或 `yes`（强制绑到通配地址），并且客户端命令里显式写绑定地址。
- 即使端口监听起来，访问方还受源地址防火墙、以及服务端 `PermitListen`（默认 `all`）等选项约束。反过来，管理员也可以用 `PermitListen` 限定允许监听的端口列表。

一个典型场景：你在一台内网机器上跑了个临时网页服务，想在公网跳板上做反向代理，可以 `ssh -R 0.0.0.0:8080:localhost:8000 jump`，前提是跳板允许且防火墙放行。它和本文的 `ProxyCommand` 链路是互补关系——一个把外部请求送进内网，一个把你从外部送进内网。

### 3.3 动态转发 `-D`：把 SSH 客户端变成 SOCKS5 代理

动态转发不带「目标主机」参数：`ssh -D 1080 jump`。客户端在本机监听 1080 端口，并把它当作一个 SOCKS5 代理服务器（RFC 1928，SOCKS 服务的惯例端口是 1080）。浏览器或任何支持 SOCKS5 的程序把请求交给它后，每个客户端发来的 `CONNECT`（命令码 `X'01'`）都带着自己的目标地址；`ssh` 客户端据此为每个目标各开一条 `direct-tcpip` 通道，经服务器发出去。

它和 `-L` 的区别在于「目标是在什么时候定下来的」：`-L` 在敲命令时就固定了一个目标端口，适合访问单个确定的服务；`-D` 是运行时按请求决定目标，适合用浏览器访问整个内网网段。DNS 域名默认由服务端解析，因此也能访问只在办公网有记录的内部域名。

### 3.4 `-W`：只当一根管道用

`ssh -W host:port` 只做一件事：把标准输入输出（stdio）当成唯一的数据入口和出口。`ssh(1)` 手册对它的定义是：请求把客户端的标准输入和标准输出，经安全通道转发到 `host:port`。手册同时写明了它隐含的行为：`-W` 会隐式启用 `-N`（不执行远程命令）、`-T`（不分配伪终端）、`ExitOnForwardFailure`，并清空配置文件和命令行里所有本地、远程与动态端口转发（`ClearAllForwardings`）。一句话，**它既不给你登录 shell，也不做别的转发，只负责开一条通向指定地址的单通道管道，把原始字节从 stdin 收进来、从 stdout 吐出去**。

注意「host:port 由谁解析」：由那条 `ssh` 连接的对端 `sshd` 解析并连接。所以 `ssh -W 127.0.0.1:41022 jump` 的含义是「登录 `jump`，让 `jump` 的 `sshd` 去连 `jump` 自己视角下的 `127.0.0.1:41022`」。这正是 `gate` 在 `jump` 上做端口映射的地址。

### 3.5 `ProxyCommand` 与 `ProxyJump`：把管道塞进标准输入输出

`ssh_config(5)` 对 `ProxyCommand` 的描述是：这条命令由用户的 shell 执行，应能读标准输入、写标准输出，并最终连接到一台 `sshd` 服务器。SSH 客户端会把原本要直接发给服务器的流量交给这条命令的 stdin，再从它的 stdout 读回来。主机密钥的校验使用的仍是 `HostName` 指向的主机的密钥（端口取 `Host` 块里配置的端口），转发的中间过程对认证层透明。

这句话的精髓是：**SSH 客户端并不关心「对面那条连接是怎么来的」** 。它以为自己在跟一条普通 TCP 连接上的 `sshd` 对话，实际上这条 TCP 连接是另一条命令提供的。你可以用 `nc` 当 ProxyCommand，也可以用 `socat`，更常见的是用另一条 `ssh` 命令加 `-W`。

于是配置就活了。`~/.ssh/config` 支持 `%h`（目标主机名）、`%p`（目标端口）、`%r`（目标用户名）、`%n`（命令行上给出的原始目标名）等占位符。写 `ProxyCommand ssh -W %h:%p gate` 时，外层 `ssh inner-dev`（后文称 ssh-A）把 `%h` 展开成 `192.0.2.50`、`%p` 展开成 `22`，在自己进程里 fork 出一条 `ssh -W 192.0.2.50:22 gate`（后文称 ssh-B），把自己的用户流量写进这条命令的 stdin，同时从 stdout 读取。ssh-B 匹配到 `gate` 的 Host 块，而 `gate` 的配置里有 `ProxyCommand ssh -W 127.0.0.1:41022 jump`，于是再 fork 出一条 `ssh -W 127.0.0.1:41022 jump`（后文称 ssh-C）。三层进程就这样嵌套起来。

图 3 把这三条进程、两段管道和三条 TCP 连接画在一起。

![图 3　ProxyCommand 进程嵌套与 stdio 接力](/assets/img/posts/ssh-tunnel-fig3-proxycommand-process-nesting.png)

*图 3　本机进程嵌套关系。上排是本机上的三个 `ssh` 客户端进程与 `stdin/stdout` 管道；下排从右到左是它们各自对应的对端 `sshd`；深蓝色连线表示实际 TCP 连接。*

Mermaid 版本可以更紧凑地描述同一件事：

```mermaid
flowchart LR
    subgraph L["本机（三条 ssh 客户端进程嵌套）"]
        A["终端 / 应用"] -->|写入外层 ssh 的 stdin| B["ssh-A：目标 inner-dev"]
        B -->|加密后写入 pipe| C["ssh-B：ssh -W 192.0.2.50:22 gate"]
        C -->|加密后写入 pipe| D["ssh-C：ssh -W 127.0.0.1:41022 jump"]
    end
    D -->|"TCP 1：jump.example.com:2202"| E["jump 上的 sshd"]
    E -->|"本机映射 127.0.0.1:41022 → gate:22"| F["gate 上的 sshd"]
    F -->|"TCP 2：192.0.2.50:22"| G["inner-dev 上的 sshd"]
```

图里最容易看混的是「ssh-B 的加密内容是什么」。它加密的是 ssh-A 已经加密好的字节，而它自己并不知道里面装的是 SSH 协议——在它看来，那不过是上层应用写进来的普通数据流。到了 `jump` 的 `sshd`，最外层（第 3 层）加密被拆掉，剩下的部分被原样转给 `gate` 的 `sshd`；`gate` 拆掉中间层（第 2 层），再转给目标机的 `sshd`；最后由 `inner-dev` 的 `sshd` 拆掉最内层（第 1 层），看到明文协议号并完成用户 `dev` 的认证。

把每一层加解密的位置列成表，对照阅读会更清楚：

| 位置 | 收到什么 | 做什么 | 交给谁 |
| --- | --- | --- | --- |
| 本机 ssh-A | 应用明文 | 加第 1 层（最内层） | 写入 ssh-B 的 stdin |
| 本机 ssh-B | 第 1 层加密后的字节流 | 把它当载荷，再加第 2 层 | 写入 ssh-C 的 stdin |
| 本机 ssh-C | 第 1、2 层加密后的字节流 | 再加第 3 层（最外层） | 经 TCP 发给 `jump:2202` |
| `jump` 的 sshd | 网线上的第 3 层 | 拆第 3 层（最外层） | 按 `direct-tcpip` 请求经端口映射连到 `gate:22` |
| `gate` 的 sshd | 端口映射送来的第 2 层 | 拆第 2 层（中间层） | 按 `direct-tcpip` 请求连到 `192.0.2.50:22` |
| `inner-dev` 的 sshd | 第 1 层 | 拆第 1 层（最内层） | 得到明文协议流，进入用户认证与连接协议 |

这里的层号按加密发生的先后顺序编：ssh-A 最先为应用数据加上第 1 层，这层位于最内层，最终由目标机的 `sshd` 拆开；ssh-C 最后加上第 3 层，位于最外层，也就是网线上真正跑的 SSH 连接。所以在网络上抓包时，能直接辨认的是最外层这条 `jump.example.com:2202` 的 SSH 连接，其余两层都只是它载荷里的密文。

### 3.6 `ProxyJump` 与 `-J`：同一件事的简写

OpenSSH 7.3 于 2016 年 8 月 1 日加入 `ProxyJump` 配置项与 `-J` 命令行参数。它把「`ProxyCommand ssh -W %h:%p 跳板`」这种常见写法收成一个选项：`ssh -J jumpuser@jump.example.com:2202 ops@192.0.2.50`。`ssh_config(5)` 说明 `ProxyJump` 可以写多个跳板、用逗号分隔、依次访问；而且 `ProxyJump` 与 `ProxyCommand` 谁先出现在配置里谁生效，二者不会叠加。被设定的跳板本身通常不会套用来自目标 `Host` 块的配置——手册特别提醒这一点，所以跳板自己的端口、用户名、密钥要写在跳板对应的 `Host` 块里。

对于本文这条三层链路，可以写成 `ProxyJump jump,gate`，但 `gate` 的 `HostName` 是 `127.0.0.1` 且 `jump` 上做了端口映射，这种「地址要经过上一层端口映射才成立」的场景用 `ProxyJump` 反而需要额外改写地址，不如显式 `ProxyCommand` 读得清楚。

### 3.7 本章小结与下一步

四种转发与 `ProxyCommand` 的差别可以收成一张表：

| 机制 | 谁在监听 | 开的是什么通道 | 典型问题 | 加密次数（沿路径） |
| --- | --- | --- | --- | --- |
| `-L` 本地转发 | 本地 `ssh` 客户端 | `direct-tcpip` | 访问服务端一侧的单个服务 | 一层（SSH 连接本身） |
| `-R` 远程转发 | 远端 `sshd` | `forwarded-tcpip` | 把本地服务暴露给远端 | 一层 |
| `-D` 动态转发 | 本地 `ssh` 客户端 | 每个 `CONNECT` 一条 `direct-tcpip` | 浏览器走 SOCKS5 访问一片内网 | 一层 |
| `ProxyCommand` + `-W` | 无监听，只用 stdio | `direct-tcpip` | 跳板登录、嵌套多跳 | 每多一跳多套一层 |

表中「加密次数」一列，正好是第 5 章评价性能时的主线：三个 `ssh` 进程嵌套，意味着数据从最外层进去时被加密三次。下一章把 `~/.ssh/config` 的解析顺序、占位符展开和逐跳认证放到时间轴上，一步一步走完一次 `ssh inner-dev` 从敲下回车到出现命令提示符的全部过程。

## 第 4 章　一次 `ssh inner-dev` 的完整生命周期

第 3 章把各种转发命令拆成了通道和监听口，但真实敲下 `ssh inner-dev` 时，它们并不是同时启动的，而是被配置解析一层层牵引出来。这一章沿时间轴走完一次登录从读取 `~/.ssh/config` 到出现提示符的全过程，回答两个常被忽略的问题：别名和占位符怎么展开，三套凭据和三份主机密钥记录分别在谁手里。

### 4.1 先解析配置：别名是怎么一层层展开的

敲下 `ssh inner-dev` 后，客户端做的第一件事不是连网，而是读配置。OpenSSH 客户端按固定顺序读取若干配置文件（命令行参数最优先，其次 `~/.ssh/config`，再次系统级 `/etc/ssh/ssh_config` 或 Windows 上的 `%ProgramData%\ssh\ssh_config`）。对同一个配置项，**第一个出现的值生效**。Host 块按从上到下的顺序匹配目标别名，`Host inner-dev` 命中后，其中的 `HostName`、`User`、`ProxyCommand` 被采纳；后面的 `Host *` 只能补充前面没有设置过的项。

这里有个新手常踩的顺序坑：因为「先到先得」，具体的 `Host` 块必须写在宽泛的 `Host *` 之前，否则 `Host *` 里的 `ProxyCommand none` 或 `User` 会抢先占位，让后面的专属配置全部失效。Windows 上配置文件路径通常是 `C:\Users\<你的用户名>\.ssh\config`，换行符用 LF（Line Feed，Unix 换行）或 CRLF（Carriage Return + Line Feed，Windows 换行）都可以，但文件名必须叫 `config`，没有扩展名。

想看某个别名最终被解析成什么样，别靠肉眼逐块比对，直接用 `ssh -G` 打印生效配置。Linux 或 macOS 的 shell 里：

```bash
ssh -G inner-dev | grep -E '^(hostname|user|port|proxycommand|proxyjump) '
```

Windows PowerShell 里等价写法：

```powershell
ssh -G inner-dev | Select-String -Pattern '^(hostname|user|port|proxycommand|proxyjump) '
```

输出里有实际展开后的 `proxycommand`，能直接确认 `%h` 和 `%p` 被替换成了什么。这个命令离线可用，不需要网络，非常适合排障时作为第一步。

### 4.2 逐跳展开：三次 TCP、三次密钥交换、三次用户认证

配置展开之后，三条进程按嵌套关系依次启动；连接则从最靠近本机的 ssh-C 开始，一跳一跳往内网伸。把过程按时间轴列出来，一共九步：

1. 本机 ssh-A 解析到 `ProxyCommand` 后依次 fork 出 ssh-B 与最内层的 ssh-C；由 ssh-C 读 `jump` 的 `Host` 块，向 `jump.example.com:2202` 发起第一条 TCP 连接；
2. ssh-C 与 `jump` 的 `sshd` 做版本交换与密钥交换，并用本机私钥完成对 `jumpuser` 的用户认证；
3. ssh-C 按 `-W` 的语义，向 `jump` 的 `sshd` 请求一条到 `127.0.0.1:41022` 的 `direct-tcpip` 通道。`jump` 上的端口映射把字节转给 `gate:22`；
4. `gate` 的 `sshd` 收到连接，与本机的 ssh-B 进程开始第二层 SSH 握手：版本交换、密钥交换，然后对 `ops` 做用户认证（本例是密码或交互式认证，因为 `gate` 没有收录本机的公钥）；
5. ssh-B 认证通过后，执行 `ProxyCommand` 里 `-W 192.0.2.50:22` 的部分，向 `gate` 的 `sshd` 请求一条到 `192.0.2.50:22` 的 `direct-tcpip` 通道；
6. ssh-B 认证通过后，它发往 `-W` 的字节经 `gate` 转给 `192.0.2.50:22`，目标机的 `sshd` 与最外层的 ssh-A 开始第三层握手；
7. ssh-A 完成对 `192.0.2.50` 的主机密钥验证（核对 `known_hosts`）和 `dev` 用户的认证；
8. 认证成功后，ssh-A 在连接上开一个 `session` 通道，请求 `pty-req`、`shell`；
9. 目标机上的 shell 启动，你在本机终端看到命令提示符。

整个过程没有任何一步是「先全部连完再握手」的。ssh-B 在 ssh-C 的隧道里和 `gate` 握手，ssh-A 又在 ssh-B 的隧道里和 `inner-dev` 握手，每加一层嵌套就多一轮往返。

用往返时延（RTT）粗略估时：单跳通常需要一次 TCP 三次握手（约 1 RTT）、一次密钥交换（曲线算法加两端 `NEWKEYS` 约 1.5 到 2 RTT）、一次用户认证（约 1 RTT），合计约 3.5 到 4 RTT。按每跳 30 ms 算，单跳约 105 到 120 ms，三跳约 **320 到 360 ms**；如果其中一跳是跨洋链路、RTT 150 ms，单跳约 525 到 600 ms，三跳约 **1.6 到 1.8 秒**。这是估算，实际值还受算法协商、DNS 解析、端口映射转发层数影响，但数量级足以解释「为什么多级跳板登录总比直连多出可观的延迟」。

### 4.3 每一跳的凭据到底在谁手里

这是多级跳板最容易讲错的地方。本文的 `ProxyCommand` 模式里，**三条** **`ssh`** **客户端进程都跑在你本机**，所以三跳的凭据都只需要放在本机：

| 连接 | 客户端进程 | 服务端 | 凭据在哪一侧 |
| --- | --- | --- | --- |
| 本机 → `jump` | 本机 ssh-C | `jump` 的 sshd | 私钥在本机；`jump` 的 `authorized_keys` 存对应公钥 |
| 经 `jump` 映射 → `gate` | 本机 ssh-B | `gate` 的 sshd | 密码或私钥由本机提供；`gate` 核对 |
| 经 `gate` → `192.0.2.50` | 本机 ssh-A | 目标机 sshd | 密码或私钥由本机提供；目标机核对 |

换句话说，`jump` 除了把 TCP 字节从 `127.0.0.1:41022` 搬走之外，不需要知道你的 `gate` 密码，也不需要持有任何登录 `gate` 的私钥。这是代理跳板模式在安全上优于「先登录跳板、再在跳板 shell 里 ssh 下一跳」的地方：后一种做法要求把进入内网的密钥放在跳板上，一旦跳板失守，内网凭据就跟着泄露。

代价是：三套认证材料都得在工作站上备齐。本机密钥代理 `ssh-agent` 没开、`~/.ssh/id_ed25519` 的私钥口令每跳都要输入、或者 `gate` 这类机器只开密码认证时，你会在一分钟内被连续问两三次。第 7 章会讲怎么用连接复用和密钥策略减轻这种摩擦。

### 4.4 主机密钥与 `known_hosts`：每条隧道各有各的记录

用户认证之外，每一层还有一次「服务器认证」：客户端拿对端 `sshd` 的主机公钥和 `known_hosts` 里记下的比，防止连到冒充的服务器。三层隧道对应三份独立的主机密钥记录：

- `jump` 对应 `[jump.example.com]:2202`（非默认端口必须写成方括号加冒号的形式）；
- `gate` 这对配置里 `HostName` 写的是 `127.0.0.1`、端口 22，按 `sshd(8)` 的 `known_hosts` 格式，记录的键名就是 `127.0.0.1`；
- `inner-dev` 对应 `192.0.2.50`。

第二点是个隐蔽的坑。如果你本机恰好也跑着 SSH 服务监听 22 端口，或者之前连过别的 `127.0.0.1:22`，`known_hosts` 里那条 `127.0.0.1` 记录会与 `gate` 的主机密钥打架，表现为首次连接报 `REMOTE HOST IDENTIFICATION HAS CHANGED`。解决办法是在 `gate` 的 `Host` 块里加一行 `HostKeyAlias gate`，让客户端改用别名 `gate` 去查 `known_hosts`，两边各记各的。该选项在 `ssh_config(5)` 里有定义，用途正是给同一个主机地址起不同的主机密钥记录名。

### 4.5 Windows 客户端的几个差异

文章开头没有限定操作系统。这套配置在 Windows 10 1809 及以上、Windows Server 2019 及以上提供的 OpenSSH 客户端上同样可用（该组件在 Windows 上作为按需功能安装启用），因为微软维护的 Win32-OpenSSH 与上游共享绝大部分功能。需要提前知道的差异有三处：

1. 配置目录变为 `C:\Users\<用户名>\.ssh\`，权限必须只允许当前用户读写，否则 Windows OpenSSH 会拒绝使用私钥；
2. Win32-OpenSSH 不支持 `ControlMaster` 连接复用。某些社区文章在讲加速多级跳板时会让人在配置里写 `ControlMaster auto`，这条在 Windows 上不起作用，只能靠第 7 章的连接复用替代方案；
3. 从 cmd 或 PowerShell 调用 `ssh` 时，`ProxyCommand` 里涉及 shell 引号的写法要按 Windows 规则改写，最好写成简单形式，避免复杂的管道与单双引号混用。

### 4.6 本章小结与下一步

一次登录背后，是三条连接依次完成握手与认证，三份主机密钥记录各自校验，三套用户凭据全部由本机提供。到现在为止，机制已经清楚：加密、认证、通道、管道接力。接下来该问「为什么要这样折腾，代价是什么」：第 5 章从多级跳板要解决的网络限制讲起，逐一分析三层嵌套在延迟、吞吐、保活上的隐含成本，并把它和同类方案摆在一起比较。

## 第 5 章　为什么要多跳，代价是什么

第 4 章走完了一次登录的全生命周期，读者已经知道这条链路如何一步步建立。接下来该从「怎么建立」转向「为什么非要这样建立、又为此付了什么代价」：这一章先讲网络可达性与暴露面，再把三层嵌套的延迟、吞吐、保活与算力成本逐项算清，最后把跳板和几种同类方案放在一起比较，给出选型判断。

### 5.1 网络可达性：路由不到的机器只能请人带路

现代网络里有大量机器没有可被外部主动路由到的地址。家里的宽带出口共享运营商的地址池，公司内网普遍使用 RFC 1918 定义的私有地址段（`10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`），校园网和机房也常只在入口开几个映射端口。本文例子里的三层结构，对应三段彼此不可见的地址空间：

- 你的电脑能路由到 `jump.example.com:2202`，因为它是公网地址；
- `jump` 能连到自己的 `127.0.0.1:41022`，该地址上的端口映射把连接转给 `gate:22`；
- `gate` 能连到 `192.0.2.50:22`，因为两者同处一个内网二层域。

任意两层之间，缺少的都是「路由」而非「权限」。你没法用一条 `ssh 192.0.2.50` 直接登录，因为你的数据包在公网里找不到去 `192.0.2.50` 的下一跳。多级跳板做的，是在每一段可达范围内找一个能触达下一段的节点，把连接逐段转发进去。

### 5.2 安全边界：公网只暴露一个入口

除了可达性，多级跳板还有一个常被低估的价值：收窄暴露面。如果把 `192.0.2.50:22` 直接通过端口映射公网发布，等于把内网机器的 `sshd` 摆到全互联网的扫描器面前，任何新出的 OpenSSH 漏洞都可能先被扫到。有了跳板这一层，公网上只需要暴露 `jump` 的 `2202`，而且 `jump` 可以：

- 只允许公钥登录，关闭密码认证；
- 在 `authorized_keys` 里用 `restrict,port-forwarding,permitopen="127.0.0.1:41022"` 这类选项限定某把密钥只能转发到唯一端口，不能开 shell；
- 用 `sshd_config` 的 `AllowTcpForwarding` 决定是否允许转发（默认 `yes`，可取 `no`、`local`、`remote`、`all`），用 `PermitOpen` 限定目标地址端口（默认 `all`），或者直接用 `DisableForwarding` 关闭全部转发功能；
- 配合防火墙只放行特定源地址访问 `2202`。

不过要记住，这些都是**可配置项而非自动生效的保险**。跳板机器本身仍然是一个被暴露的 `sshd`，补丁、密钥管理、登录日志该做的仍要做。

### 5.3 三层嵌套的代价

聊完收益，该算账了。三层 `ProxyCommand` 链路的代价可以归成四类。

**第一是握手延迟叠加。**  4.2 节算过，每条连接平均要 3.5 到 4 个 RTT 才能进入认证完成状态；三层不是并行握手，而是串行嵌套，总耗时近似于三倍。交互式使用时，每次敲键都要经过三层加解密再原路返回，在跨洋链路上手打命令的输入延迟会明显大于单跳。

**第二是 TCP-over-TCP 的吞吐放大。**  SSH 传输层本身跑在 TCP 上，而端口转发和 `-W` 又把内层 TCP 连接整个塞进外层的 SSH 连接里。于是外层的 TCP 和内层的 TCP 都有各自的超时、重传和拥塞窗口：外层一旦丢包进入重传，内层还在按自己的节奏发数据，数据在外层缓冲区里排队，表现为延迟尖峰；严重时两层重传互相干扰，吞吐跌得比单层 TCP 更狠。原因在两层 TCP 各自独立运行拥塞控制：Olaf Titz 的短文《Why TCP Over TCP Is A Bad Idea》把由此产生的吞吐塌陷称为「meltdown」，学术界也有专门测量 TCP 隧道对端到端吞吐和时延影响的论文。实际体验上，**在有线低丢包环境里三层嵌套还能接受，在无线、蜂窝或跨境抖动链路上就会明显变慢**。

**第三是保活与断链。**  多级链路中间通常隔着 NAT 设备，NAT 表项会在空闲一段时间后老化。一旦中间某一跳的映射被清掉，连接不会马上报错，而是变成「僵尸」——进程还在，数据发不出也收不回。`ssh(1)` 里的保活参数默认值帮不上忙：`ServerAliveInterval` 默认 0（不发任何探测），`ServerAliveCountMax` 默认 3。这意味着不显式配置的话，客户端可能长时间挂死。显式写 `ServerAliveInterval 15` 再配默认的 `ServerAliveCountMax 3`，最多约 45 秒（15×3）就能判定连接失效并退出；服务端一侧有对称的 `ClientAliveInterval` 与 `ClientAliveCountMax`，默认同样是 0 与 3。要让内层进程在 TCP 断掉时跟着退出，还需要考虑 `ExitOnForwardFailure` 等选项的组合。

**第四是加密与上下文切换开销。**  每个字节被加密三次、解密三次。现代 x86 和 ARM 服务器普遍带了高级加密标准（AES，Advanced Encryption Standard）的硬件指令加速，这项中央处理器（CPU）开销在千兆以内的链路上大多可以忽略；但在没有 AES 加速的嵌入式板卡上，三层嵌套的加解密会吃满一个核。排障时可以用 `ssh -vvv` 观察协商到的 cipher 与 KEX 算法，确认没退回到低效的老算法。

图 4 用一张封装层次图说明这三层协议数据包长什么样。

![图 4　三层隧道下的协议封装与开销叠加](/assets/img/posts/ssh-tunnel-fig4-three-layer-encapsulation.png)

*图 4　同一条终端输入在链路上被三层 SSH 依次封装；每一层都有自己的 TCP 连接、加密状态与流控窗口。*

### 5.4 同类方案横向对比

多级跳板不是唯一解。下表把常见方案放在同一组维度下比较（表里的评价基于本节引用的官方文档与社区资料，具体体验仍取决于网络环境）：

| 方案 | 原理一句话 | 优点 | 不足 | 典型适用 |
| --- | --- | --- | --- | --- |
| `ProxyCommand` / `ProxyJump` | 客户端嵌套 `ssh -W`，逐跳建立 SSH 连接 | 无需在跳板装额外软件，任何有 `sshd` 的机器都能当跳板；每跳独立认证 | 配置与凭据逐跳准备；延迟叠加；跳板必须允许 TCP 转发 | 运维登录、临时进入内网 |
| 多段 `-L` 端口转发 | 每跳开一个本地监听口，下一段 `ssh` 再连上一个监听口 | 概念直观，便于复用现成代理 | 需要常驻转发进程和本地端口；多跳后端口链易乱 | 固定服务访问 |
| `ssh -R` 反向隧道 + `autossh` | 内网主动向外连，在公网机开远端端口 | 不需要公网跳板即可把内网服务暴露出去；主动出站容易穿防火墙 | 需保活；公网暴露面管理要谨慎 | NAT 后的单服务发布 |
| frp（Fast Reverse Proxy） | 内网跑 `frpc`、公网跑 `frps`，按配置映射 TCP、UDP（User Datagram Protocol，用户数据报协议）、HTTP（HyperText Transfer Protocol，超文本传输协议）等；也提供 STCP、XTCP 等需要双方部署客户端或点对点打洞的模式 | 部署单个二进制，配置化强，支持 TCP 流多路复用（自 v0.10.0） | 要自己维护公网 `frps`；多引入一套组件 | 服务发布、测试环境、内网穿透 |
| Tailscale 等 WireGuard 覆盖网 | 数据面走 WireGuard；控制面只交换公钥与访问策略，用 STUN（Session Traversal Utilities for NAT，用于发现 NAT 后公网映射的协议）与 ICE（Interactive Connectivity Establishment，交互式连接建立）打洞，失败时回退到 DERP 中继（Tailscale 自建的中继服务器） | 点对点直连时延迟最低；节点自动组网；中继端无法解密流量 | 每个节点要装客户端并加入网络；依赖协调服务器 | 团队多机互联、长期开发环境 |
| WireGuard 组网 | 每个节点持私钥，知道对端公钥、公网地址与端口，组成星型或全互联 | 协议简单、内核态性能好 | 手动维护对端配置麻烦；跨 NAT 需至少一端有公网地址或中继 | 自建虚拟专用网（VPN，Virtual Private Network） |
| 传统堡垒机平台 | 网页登录 + 审计 + 账号托管 | 合规审计、会话录像 | 重；Web 平台故障影响所有连接 | 企业生产运维 |

关于 Tailscale 的工作方式值得多解释一句：按照官方说明，它的数据面直接使用 WireGuard；控制面协调服务器只负责交换各节点的公钥和下发访问策略。NAT 后的两台机器先尝试 STUN/ICE 穿透直接互通，实在打不通才回退到 DERP 中继，而且 DERP 只是转发加密后的 WireGuard 报文，无法看到明文。这和本文的 `ProxyCommand` 有相似之处——都借一台可达的机器把流量带过去——但 Tailscale 在通信两端之间形成一条加密隧道，中间中继只转发密文；`ProxyCommand` 的每一跳则要终止一层 SSH 会话，再由本机发起的下一条 SSH 连接继续向里走。

### 5.5 选型建议：什么时候用哪种

站在需要进内网的开发者角度，可以把选择收敛成几条判断：

- 只是偶尔登录一台内网机器，而且跳板就是一台普通 Linux 主机：`ProxyCommand` 或 `ProxyJump` 最省事，不需要装东西。
- 需要把内网某项服务（网页、数据库端口）持续开放给公网或另一张网络：优先考虑 `-R` 反向隧道配合 `autossh` 保活，或者用 frp 做配置化管理；若要对外网公开可见，务必确认访问控制。
- 有多个设备、需要双向互通、追求低延迟：Tailscale 或自建 WireGuard 覆盖网通常比三层 SSH 嵌套体验好。
- 合规场景要会话审计与账号托管：那是堡垒机平台的职责，跳板机替代不了。

### 5.6 本章小结与下一步

多级跳板用「逐跳嵌套」换来了可达性与收窄的暴露面，代价是握手延迟叠加、TCP-over-TCP 的吞吐退化、保活变得必要，以及三倍加解密。同类方案各有领地，`ProxyCommand` 的长处是零额外组件、每跳独立。机制与取舍都清楚了，下一章开始动手：分别搭一个单跳、两跳与三跳的练习环境，把 `-L`、`-R`、`-D`、`-W`、`ProxyJump` 逐个跑通，并观察每一步的输出。

## 第 6 章　动手实践：从单跳到三跳

第 5 章把机制与代价都摊开，但纸上得来终觉浅，转发命令的语法和现象只有亲手敲一遍才会变成直觉。这一章给出一个最小实验环境，以及与第 1 章配置一致的三跳拓扑，然后按单跳、`-W`、`-L`、`-R`、`-D`、`-J` 的顺序逐个跑通，并给出每一步的判读要点。

### 6.1 最小实验环境

要复现本文的三层链路，最省事的办法是准备三台能互相访问的 Linux 主机或虚拟机，分别扮演 `jump`、`gate`、`target`。三台机器上各装一个 `openssh-server`，各建一个普通用户（对应 `jumpuser`、`ops`、`dev`），并保证网络关系满足：

| 机器 | 要求 | 模拟地址 |
| --- | --- | --- |
| 工作站 | 装 OpenSSH 客户端（Linux、macOS、Windows 均可） | 本机 |
| `jump` | 公网可达，或实验网内可从工作站直达；`22` 端口对外，实验里用 `2202` 对外发布 | `jump.example.com:2202` |
| `gate` | 只能从 `jump` 访问到它的 `22` 端口 | `192.0.2.10:22` |
| `target` | 只能从 `gate` 访问到它的 `22` 端口 | `192.0.2.50:22` |

如果实验环境里没有路由器可以做目标网络地址转换（DNAT，Destination Network Address Translation）端口映射，可以在 `jump` 上用 `socat` 模拟「把 `gate:22` 暴露到 `jump` 的 `127.0.0.1:41022`」这件事：

```bash
# 在 jump 上执行；把 192.0.2.10 换成 gate 在实验网里的真实地址
socat TCP-LISTEN:41022,bind=127.0.0.1,reuseaddr,fork TCP:192.0.2.10:22
```

`socat` 与路由器 DNAT、Docker 端口发布、frp 隧道做的事情在效果上一样：都在 `jump` 上开一个本地监听口，把字节送给 `gate:22`。实验里用 `socat` 图个直观，生产环境通常由防火墙、容器运行时或内网穿透工具承担这一步。

`jump` 要允许 TCP 转发。检查 `/etc/ssh/sshd_config` 中 `AllowTcpForwarding` 的值，默认是 `yes`，如果被设成 `no`，所有 `-W`、`-L`、`-R`、`-D` 都会在通道打开阶段被拒绝，客户端只看到 `administratively prohibited`（对应 RFC 4254 里的原因码 1）。改完配置后用 `sudo systemctl reload sshd` 生效。

工作站上先准备一把 ED25519（一种现代公钥签名算法）密钥（如已有可跳过）：

```bash
ssh-keygen -t ed25519 -a 100 -f ~/.ssh/id_ed25519 -C "tutorial-key"
```

把公钥装到 `jump` 上。Linux 或 macOS 有 `ssh-copy-id` 最方便；Windows PowerShell 没有自带这个命令，可以用管道追加：

```powershell
# Windows PowerShell：把公钥追加到 jump 上 jumpuser 的 authorized_keys
type $env:USERPROFILE\.ssh\id_ed25519.pub | ssh -p 2202 jumpuser@jump.example.com "mkdir -p ~/.ssh && chmod 700 ~/.ssh && cat >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys"
```

`gate` 和 `target` 在练习阶段可以暂时保留密码认证，方便观察「哪一跳在问密码」；正式环境应参照第 7 章换成密钥并关闭密码认证。

### 6.2 写出与第 1 章一致的配置

在 `~/.ssh/config` 里写入三个 Host 块。注意顺序：把具体别名放在前面，如果文件尾部有 `Host *` 之类的全局默认项，要确保它不抢先设置 `ProxyCommand`、`User` 等关键项。

```sshconfig
Host jump
    HostName jump.example.com
    Port 2202
    User jumpuser
    IdentityFile ~/.ssh/id_ed25519
    ServerAliveInterval 15
    ServerAliveCountMax 3

Host gate
    HostName 127.0.0.1
    User ops
    HostKeyAlias gate
    ProxyCommand ssh -W 127.0.0.1:41022 jump

Host inner-dev
    HostName 192.0.2.50
    User dev
    ProxyCommand ssh -W %h:%p gate
```

先检查配置展开结果，确认没有拼写错误或被前面的块截胡：

```bash
ssh -G inner-dev | grep -E '^(hostname|user|port|proxycommand) '
```

期望看到 `hostname 192.0.2.50`、`user dev`、`proxycommand ssh -W 192.0.2.50:22 gate` 这样的输出（不同版本可能省略部分默认值行）。

### 6.3 逐层验证：一次只查一跳

排障的金律是**从里向外、逐层加码**，不要一上来就 `ssh -vvv inner-dev` 然后被几百行日志淹没。

**第一层：直接连跳板。**

```bash
ssh jump
```

能进 shell 说明密钥、端口、防火墙、主机密钥记录都正常。若卡住，加 `-vvv` 看最后停在哪一行：停在 `Connecting to jump.example.com port 2202` 是网络不通；停在 `Server accepts key` 之后又提示密码，是密钥没被 `authorized_keys` 接受。

**第二层：只验证**  **`-W`** **通道。**

```bash
ssh -W 127.0.0.1:41022 jump
```

这条命令成功时不会出现命令提示符。终端可能先打印出对端 `sshd` 的版本横幅（形如 `SSH-2.0-OpenSSH_...`），然后安静地停在那里，因为 `-W` 隐含了 `-N` 和 `-T`，它不执行命令、不分配终端，只是把标准输入输出接到通道上。判断成功的办法是看它没有立即退出并报错；按 `Ctrl+C` 结束。更踏实的验证是直接配合 `ssh` 客户端：

```bash
ssh -o ProxyCommand="ssh -W 127.0.0.1:41022 jump" -o HostKeyAlias=gate ops@127.0.0.1
```

这条命令如果要求输入 `ops` 的密码，就说明第一层 `-W` 已经通到 `gate` 的 `sshd` 了。这个写法实际上就是 `gate` 这个 `Host` 块所做的事情，只是手工展开了一遍。

**第三层：完整链路。**

```bash
ssh inner-dev
```

登录后你已经在 `192.0.2.50` 上。想确认自己在那台机器而不是在跳板上，看主机名或网卡地址即可：

```bash
hostname; ip -4 addr show | grep inet
```

排障时把 `ssh -vvv` 的输出保存到文件再搜索关键字，比盯着屏幕翻页可靠：

```bash
ssh -vvv inner-dev >ssh-debug.log 2>&1
```

日志里值得搜的词包括 `ProxyCommand`、`Executing proxy command`、`Authenticated to`、`channel 0: open`、`direct-tcpip` 以及失败时的 `channel 0: open failed`、`administratively prohibited`。不同 OpenSSH 版本的措辞略有出入，但上述几类信息基本都能找到。

### 6.4 实验一：用 `-L` 替代第一段，观察本地监听口

这一步不改 `gate` 与 `inner-dev` 的配置，也不经过它们，只直连 `jump`，用 `-L` 走通第一段映射。在终端 A 里：

```bash
ssh -N -L 127.0.0.1:2222:127.0.0.1:41022 jump
```

`-N` 表示不执行远程命令，`-L` 在当前机器的 `2222` 端口开监听。在 Linux 上用 `ss -tlnp | grep 2222` 查看监听，在 Windows 上用 `netstat -ano | findstr 2222`，都能看到只有 `127.0.0.1` 在听。然后在终端 B 里：

```bash
ssh -p 2222 ops@127.0.0.1
```

这次连接先到本机 `2222`，被 SSH 隧道送到 `jump` 的 `127.0.0.1:41022`，再到 `gate`。和第 1 章的 `ProxyCommand` 对比，效果一样，但你需要额外维护终端 A 的转发进程与一个本地端口。若把 `127.0.0.1:2222` 改成 `0.0.0.0:2222` 并让客户端允许 `GatewayPorts`，同一局域网的其他设备也能借你的电脑作跳板——这正是要谨慎对待的暴露面。

### 6.5 实验二：用 `-R` 把内网服务推出去

在 `gate` 上起一个只监听回环的测试网页服务：

```bash
python3 -m http.server 8000 --bind 127.0.0.1
```

在 `gate` 上另开一个终端，用远程转发把 `gate` 的 `8000` 端口映射到 `jump` 的 `9000` 端口：

```bash
ssh -N -R 127.0.0.1:9000:127.0.0.1:8000 jump
```

再在 `jump` 上执行 `curl http://127.0.0.1:9000`，应当返回目录列表。此时在 `jump` 上用 `ss -tlnp | grep 9000` 会看到监听地址是 `127.0.0.1:9000`，`jump` 所在局域网的其它机器访问不了。要开放给局域网，需在 `jump` 的 `sshd_config` 里设 `GatewayPorts clientspecified` 并重载，然后把命令改成：

```bash
ssh -N -R 0.0.0.0:9000:127.0.0.1:8000 jump
```

这样 `jump` 才会监听所有网卡。提醒一句：开放到 `0.0.0.0` 之前先确认防火墙策略和访问来源，别把内网测试页面直接暴露给不应看到它的人。

### 6.6 实验三：`-D` 当作 SOCKS5 代理

在可以访问内网的 `gate` 上拿不到浏览器，但可以在你的工作站上起动态转发，再用 `curl` 验证：

```bash
ssh -N -D 127.0.0.1:1080 gate
```

另开一个终端，用 `curl` 的 `--socks5-hostname` 让域名在代理端解析：

```bash
curl --socks5-hostname 127.0.0.1:1080 http://192.0.2.50:8000/
```

如果目标机上正好跑着 8000 端口的网页服务，你会直接拿到响应。注意这里 `-D` 连接的是 `gate`，所以对 `192.0.2.50` 的访问是由 `gate` 那一侧发起的；`-D` 本身不限制目标，访问哪些地址由 SOCKS5 请求里的目标决定。

### 6.7 实验四：`ProxyJump` 简写与配置优先级

当某一跳的地址在上一跳里能直接解析时，可以用 `-J` 省掉 `ProxyCommand`。例如 `gate` 在 `jump` 的内网里叫 `gate.internal`：

```bash
ssh -J jumpuser@jump.example.com:2202 ops@gate.internal
```

多跳用逗号分隔，从外到内依次写：

```bash
ssh -J jumpuser@jump.example.com:2202,ops@gate.internal dev@192.0.2.50
```

`-J` 等价于一个 `ProxyJump` 配置，而 `ProxyJump` 与 `ProxyCommand` 不能叠加：同一个 `Host` 块里谁写在前面谁生效。可以用 `ssh -G` 确认最终生效的是哪一个。对于本文这种「`gate` 的地址要在 `jump` 的端口映射上才成立」的结构，`-J` 需要你把 `gate` 改写成 `jump` 能解析的名字，否则还是用第 1 章的显式 `ProxyCommand` 更透明。

### 6.8 本章小结与下一步

这一章把第 3 章的转发命令全部落到了可执行的操作上：单跳、`-W` 管道、`-L` 本地转发、`-R` 远程转发、`-D` 动态转发、`-J` 多跳简写，并给了一条「从内向外逐层验证」的排障路径。命令行能跑通只算及格，下一章讨论怎样让它在真实工作里既省事又不容易出安全事故：连接复用、跳板收紧、密钥与代理转发、保活与重连。

## 第 7 章　工程化：复用、收紧、保活

第 6 章的命令能跑通，只说明这套机制在实验环境里成立；真实工作中还会遇到重复认证、跳板权限过宽、连接被 NAT 静默回收、反向隧道掉了没人知道等问题。这一章把多级跳板从「能用」推进到「可持续、可收紧地使用」：先讲连接复用与保活，再讲跳板机的最小权限设计与代理转发的风险。

### 7.1 连接复用：让同一跳只握手一次

如果每天要在内网机器上开十几个终端、传几次文件，每次都重新走一遍三跳握手和三次认证显然难受。OpenSSH 提供了连接复用机制：`ControlMaster` 让一个 SSH 客户端在本地开一个控制套接字，后续发往同一目标、同一配置的 `ssh` 直接接管这条已有连接上的新通道，不再新建 TCP 连接，也不用重新认证。

在 Linux 或 macOS 上，可以在 `Host` 块里加三行：

```sshconfig
Host inner-dev
    HostName 192.0.2.50
    User dev
    ProxyCommand ssh -W %h:%p gate
    ControlMaster auto
    ControlPath ~/.ssh/cm/%C
    ControlPersist 10m
```

先用 `mkdir -p ~/.ssh/cm && chmod 700 ~/.ssh/cm` 建好目录。几个参数的含义：

- `ControlMaster auto`：没有现成主连接时，当前连接顺便兼任主连接；已经存在则复用；
- `ControlPath ~/.ssh/cm/%C`：控制套接字路径，`%C` 是一个由本地主机名、目标主机名、端口、用户名和跳板信息算出来的短哈希，既能区分目标，又能避免 Unix 套接字路径过长（常见上限约 104 字节）；
- `ControlPersist 10m`：主连接在最后一个会话结束后不立刻退出，后台保留 10 分钟，方便连续操作；期间的后续连接几乎瞬间出提示符。

这条 `ControlMaster` 配在 `inner-dev` 上：第一次连接会把三层握手全部做完，后续再执行 `ssh inner-dev` 时直接复用这条主连接，不再重新触发 `ProxyCommand` 里的两层嵌套，省掉的是整条三跳链路。如果还要频繁直连 `jump`（例如用 `scp` 传文件或单独登录跳板），在 `jump` 的 Host 块里另外配一组即可，各目标各自维护自己的控制套接字。另外，控制套接字目录只允许你自己访问，否则同机其他用户可以借这个套接字劫持你的会话。

在 Windows 上，微软维护的 Win32-OpenSSH 不支持 `ControlMaster` 连接复用，社区里有若干长期未合入的 issue 和文章提到这一点。Windows 用户想减少重复认证，可选的做法有：启用系统自带的 `ssh-agent` 服务并把带口令的私钥加进去，让每次认证只走签名不弹口令；把多跳配置写进 `~/.ssh/config` 并用 `-f` 后台跑转发；或者干脆在 WSL2（Windows Subsystem for Linux 2，适用于 Linux 的 Windows 子系统第 2 版）的 Linux 环境里使用 `ControlMaster`。至于 `ssh -f` 后台化，它隐含要求认证已完成（或能无交互完成），在需要输入口令的 `gate` 上不适用。

### 7.2 跳板机收紧：最小权限

本文的 `jump` 承担两个职责：被公网访问，以及把一个本地端口映射给 `gate:22`。这两件事都该限制到最小范围。

**给专用账号，不给 root。**  跳板只用来转发，就用独立账号 `jumpuser`，不要用 root 或者与日常运维共用的高权限账号。该账号的 `authorized_keys` 可以给特定公钥加 restrict 选项。下面是一个示例（一条长行，实际写入时不能换行）：

```text
restrict,port-forwarding,permitopen="127.0.0.1:41022" ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI... jump-key
```

`restrict` 会关闭端口转发、代理转发、X11 图形转发（类 Unix 系统的窗口协议）、pty 分配等一堆能力，后面的 `port-forwarding` 再把需要的端口转发打开，`permitopen` 把允许转发到的目的地钉死在 `127.0.0.1:41022`。这样即使这把私钥泄露，对方拿它也只能借道 `jump` 连到 `gate` 的 22，无法在跳板上开 shell、装后门或内网横向扫描。`sshd(8)` 里还支持 `permitlisten` 限制远端监听、`command` 强制命令等选项，按需叠加。

**在服务端再拦一道。**  只靠客户端 `authorized_keys` 还嫌单薄，可以在 `jump` 的 `sshd_config` 里加匹配段，对 `jumpuser` 收紧策略：

```sshdconfig
Match User jumpuser
    AllowTcpForwarding local
    PermitOpen 127.0.0.1:41022
    AllowAgentForwarding no
    X11Forwarding no
    PermitTTY no
```

`AllowTcpForwarding local` 只允许本地转发（包含 `-L`、`-W` 这类客户端发起的 `direct-tcpip`），关闭 `-R` 方向的 `forwarded-tcpip`；`PermitOpen 127.0.0.1:41022` 把目标限定死；`PermitTTY no` 禁止分配终端。对 `gate` 也可以用同样的思路，把 `ops` 限制为只能转发到 `192.0.2.50:22`。修改 `sshd_config` 后要先跑 `sshd -t` 检查语法，再重载服务。

**别在跳板上留私钥。**  这是 `ProxyCommand` 模式最该守的纪律：进入内网的后两跳凭据只放在工作站，跳板上不存任何通往内网的私钥或密码。相反，如果采用「先 `ssh jump`、再在跳板 shell 里敲 `ssh gate`」的交互跳板方式，跳板上必然存着下一跳的密钥或要人工输入密码，安全边界随之扩大。代理式跳板最大的价值就在这里。

### 7.3 代理转发：方便但危险

有的工作流（比如在远端机器上 `git pull` 私有仓库）需要让远端访问你的私钥，于是用 `ssh -A` 或 `ForwardAgent yes` 开启 SSH 代理转发。原理是：远端 `sshd` 在 `/tmp/ssh-XXXX/agent.PID` 建一个转发套接字，远端进程通过它把签名请求经 SSH 连接送回你的本机 `ssh-agent`，由本机完成签名，私钥本身不离开本机。

听起来比拷私钥安全，但风险在于：**远程机器上拥有足够权限的人（包括 root），可以借用这个套接字在你不知情时使用你的密钥做认证**，而且不需要拿到私钥本体。OpenSSH 的 `ssh(1)` 手册在介绍 `-A` 时也给出提醒，并建议更安全的替代方案是用跳板主机（`-J`）。本文的 `ProxyCommand` / `ProxyJump` 恰好没有打开代理转发：每一跳都是本机 ssh 进程自己完成认证，跳板看不到你的 `ssh-agent`。除非明确需要且信任远端，`ForwardAgent` 保持默认的 `no`。

### 7.4 保活、超时与自动重连

第 5 章讲过 NAT 表项老化和「假活」连接。解决办法分三层：

1. **SSH 层保活。**  在容易空闲断链的 `Host` 块里加 `ServerAliveInterval 15` 与 `ServerAliveCountMax 3`。客户端每 15 秒通过加密通道给服务端发一个探测包，连续 3 次约 45 秒没有响应就判定连接失效并退出。若希望服务端也能清理死连接，可在 `sshd_config` 里设 `ClientAliveInterval` 与 `ClientAliveCountMax`。
2. **转发失败即退出。**  对 `-L`、`-R` 这类转发，加上 `ExitOnForwardFailure yes`，让本地端口被占用或远端拒绝转发时直接退出，而不是占着进程什么都不做。`ssh_config(5)` 说明该选项默认是 `no`，所以不写的话失败会被静默忽略。
3. **外部守护自动重连。**  无人值守的反向隧道通常交给 `autossh`：它负责拉起一条 `ssh` 并在对方退出时重启。常见写法是：

```bash
autossh -M 0 -N \
  -o "ServerAliveInterval 30" -o "ServerAliveCountMax 3" -o ExitOnForwardFailure=yes \
  -R 127.0.0.1:9000:127.0.0.1:8000 jump
```

`-M 0` 关闭 `autossh` 自带的监测端口，改为依赖 OpenSSH 的 `ServerAlive` 心跳判断断线，避免额外开一路回环端口。要开机自启且进程掉了自动拉起，可以交给 systemd 用户服务，例如把上面那条命令写进 `~/.config/systemd/user/ssh-reverse.service` 的 `ExecStart`，再 `systemctl --user enable --now ssh-reverse.service`，服务段设 `Restart=always`、`RestartSec=10`。

### 7.5 常见模式与反模式清单

| 做法 | 评价 |
| --- | --- |
| 跳板只暴露一个高位端口，且仅允许公钥登录 | 推荐；配合 `PermitOpen` 和 `restrict` 更稳妥 |
| 内网凭据全部留在工作站，跳板不存私钥 | 推荐；这是代理式跳板的正确姿势 |
| 为每个环境单独生成密钥，并给私钥设口令 | 推荐；减少一把钥匙开所有门的风险 |
| 对公网跳板开放密码登录或 root 登录 | 应避免；互联网上的自动化爆破每天都在跑 |
| 跳板上开 `GatewayPorts yes` 且不设防火墙 | 高风险；等于把内网端口通过跳板送上网 |
| 对不可信的跳板开 `ssh -A` | 高风险；跳板上的高权限用户可借用 agent |
| 多个项目共用同一把无口令私钥在跳板和本机之间拷来拷去 | 应避免；一旦泄露无法界定影响面 |
| 把 `ControlPath` 放在共享目录 | 应避免；本机其他用户可能劫持复用套接字 |

### 7.6 本章小结与下一步

到这里，日常使用多级跳板涉及的四件事都有了操作方案：用 `ControlMaster` 减重复握手（并知道 Windows 上不可用）、用 `restrict` 与 `sshd_config` 的匹配段收紧跳板、用不转发 agent 的策略守住密钥边界、用 `ServerAlive` 加 `autossh` 保证连接不会无声无息地死掉。下一章把排障时最常遇到的八种故障按现象归类和定位，并给出每种情况的具体检查命令。

## 第 8 章　故障排查手册

第 7 章补上了复用、收紧与保活的工程手段，但配置复杂之后，出错的组合也变多了。这一章是一份按现象查因的排障手册：先用一张决策流程图把故障定位到某一跳，再用八类现象对照表给出检查命令，最后归纳五件最常用的诊断工具。

### 8.1 先记住一张定位流程图

遇到 `ssh inner-dev` 失败，不要从头翻日志，按从内向外的顺序把三层逐个排掉：

```mermaid
flowchart TD
    A["ssh inner-dev 失败或卡住"] --> B{"ssh -v jump 能连通并出现 Authenticated to 吗？"}
    B -- 否 --> B1["问题在第一层：网络、端口、防火墙、jump 的 sshd、本机密钥与 known_hosts"]
    B -- 是 --> C{"ssh -W 127.0.0.1:41022 jump 会立刻报错退出吗？"}
    C -- 是 --> C1["问题在 jump 的转发权限或端口映射：查 AllowTcpForwarding、PermitOpen、映射进程是否存活"]
    C -- 否 --> D{"手工用 ProxyCommand 连 gate 能到达目标跳的登录或密码提示吗？"}
    D -- 否 --> D1["问题在 gate 的 sshd 或网络：查 gate 是否监听 22、映射是否正确指向 gate:22"]
    D -- 是 --> E["前两跳已通：问题在第三跳，查 192.0.2.50 的可达性、sshd 状态、dev 的认证配置"]
```

这张图只负责把问题定位到某一跳，具体原因还要靠下面的现象对照表。

### 8.2 八类常见故障速查

| 现象 | 最可能的位置 | 排查命令与处理 |
| --- | --- | --- |
| `ssh: connect to host jump.example.com port 2202: Connection timed out` | 第一层网络 | 用 `nc -vz jump.example.com 2202` 或 `Test-NetConnection jump.example.com -Port 2202` 测端口；查云服务器安全组、本机出站防火墙、`jump` 上 `sshd` 是否监听 2202 |
| `Connection refused` | 第一层或第二层的监听 | 在 `jump` 上执行 `ss -tlnp` 看 2202 与 41022 有没有人监听（可用 `grep -e 2202 -e 41022` 再过滤）；查 `socat` 或端口映射进程是否挂了；确认目标端口不是被别的服务占用 |
| `Permission denied (publickey)` | 第一层认证 | 看 `ssh -vvv jump` 中 `Offering public key` 与 `Authentications that can continue`；查本机私钥权限（Linux 上 `chmod 600`，Windows 上检查访问控制列表（ACL））、公钥是否真的写入了 `jump` 的 `~/.ssh/authorized_keys`、用户名是否正确 |
| `Permission denied, please try again` | 第二或第三层密码认证 | 输错密码、账号被锁、或服务端关闭了密码认证。自动化脚本里若写了 `BatchMode=yes`，需要密码的那一跳会直接失败而不是弹提示，这属于预期行为，改成密钥认证或由交互式终端执行 |
| `channel 0: open failed: administratively prohibited: open failed` | 转发权限 | 说明 SSH 登录和认证都成功了，但服务端拒绝开 `direct-tcpip` 通道。在对应机器上执行 `sshd -T`，在输出里检查 `allowtcpforwarding`、`permitopen`、`disableforwarding` 三个键，确认 `AllowTcpForwarding` 不是 `no`、`PermitOpen` 包含目标地址端口 |
| `kex_exchange_identification: Connection closed by remote host` 或连上又立刻被断开 | 端口指错、限流或封装协议不对 | 多半是端口映射指到了一个不是 SSH 的服务，或者 `sshd` 的 `MaxStartups`、`fail2ban` 拦了；在服务端看 `journalctl -u ssh` 或 `/var/log/auth.log` 对应时间段的记录 |
| `Host key verification failed` 或 `REMOTE HOST IDENTIFICATION HAS CHANGED` | `known_hosts` 冲突 | 常见于本文 `gate` 的 `HostName 127.0.0.1` 和本机别的 `127.0.0.1` 记录撞车，加 `HostKeyAlias gate`；确需更新时先核对对方指纹，再用 `ssh-keygen -R <host>` 删旧记录后重连，不要图省事设 `StrictHostKeyChecking=no` |
| 连上后几分钟不操作就卡死，必须重开；或日志报 `Broken pipe`、`Connection reset by peer` | 中间 NAT 老化或链路抖动 | 给对应 `Host` 块加 `ServerAliveInterval 15`、`ServerAliveCountMax 3`；反向隧道用 `autossh` 守护；检查 `jump` 的 `ClientAliveInterval` |

另有一条不算故障的「假故障」：执行 `ssh -W 127.0.0.1:41022 jump` 后终端不回提示符，可能只打印一行对端 `sshd` 的版本横幅，也可能什么输出都没有。这是 `-W` 的正常表现（它只转发标准输入输出，不开 shell），按 `Ctrl+C` 退出即可，不要以为连上了又断了。

### 8.3 五件趁手的诊断工具

五件工具能覆盖多数排障场景：

1. `ssh -G <别名>`：在发起连接前打印最终生效的配置，查 `ProxyCommand` 有没有展开错、`User` 和 `Port` 有没有被前面的 `Host` 块抢走。
2. `ssh -vvv <别名>`：连接过程逐条打日志。重点看 `Executing proxy command`、`Authenticated to ...`、`channel 0: open` 这类行；把输出重定向到文件再搜比翻屏靠谱。
3. `nc -vz host port`（Windows 可用 `Test-NetConnection host -Port port`）：只测 TCP 端口通不通，把「网络问题」和「SSH 认证问题」分开。
4. `ss -tlnp`（Windows 用 `netstat -ano`）：看某个端口到底有没有监听、监听在哪个地址上。`-L` 监听口不出现，八成是进程没起来或已被别的程序占了端口。
5. `sshd -T` 与 `journalctl -u ssh`：`sshd -T` 会打印服务端实际生效的配置（包括各个 `Match` 段展开后的结果），比肉眼读 `sshd_config` 准；服务端日志能告诉你连接有没有到达、卡在认证哪一步。

### 8.4 本章小结与下一步

排障的核心是分层隔离：先确认第一层能进 shell，再确认 `-W` 能开通道，最后才是目标机的认证与网络。八类现象覆盖了多级跳板从端口连通性到保活的大部分坑。下一章把整篇内容压成一页纸的回顾，给出一份可照着做的搭建清单，并附上全部参考资料。

## 第 9 章　总结与参考

第 8 章的排障流程建立在前面所有机制之上，走到这里，读者已经能解释这条链路从建立、使用到坏掉的全过程。最后一章把整篇内容压成一页纸的回顾和一份可照着做的搭建清单，并列出全部一手资料与站内延伸阅读，方便日后查阅。

### 9.1 一页纸回顾

如果合上文章只记五句话，记下面这五句：

1. **SSH 协议分三层**：传输层负责密钥交换、服务器认证与加密；用户认证层证明你是谁；连接层把一条加密连接拆成多个互不干扰的通道（RFC 4251、4253、4254）。
2.  **`-L`** **、**  **`-R`** **、**  **`-D`** **、**  **`-W`** **都是通道的不同用法**：`-L` 和 `-W` 由客户端请求 `direct-tcpip` 通道，`-R` 由服务端反开 `forwarded-tcpip` 通道，`-D` 按每个 SOCKS5 请求各开一条 `direct-tcpip`；`-W` 不带监听口，只把标准输入输出接上通道。
3. **`ProxyCommand ssh -W`** **是进程接力**：每条跳板 SSH 客户端进程用标准输入输出管道相连，外层加密后的字节被内层当作普通数据再加密一次；三层嵌套意味着三次握手、三次认证、三层加解密。
4. **凭据留在工作站，跳板只搬字节**：代理跳板模式下每跳的认证都由本机客户端发起，跳板上不存下一跳私钥；配合 `restrict`、`permitopen`、`AllowTcpForwarding local`、`PermitOpen` 可以把它锁成纯转发角色。
5. **能用不等于好用**：延迟随跳数叠加，TCP-over-TCP 在丢包链路上会出现吞吐塌陷，NAT 老化需要 `ServerAlive` 保活，大量并发会话需要连接复用（`ControlMaster`，Win32-OpenSSH 不支持），无人值守的反向隧道交给 `autossh` 加 systemd。

### 9.2 照着做：从零搭一条三级链路的清单

1. **准备入口**：选一台公网可达的 Linux 机器作为 `jump`，装 `openssh-server`，新建专用账号 `jumpuser`，把它的 shell 设为不可交互（如 `/usr/sbin/nologin`），只接受公钥登录。
2. **搭端口映射**：把 `gate:22` 映射到 `jump` 的 `127.0.0.1:41022`。生产环境用防火墙 DNAT、容器端口发布或 frp，实验环境用 `socat`。
3. **收紧跳板**：在 `jump` 的 `sshd_config` 里为 `jumpuser` 设置 `AllowTcpForwarding local`、`PermitOpen 127.0.0.1:41022`、`PermitTTY no`；在 `gate` 的 `sshd_config` 里为 `ops` 设置 `AllowTcpForwarding local`、`PermitOpen 192.0.2.50:22`。每次修改后先 `sshd -t` 再重载。
4. **工作站生成密钥**：`ssh-keygen -t ed25519 -a 100`，设口令，公钥装入 `jump` 的 `authorized_keys`；`gate` 与目标机也尽量换成各自独立的密钥，关掉密码登录。
5. **写**  **`~/.ssh/config`**：按 6.2 节的三个 `Host` 块写入；`gate` 加 `HostKeyAlias gate`；各块加 `ServerAliveInterval 15`、`ServerAliveCountMax 3`；Linux/macOS 上需要时再加 `ControlMaster` 三件套。
6. **逐层验证**：收紧前 `ssh jump` 能进 shell；收紧为仅转发账号后，以 `ssh -v jump` 日志中出现 `Authenticated to` 作为第一层通过标准。`ssh -W 127.0.0.1:41022 jump` 不报错并挂住；`ssh inner-dev` 通过 `gate` 的认证并落到目标机。
7. **确认身份**：登录后在目标机执行 `hostname` 与 `whoami`，确认真的到了目的地。
8. **补充运维**：需要长期反向隧道时用 `autossh -M 0` 加 systemd；每月检查一次跳板的认证日志与密钥清单；任何新增端口映射都要同步更新 `PermitOpen` 与防火墙。

### 9.3 参考资料

以下资料均于 2026 年 12 月 23 日核对可访问：

1. OpenSSH 手册页 `ssh(1)`：[https://man.openbsd.org/ssh.1](https://man.openbsd.org/ssh.1)（`-W` 的隐含选项、`-A` 的风险提示、`-J`、`-L/-R/-D`、保活参数）
2. OpenSSH 手册页 `ssh_config(5)`：[https://man.openbsd.org/ssh_config.5](https://man.openbsd.org/ssh_config.5)（`ProxyCommand`、`ProxyJump`、配置优先级、`ControlMaster`、`ExitOnForwardFailure`、`ServerAliveInterval`）
3. OpenSSH 手册页 `sshd_config(5)`：[https://man.openbsd.org/sshd_config.5](https://man.openbsd.org/sshd_config.5)（`AllowTcpForwarding`、`GatewayPorts`、`PermitOpen`、`PermitListen`、`DisableForwarding`、`ClientAliveInterval`、`MaxSessions`）
4. OpenSSH 手册页 `sshd(8)`：[https://man.openbsd.org/sshd.8](https://man.openbsd.org/sshd.8)（`authorized_keys` 的 `restrict`、`permitopen`、`permitlisten`、`command` 等选项；`known_hosts` 格式）
5. RFC 4251《The Secure Shell (SSH) Protocol Architecture》：[https://www.rfc-editor.org/rfc/rfc4251](https://www.rfc-editor.org/rfc/rfc4251)
6. RFC 4252《The Secure Shell (SSH) Authentication Protocol》：[https://www.rfc-editor.org/rfc/rfc4252](https://www.rfc-editor.org/rfc/rfc4252)
7. RFC 4253《The Secure Shell (SSH) Transport Layer Protocol》：[https://www.rfc-editor.org/rfc/rfc4253](https://www.rfc-editor.org/rfc/rfc4253)
8. RFC 4254《The Secure Shell (SSH) Connection Protocol》：[https://www.rfc-editor.org/rfc/rfc4254.txt](https://www.rfc-editor.org/rfc/rfc4254.txt)（通道多路复用、`SSH_MSG_CHANNEL_OPEN`、`tcpip-forward`、`direct-tcpip` 与 `forwarded-tcpip`）
9. RFC 1928《SOCKS Protocol Version 5》：[https://www.rfc-editor.org/rfc/rfc1928.txt](https://www.rfc-editor.org/rfc/rfc1928.txt)
10. OpenSSH Release Notes：[https://www.openbsd.org/openssh/releasenotes.html](https://www.openbsd.org/openssh/releasenotes.html)（7.3 加入 `ProxyJump` 与 `-J` 的时间、10.6 与 10.6p2 的版本内容）
11. Microsoft Learn《OpenSSH for Windows Overview》：[https://learn.microsoft.com/zh-cn/windows-server/administration/openssh/openssh-overview](https://learn.microsoft.com/zh-cn/windows-server/administration/openssh/openssh-overview)（Windows 10 1809 起为按需功能、Windows Server 功能状态）
12. Win32-OpenSSH 不支持连接复用的社区记录：[systhoughts](https://systhoughts.com/posts/ssh-config-tricks-nobody-taught-you)、[StackHarbor](https://stackharbor.com/en/knowledge-base/ssh-connection-multiplexing-controlmaster/)、[lcfr](https://lcfr.io/posts/local-ssh-2fa-bypass/)（二手资料，供 Windows 用户参考）
13. frp 官方文档《Concepts》：[https://gofrp.org/en/docs/concepts/](https://gofrp.org/en/docs/concepts/)（frpc 与 frps、支持协议、STCP/XTCP 模式）
14. frp 包文档：[https://pkg.go.dev/github.com/fatedier/frp](https://pkg.go.dev/github.com/fatedier/frp)（v0.10.0 起支持 TCP 流多路复用）
15. Tailscale 官方博客《How Tailscale Works》：[https://tailscale.com/blog/how-tailscale-works](https://tailscale.com/blog/how-tailscale-works)（WireGuard 数据面、控制面协调、STUN/ICE 打洞与 DERP 中继）
16. Olaf Titz《Why TCP Over TCP Is A Bad Idea》（镜像）：[https://wiretapped.mirrorservice.org/network-security/cipe/docs/tcp-tcp.html](https://wiretapped.mirrorservice.org/network-security/cipe/docs/tcp-tcp.html)
17. SPIE Proceedings Volume 6011《Performance, Quality of Service, and Control of Next-Generation Communication and Sensor Networks III》：论文《Understanding TCP over TCP: Effects of TCP Tunneling on End-to-End Throughput and Latency》，[https://www.spie.org/Publications/Proceedings/Volume/6011](https://www.spie.org/Publications/Proceedings/Volume/6011)
18. autossh 使用与保活说明：[jingsam《利用 ssh 反向穿透实现内网服务器自动部署》](https://jingsam.github.io/2019/06/14/deploy-with-autossh.html)、[Reitmaier《Reverse SSH Tunnels》](https://reitmaier.io/blog/reverse-ssh-tunnels/)、[腾讯云开发者社区《服务器动态 IP 导致 SSH 断连？》](https://developer.cloud.tencent.com/article/2753373)

到这里，这条三层链路从协议、命令、生命周期、代价、实验、加固到排障已经走完一圈。下次再看到 `ProxyCommand ssh -W %h:%p ...` 时，对照图 3 就能想起三条 `ssh` 进程如何用标准输入输出首尾相接，把每一层加密好的字节逐层递进内网。

### 9.4 术语速查表

| 术语 | 一句话解释 | 主要出现处 |
| --- | --- | --- |
| SSH 传输层 | RFC 4253 定义，负责密钥交换、服务器主机认证、加密与完整性 | 2.1、2.2 |
| SSH 用户认证协议 | RFC 4252 定义，用 `publickey`、`password` 等方法向服务端证明用户身份 | 2.3 |
| SSH 连接协议 | RFC 4254 定义，把一条加密连接复用为多个独立通道 | 2.4 |
| 通道（Channel） | 连接协议里的逻辑数据通道，所有终端会话和转发连接都跑在通道上 | 2.4 |
| `direct-tcpip` | 客户端向服务端发起的转发通道，`-L`、`-W`、`-D` 都用它 | 2.4、3.1、3.4 |
| `forwarded-tcpip` | 服务端反向向客户端打开的转发通道，`-R` 用它 | 2.4、3.2 |
| `-L` 本地转发 | 在客户端开监听口，把连接经 SSH 连接送往服务端可达的目标 | 3.1 |
| `-R` 远程转发 | 在服务端开监听口，把外部连接经 SSH 连接送回客户端可达的目标 | 3.2 |
| `-D` 动态转发 | 把本地端口变成 SOCKS5 代理，按请求逐个目标开 `direct-tcpip` 通道 | 3.3 |
| `-W host:port` | 不执行命令也不开本地监听口，仅将 stdin/stdout 接到指定目标的通道 | 3.4 |
| `ProxyCommand` | 指定一条由客户端执行的命令来提供到 `sshd` 的连接；本文用 `ssh -W` 串联多跳 | 3.5 |
| `ProxyJump` / `-J` | OpenSSH 7.3 起提供的多跳简写，与显式 `ProxyCommand` 二选一生效 | 3.6 |
| 原因码 1（`administratively prohibited`） | 服务端不允许转发或 `PermitOpen` 不匹配时，`SSH_MSG_CHANNEL_OPEN_FAILURE` 返回的拒绝原因 | 6.1、8.2 |
| `GatewayPorts` | 控制远程转发或本地转发的监听地址能否绑定非回环地址，默认 `no` | 3.2、6.5 |
| `AllowTcpForwarding` | 服务端是否允许 TCP 转发，默认 `yes`，可设 `no`、`local`、`remote`、`all` | 5.2、7.2 |
| `PermitOpen` | 服务端限定 `direct-tcpip` 通道允许连接的目标地址与端口，默认 `all` | 5.2、7.2 |
| `ControlMaster` | 客户端连接复用，首个连接做控制套接字，后续连接共享通道；Win32-OpenSSH 不支持 | 7.1 |
| `ServerAliveInterval` | 客户端每隔多少秒发探测包，默认 0（不发）；配合 `ServerAliveCountMax`（默认 3）判活 | 5.3、7.4 |
| TCP-over-TCP | 把 TCP 连接装进另一条 TCP 连接导致的拥塞控制与重传互相干扰现象 | 5.3 |
| 三层嵌套 | `ProxyCommand` 逐跳嵌套形成三层独立 TCP 与 SSH 连接的结构 | 3.5、5.3 |

### 9.5 文档说明

- **AI 辅助声明**：本文的资料检索、提纲整理与初稿撰写使用了 AI 辅助工具；文中所有协议字段、版本时间、命令选项与默认参数均已回查第 9.3 节列出的 OpenSSH 手册页、RFC、Microsoft Learn 或官方项目文档，涉及数字估算的部分用独立脚本复算过。
- **核验范围**：OpenSSH 客户端与服务端选项、RFC 4251 至 4254 的协议流程、SOCKS5 命令码、OpenSSH 7.3 与 10.6 系列发布说明、Windows OpenSSH 支持范围、frp 与 Tailscale 的公开机制说明。Windows 上的连接复用限制没有上游官方手册的直接声明，依据社区文章与 issue 讨论，已在正文标注为二手资料。
- **版本基准**：2026 年 12 月 23 日整理。OpenSSH 版本基准为 10.6p2（2026 年 11 月 5 日发布），若后续版本有选项增删，请以 `man ssh_config`、`man sshd_config` 与对应 Release Notes 为准。
- **范围边界**：本文聚焦多级跳板与端口转发机制，SSH 证书（`@cert-authority`）、FIDO/U2F 硬件认证密钥、会话录像与集中审计平台属于身份治理和合规运维的独立主题，文中只在必要处提及，不展开。
