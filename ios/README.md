# Groovebox iPhone 工程（已通过云端模拟器编译，待真机验收）

这是可直接打开的 SwiftUI + WKWebView iPhone 安装工程，复用现有 Groovebox Web 播放器界面。它不是把播放器全部重写为 Swift，也不把 Node 服务放进手机。需先有 iPhone 能访问、证书有效的 HTTPS Groovebox 后台。电脑的 localhost 不是手机的服务器地址。

## 当前验证状态

当前开发机器只有 Command Line Tools，没有完整 Xcode、iOS SDK 或模拟器。基础工程已在 [云端运行 48455305408](https://github.com/daiss1984/Groovebox/actions/runs/48455305408)（提交 `01316bd3`）使用 Xcode 16.4 / iOS Simulator 18.5 SDK 得到 `BUILD SUCCEEDED`。**真机签名、IPA 导出和真机运行仍未验证**；不能把已有 WebKit 浏览器测试或模拟器 SDK 编译当作真机安装成功的证据。新增原生 UI 测试当前仅完成本地静态检查，等待云端实际运行。

已执行 `sh ios/checks/check.sh`：真实编译/运行 Foundation 地址和文件名测试；解析 Swift 语法；校验工程 plist、scheme、文件引用、iOS 17/自动签名设置和不透明 1024 图标。此脚本不替代 iOS SDK 编译或运行。

## 用 Xcode 安装到自己的 iPhone

1. 在 Mac 安装并启动完整 Xcode，完成首次组件和 iOS 平台安装。若仍指向 Command Line Tools，执行 `sudo xcode-select -s /Applications/Xcode.app/Contents/Developer`（Xcode 位于其他目录时相应调整）。
2. 打开 `ios/Groovebox.xcodeproj`，选择 **Groovebox** target → **Signing & Capabilities**，启用 Automatically manage signing，并选择自己的 Apple Development Team。默认 Bundle ID 为 `com.shaoshuaidai.musicer.groovebox.ios`；如账号提示已被占用，改成自己名下唯一 ID。工程不包含任何 Team、证书、账号或密钥。
3. 连接并信任 iPhone，按系统要求开启开发者模式，选择该 iPhone 为运行目标（要求 iOS 17 或更新），点击 Run。实际签名和运行需按 Xcode 提示解决；个人开发签名的有效期和能力以账号及 Apple 当前政策为准。
4. 首次启动输入 `https://你的服务器域名/`，点击连接。只接受 HTTPS 根地址，拒绝 URL 内的账号/密码、路径、查询和片段。证书错误不会被绕过。
5. 如需分发安装包，选择真机 Archive，在 Organizer 中使用自己的签名配置导出；TestFlight/App Store 需另外满足 Apple 的账号、签名和审核要求。本目录没有预签名 IPA，也不保证商店审核。

完整 Xcode 下可先做无签名模拟器构建（这也尚未在当前机器执行）：

```sh
xcodebuild -project ios/Groovebox.xcodeproj -scheme Groovebox \
  -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath /tmp/groovebox-ios-build CODE_SIGNING_ALLOWED=NO build
```

## 已实现的原生外壳

- 原生服务器配置、HTTPS/同源边界、失败页重试与更换地址；地址保存在本机 UserDefaults。
- WKWebsiteDataStore.default 持久保存网页 Cookie/IndexedDB；没有设置账号或导入现有桌面用户资料。
- 主页面仅在配置的 origin 内导航；外部 HTTP(S) 主页面交系统浏览器，不把外站打开进主 WebView。无账号信息的 HTTPS 嵌入子框架可正常加载，用于网页中的外部视频等内容。
- 原生安全区布局、网页 alert/confirm/prompt 回调，保留网页导入控件由系统 WebKit 处理。
- WKDownload delegate 接收同源 HTTP 和同源 blob 下载，写入 App Documents/Downloads（唯一文件名，UTF-8 字节预算），成功/失败显示提示；顶部“本地下载”用 ShareLink 分享到“文件”。系统“文件”中也可访问 App Documents。分享不自动弹 sheet，避免与设置/下载列表竞争。
- 复用现有品牌图标。不声明后台音频模式，不绕过 ATS/TLS。

## 必须继续解决和真机验收的缺口

- **普通网页跳转 OAuth 尚未打通。** 当前授权链接去 Safari，而多个后端的 OAuth pending state 依赖原 WK Cookie；Safari 与 App 存储隔离，不能声称登录已可用。没有使用不安全的 Cookie/令牌复制桥。设备码、二维码、手动凭证等不依赖相同浏览器 Cookie 的路径需按具体服务另行真机验证。完整 OAuth 需要后续专门设计受支持的原生授权回调协议。
- **blob/ZIP 下载接口已写，未在 iOS 实机验证。** 需验证小/大音频、ZIP、长中文名、空间不足、取消、分享保存及 App 重启后打开本地文件。外站重定向下载会被取消并提示；网页直接导出的 blob 依赖实际 iOS WebKit 行为。未做原生下载进度、断点续传或已下载文件删除 UI。
- **后台播放、锁屏、耳机控制和离线恢复未验证。** 未启用未经验证的 `UIBackgroundModes=audio`，不承诺持续后台运行；当前未做原生 AVPlayer 播放器。
- 后续工程和测试变更仍需完整 Xcode 构建，真机签名问题尚待处理。还需在真实 iPhone 上验证导入、删除确认、搜索、窄屏键盘、安全区、YouTube 子框架和服务端掉线重试。
- 配置 HTTPS 地址并不等于部署服务。本工程不负责服务器公网部署；受保护反向代理、跨站 Cookie、证书与存储容量均需结合实际部署验证。

下载接口参考 Apple 的 [WKDownloadDelegate](https://developer.apple.com/documentation/webkit/wkdownloaddelegate)；接口实现存在不等于所有 iOS 版本和导出路径已验收。

## 隐私声明范围

`PrivacyInfo.xcprivacy` 已作为工程资源加入 App，只声明本 App 使用 UserDefaults 保存服务器设置，对应 `NSPrivacyAccessedAPICategoryUserDefaults` / `CA92.1`。依据 [Apple TN3183](https://developer.apple.com/documentation/technotes/tn3183-adding-required-reason-api-entries-to-your-privacy-manifest)。实际发行前仍需按最终 App、服务器及第三方服务的数据处理重新审查隐私说明和商店披露；此声明不推测或代表远程网页、后端或第三方服务的数据收集行为。

## 原生配置 UI 测试

`GrooveboxUITests` 已加入 shared scheme，只有一个连续场景：拒绝 HTTP → 拒绝 URL 内凭据 → 连接 `https://127.0.0.1:1/` 得到失败页 → 点击重试 → 更换地址 → 终止并重新启动 App → 在设置中核对原地址持久保存。不依赖真实网盘、公网服务器或 Apple 账号；不向产品添加测试后门。请使用全新模拟器，测试结束会保留该无效测试地址以验证真实持久化。

安装完整 Xcode 后，先启动一个全新 iPhone 模拟器，将下面 UDID 替换为该设备：

```sh
xcodebuild -project ios/Groovebox.xcodeproj -scheme Groovebox \
  -destination 'platform=iOS Simulator,id=SIMULATOR_UDID' \
  -derivedDataPath /tmp/groovebox-ios-ui \
  -resultBundlePath /tmp/groovebox-ios-ui.xcresult \
  CODE_SIGNING_ALLOWED=NO \
  -only-testing:GrooveboxUITests/ServerConfigurationTests test
```

本轮未在本机运行此 UI 测试，不能将 Swift 语法或工程结构检查当作 UI 测试通过。
