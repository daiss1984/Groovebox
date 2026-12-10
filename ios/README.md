# Groovebox iPhone 原生版

默认进入原生本机曲库，使用 SwiftUI、AVPlayer 和本机文件存储；百度网盘通过原生 URLSession 设备码授权与下载。**这两部分不需要自己部署 Node.js 或 Web 服务器。**「服务器」标签是可选的旧网页兼容入口，使用它才需要可达的 HTTPS Groovebox 后台。

## 已实现范围

- 从系统「文件」导入音频，或把音频放到「文件 → Groovebox → NativeMusic → Inbox」再点击扫描。使用原文件保存独立副本，按 SHA256 去重；不同内容的同名文件保留两首。
- 原生播放、暂停、上一首、下一首、进度调整；按标题、艺人、专辑搜索和分类，单首或多选确认删除。删除只影响 App 的副本，Inbox 与外部原件保留；重启不会自动重新扫描已删除的歌曲。
- 已接入后台音频、锁屏播放信息及系统播放／暂停／切歌／进度命令；耳机断开会暂停，音频中断只在系统允许且仍为同一首歌时恢复。切入可选网页播放器会交出原生媒体控制；真机锁屏、耳机和来电行为仍需实机验收。
- 曲库目录采用原子提交。损坏、丢失目录及提交失败会保留原音频并报错，不会静默建立空曲库覆盖已有文件。
- 曲库文件读取、复制和校验在独立 actor 执行，界面只接收带版本的快照。取消会等待当前复制清理完毕，已提交歌曲保留；扫描后续失败仍显示前面成功导入的歌曲。运行中发现副本被外部删除会明确提示，可删除失效条目再重新导入，外部原件不会删除。
- 百度设备码登录、令牌刷新、分页浏览目录、下载原文件并导入播放。需要自行填写有网盘权限的 AppKey 和 SecretKey，凭据保存在本机 Keychain（ThisDeviceOnly）。设备授权不依赖网页回调地址或跨浏览器 Cookie。
- 百度目录支持多选音频后依次保存到本机，逐首显示状态及完成／失败统计。单首失败继续剩余任务，取消保留已保存的歌曲，切换标签不打断任务；批量保存不切歌。队列目前仅在进程中运行，下载期间应保持 App 前台，没有系统后台下载或断点续传。
- 可选服务器模式保留持久 WKWebView、原生失败重试及下载分享；不会在仅使用本机曲库时自动访问保存的服务器。

## 验证状态

本机只有 Command Line Tools，没有完整 Xcode。`sh ios/checks/check.sh` 会实际编译运行五组检查：HTTPS 地址和文件名、本机真实音频文件存储、存储 actor 的版本回执与复制中取消、URLProtocol 模拟百度服务的异步协议与下载、跨标签和批量下载生命周期；另检查 Swift 语法、工程引用、图标和隐私声明。这些测试不会读取现有网盘或工具凭据。大文件取消用例使用合成字节文件验证复制和清理，不作为格式解码能力或音质证明。

[独立版验收记录（f1176e5）](https://github.com/daiss1984/Groovebox/actions/runs/48483297754) 已通过 Xcode 16.4 / iOS 18.5 SDK 无签名编译、模拟器安装与启动、五组逻辑检查及两项原生界面用例，0 失败。用例包含两首真实 WAV 的切歌、返回桌面后播放时钟继续前进、搜索、多选删除和重启；删除后的文件检查确认两份 App 副本均已移除，两个 Inbox 原文件的 SHA256 均未改变。后续提交以[对应 CI 结果](https://github.com/daiss1984/Groovebox/actions/workflows/ios-build.yml)为准。

原生界面用例覆盖扫描真实 WAV、AVPlayer 时钟、搜索、删除与重启持久化，以及可选服务器的地址校验和失败恢复。模拟器通过不等于物理 iPhone、真实百度账号或后台锁屏验收通过。

## 在自己的 iPhone 上安装

1. 在 Mac 安装完整 Xcode 并完成首次组件安装，打开 `ios/Groovebox.xcodeproj`。
2. 选择 Groovebox target → Signing & Capabilities，启用 Automatically manage signing 并选择自己的 Apple Team。Bundle ID 为 `com.shaoshuaidai.musicer.groovebox.ios`，如提示占用可改成自己的唯一 ID。
3. 连接并信任 iPhone，按系统提示开启开发者模式，选择该 iPhone 后点击 Run。当前最低 iOS 17。
4. 可直接导入本机音乐；使用百度时，在「百度网盘」填写自己的应用配置，打开百度官方页面完成设备码授权，再返回 App。

免费 Personal Team 可用于自己的设备，描述文件七天到期后需要重新构建安装；TestFlight 需要相应开发者会员与分发配置，测试构建有效期最多 90 天。账号登录、信任确认和签名需由自己的账号完成，工程不包含预签名 IPA。[Apple 账号说明](https://developer.apple.com/help/account/basics/about-your-developer-account/) · [TestFlight](https://developer.apple.com/testflight/)

完整 Xcode 的无签名构建：

```sh
xcodebuild -project ios/Groovebox.xcodeproj -scheme Groovebox \
  -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath /tmp/groovebox-ios-build CODE_SIGNING_ALLOWED=NO build
```

## 仍需继续的验收与功能

- 真实百度应用权限、账号授权、会员下载限制、断网续传和速度仍需真实账号验证；模拟服务验证不能替代它们。
- 尚未实现原生歌单持续预缓存、系统后台下载、断点续传或完整原生播放队列。
- 在线歌词、封面及音质输出仍需继续实现或实机验证，不能宣称 Cotton Music 功能已全部匹配。
- 可选服务器模式的普通浏览器跳转 OAuth 尚未完成安全回调衔接；设备码等其他路径仍按各服务验收。原生百度设备码不使用该网页授权路径。
- 隐私声明覆盖本机设置与 App 容器／用户选择的文件元数据用途；实际分发还需按所连接服务的数据行为审查隐私信息。
