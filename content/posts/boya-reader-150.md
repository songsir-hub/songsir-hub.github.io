+++
title = "博雅阅读器 1.5.0：一百多 KB 的本地阅读工具"
description = "一个能装下 EPUB、HTML、DOCX、TXT 的一百多 KB 安卓阅读器，附带神经语音朗读与有声读物闭环。"
date = 2026-11-27T09:00:00+08:00
author = '松朗'
categories = ['IT应用']
tags = ['博雅软件', '阅读器', '安卓', '开源']
featured_image = '/images/boya-reader-150-cover.svg'
+++

一本电子书在手机上打开，最怕的不是打不开，而是为一个阅读功能装上一个几十兆的应用。

博雅阅读器反过来做：整个 APK 一百多 KB，只留下阅读这件事。EPUB、HTML、DOCX、TXT 都能直接打开，自动索引书库、字号与背景可调。点正文任意一处，从那句读起；朗读时当前段落高亮并跟随滚屏，可后台播放，音色与语速自动记忆。无广告；阅读或利用终端内置 TTS 朗读时不收集、不上传任何数据。

{{< figure src="/images/boya-reader-150-cover.svg" caption="博雅阅读器 1.5.0" >}}

### 关于朗读

默认用设备自带的 TTS 引擎，音质取决于厂商预装了什么。若想要接近真人的声音，可搭配开源的 TTS Server 使用微软神经音色——这一步需要联网，待朗读文本会发送给语音服务方。终端内置 TTS 朗读则完全离线。语速六档，从 0.8× 到 2.0×。

### 三件工具，一条链路

阅读器之外还有两件：一个单文件的有声读物播放模板（新概念英语点读 HTML，含音频），一个把电子书批量转成逐句音频与 LRC 时间标签的有声读物生成器。生成器目前暂不随软件推出，有需要可按需提供服务。

输入一本书 → 双语有声书 → 拷进设备点读，这条链路在老设备上也能走通：老机版支持点读自播放页面，本地音频播放不依赖 TTS 引擎。该版本仅在一台 Android 4.4 手机与一台 Android 5.0 平板上实测，均正常。

### 下载

| 渠道 | 用途 | 链接 |
|---|---|---|
| 蓝奏云（小巧版） | 国内主下载，免登录 | 新机版 https://wwamk.lanzoum.com/iOFZk4hwhfja 提取码 dh9f；老机朗读版 https://wwamk.lanzoum.com/iPl8K4hwhq0h 提取码 h5nu；点读模板 https://wwamk.lanzoum.com/iUhfi4hwhfkb 提取码 8g7m；老机朗读所需讯飞语音引擎 https://wwamk.lanzoum.com/iAUVg4hwhyvg 提取码 ggtw |
| 蓝奏云（四卷全量礼包） | 含 NCE 8 册音频 + 双 APK + 赠书，约 380 MB，四卷一起下载解压 | 卷1 https://wwamk.lanzoum.com/iBwIM4hwjr7c 提取码 863t；卷2 https://wwamk.lanzoum.com/iKPoa4hwiv0d 提取码 5ux9；卷3 https://wwamk.lanzoum.com/ieIon4hwin3i 提取码 a554；卷4 https://wwamk.lanzoum.com/iX6uR4hwiowd 提取码 2tfh |
| GitHub Release | 源码、版本历史、SHA256 校验 | https://github.com/songsir-hub/tf-html-reader/releases/tag/v1.5.0 |

新机版需 Android 7.0 以上；老机版在一台 Android 4.4 手机与一台 Android 5.0 平板上验证，均正常试用。4.4 手机装上讯飞语音引擎并设为首选后朗读正常；未装 TTS 引擎时只能看书与点读本地音频。5.0 平板可正常朗读。未在其他机型上逐一验证，不保证全系兼容。

### 授权与联系

软件以 GPL-3.0 开源，允许个人及商业使用、修改与再发布，衍生作品须同样以 GPL-3.0 开源，永久免费。许可证全文见仓库 `LICENSE`。

个人网站：博雅小筑（songsir-hub.github.io，某些网络可能访问困难）
QQ 空间：https://user.qzone.qq.com/1397753106
邮箱：boyaware@qq.com

作者：松朗
