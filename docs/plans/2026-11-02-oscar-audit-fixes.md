# 2026-11-01 代码审查修复方案

> 来源：井井本地保存的《奥斯卡你完了代码审查报告（2026-11-01）》，未公开。井井要求按报告修改 Android、iOS 与共享网页代码，并记录修改。iOS 暂无 Mac，只改源码，不编译、不打包。修改完成后，井井授权以 Android 1.3.9（versionCode 16）发布并同步公开源码，见文末「发布」。

## 范围与取舍

| 编号 | 处理 | 要点 |
|---|---|---|
| H1 | 修 | `core.js` 按 `initialFen + moves` 缓存重放结果，`validate`、`timeline`、`variationRows` 共用；网页按 `id + updatedAt` 复用已校验记录；分支页不再逐条全量重放；iOS 列表不再在 JSC 里逐篇校验 |
| H2 + L1 | 修 | 新增统一局面合法性检查（双方各一王、不走棋方不能被将军、底线无兵、易位权与吃过路兵格一致）。入口拒绝、确认框自动推断先走方、分析和对战入口拒绝、禁止吃王；Android/iOS 引擎前再查一次 |
| M1 | 修 | 备份不缩进、按 UTF-8 字节统一 32 MB 上限；Android 改为分块写入并返回错误，不再静默 |
| M2 | 修 | Android 引擎在锁内复查令牌后再发 `go`，取消时若已开始搜索则补发 `stop`；识别类任务移到独立线程 |
| M3 | 修 | 只复制当前引擎引用的网络，临时文件写完校验后改名，带完成标记；未引用的旧副本清除 |
| M4 | 修 | 完整对局模式禁用回退匹配，改为留下待校对项 |
| M5 | 修 | iOS/Android 列表逐篇容错，并报告无法读取的手记，界面提示原文件仍保留 |
| M6 | 修 | iOS 有限时分析的 budget 改为请求值，与 Android 一致；终局结果视为已是最新；手动分析不再加深度 24 上限 |
| M7 | 修 | 挂起分析的保存改为脏标记加节流保存；实时分析的整页重绘节流到每秒一次 |
| M8 | 修 | 轮询只比较业务字段，后台暂停轮询，仅在列表相关字段变化时读取全部手记 |
| M9 | 修 | 受限搜索失败结果短时缓存 1 秒 |
| M10 | 修 | 只把将杀、逼和、子力不足视为强制终局；三次重复、50 回合继续观察，并给出提示 |
| M11 | 待井井决定 | 需要正式签名密钥，属于密钥与发布配置，本轮不创建、不修改签名 |
| M12 | 修 | Android/iOS 保存时与文件中已有分析合并，保留更深的结果 |
| L2–L7 | 修 | 通知栏快照加锁、VideoImporter 状态不可变替换、异常再抛保护、结束记录改为原生事件、批量导入失败回滚、首次分析超时延长 |
| L8、L9 | 不改 | 评分口径与书本库属于产品设计，改动会让已有表现分整体变化，需另行讨论 |
| L10 | 修 | APK 与 iOS 资源排除棋子素材源图与提示词；按 ABI 分包涉及发布形态，待定 |
| L11 | 修 | 分析超过 7000 条时优先保留主线与分支局面；修订记录保留最近 50 份 |
| L12 | 修 | 版本号集中到 `review/version.json`，Gradle、iOS 工程脚本读取；界面从原生状态读取 |
| L13 | 部分修 | README 过期描述、iOS 源码链接、`ready` 可见性、导出写盘线程、截图大图释放。双端识别阈值分叉需真机样本验证，不改 |

## 兼容性

- 记录格式不变，不迁移数据。旧记录的起始局面若有与子力不符的易位权，读取时自动去掉，若因此主线无法重放则保留原值。
- 起始局面中不走棋方被将军的旧记录仍可打开和浏览，但分析与对战入口会拒绝并说明原因。
- 备份 JSON 结构不变，只是不再缩进。

## 改动文件

| 层 | 文件 | 对应编号 |
|---|---|---|
| 共享核心 | `review/core.js` | H1 重放缓存；H2/L1 `positionProblem`、`engineProblem`、`checkPosition`、`sanitizeRights`、`inferTurn`，`move()` 拒绝吃王；L11 分析保留与修订上限；M1 `BACKUP_LIMIT`、`utf8Length` |
| 共享界面 | `review/app.js` | H1 记录复用与渲染内局面缓存、分支页取缓存行；H2 确认框推断先走方、确认与分析入口拦截、棋盘不提供吃王；M1 不缩进备份与分块导出；M5 无法读取提示；M6 终局视为最新；M7 合并保存与重绘节流；M8 轮询；L5 `captureFinished`；L6 导入回滚；L7 首次超时 90 秒；L12 版本取自原生 |
| 版本 | `review/version.json`（新）、`android/recorder/build.gradle.kts`、`ios/scripts/generate_project.py` | L12；L10 排除素材源图、提示词与 md |
| Android | `PositionRules.kt`（新） | H2/L1 |
| Android | `StockfishEngine.kt` | M2 `searchLock` + `go()`；M3 `installNetwork`；H2 引擎前拦截与易位权清理 |
| Android | `MainActivity.kt` | M1 导出返回错误、`exportBegin/Append/Commit/Abort`、写盘移出 UI 线程；M2 `visionExecutor`；M5 `damagedGames`；M12 `keepAnalysis`；L5 监听结束；L13 `@Volatile`、版本缓存 |
| Android | `GameStore.kt` | M5 `damaged`；M12 `mergeAnalyses` |
| Android | `CaptureTracker.kt` | M4 `allowRollback`；M9 受限失败缓存 1 秒 |
| Android | `CapturePipeline.kt` | M4 按模式设置回退；M10 `forcedEnd()`；H2 确认局面严格检查 |
| Android | `CaptureService.kt` | L2 通知与悬浮文本在锁内取快照；L5 `onFinished` |
| Android | `VideoImporter.kt` | L3 状态整体替换、读取共享字段加锁；L4 捕获 Throwable 且保存失败不再抛出；H2；释放预览大图 |
| Android | `ScreenshotImporter.kt` | H2；保存后释放大图 |
| iOS | `Core/GameStore.swift` | H1 列表不再逐篇 JSC 校验；M5 `damaged`；M12 `keepAnalysis` |
| iOS | `Core/ChessRules.swift` | H2 `position()` 返回 `problem`、`strictProblem`、`engineFen` |
| iOS | `App/StockfishService.swift` | H2 拦截；M6 budget 语义 |
| iOS | `App/OscarViewController.swift` | M5、M6 手动分析深度、M12、L12 版本、L13 源码链接、导出上限 32 MB |
| iOS | `App/ImageImporter.swift`、`App/NativeBridge.js` | H2；M5 桥接 |
| 文档 | `docs/OSCAR-README.md` | L13 网络说明与下载链接 |
| 测试 | `tests/review-hardening.test.js`（新）、`tests/review-ios.test.js`、`AuditHardeningTest.kt`（新）、`ios/Tests/CoreTests.swift` | 新增回归 |

## 验收结果（2026-11-02）

- `npm test`：65 项通过（原 56 项 + 新增 9 项），核心行为、控制格与两套开局校验通过。
- 网页冒烟 16 个脚本通过：`review-mobile/session/variation/audit/export-options/notebooks/correction/interaction/navigation/perspective/growth/theme/night-smoke`、`review-capture-continuation-ui`、`review-branch-comparison-ui`、`review-capture-regression-ui`。`review-audit-smoke` 首轮暴露「主动暂停后应立即落盘」，已改为主动暂停、离开与后台时立即保存，导航暂停才合并保存。
- H1 基准（桌面 Node，50 局 4000 步）：`summary` 全量 129 ms → 首次 2.5 ms、重复 0.8 ms；首次 `validate` 116 ms → 139 ms（多了合法性清理），之后由 `id + updatedAt` 复用。
- Android：两个模块 `testDebugUnitTest lintDebug assembleDebug` 通过；recorder 单元测试 22 项（新增 5 项）全部通过；lint 未新增涉及本轮文件的问题。APK 条目压缩总量 178.4 MB → 159.6 MB，素材源图与提示词已不在包内（debug 增量打包未压实，APK 文件本身大小暂未变化，正式重新打包后才会体现）。
- x86_64 模拟器覆盖安装新 APK（保留原有测试数据）：`review-android-smoke`、`review-session-android`、`review-interaction-android`、`review-export-native-smoke` 通过；旧网络文件无标记，被重新复制并写入 `.ok`，大小一致；界面导出备份走分块路径（150 万字符、3 块），JSON 完整，emoji 无损。
- `review-variation-android.js` 失败于角标即时断言与「2 步分支自动保存」断言。用已发布的 1.3.8 APK 配原版测试做对照，两处同样失败，属于 1.3.3「满 3 步自动保存」后该测试未更新的旧问题，本轮未改测试。
- iOS：未编译、未运行。仅完成 Node 侧桥接测试与人工代码核对。
- 未验证：ARM64 真机上的网络清理与 Stockfish 19 路径、多邻国真实界面下的 M4/M10 行为、M8 后台节流的实际耗电改善。

## 发布（2026-11-02）

- 版本号改为 1.3.9 / 16（只改 `review/version.json`）。重新完整打包后 APK 为 159,641,309 字节，签名证书与 1.3.8 相同，可覆盖安装。
- 发布到 `Nephelium/oscar-youre-done` 的 `v1.3.9`，附 APK、校验文件与两个 Android 引擎的对应源码。iOS 不附新安装包。
