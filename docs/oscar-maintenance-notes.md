# 奥斯卡你完了 · 维护提示（给后续接手的 AI 与开发者）

> 写于 2026-11-02，对应 2026-11-01 代码审查的修复轮。修改明细与验证结果见 `docs/plans/2026-11-02-oscar-audit-fixes.md`，审查原文在井井桌面 `奥斯卡你完了-代码审查报告-2026-11-01.md`。代码注释里的 `audit H1`、`audit M7` 等编号与报告一一对应，可直接搜索。

## 先读这几条

1. **共享界面只有一份**：`review/` 同时打包进 Android 与 iOS。改 `review/core.js` 或 `review/app.js` 会同时影响两端。iOS 还会在 JavaScriptCore 里加载 `review/core.js`（`ios/Core/ChessRules.swift`），所以 `core.js` 的导出名不能随意改。
2. **版本号只改一处**：`review/version.json`。Gradle（`android/recorder/build.gradle.kts`）和 iOS 工程脚本（`ios/scripts/generate_project.py`）都从这里读取，界面版本取自原生 `status().version`。升版本时只改这个文件，另外 `ReleasePolicyTest` 里的示例 tag 与版本无关，不用跟着改。
3. **iOS 本轮只改了源码**：没有 Mac，Swift 代码和 `ios/Tests/CoreTests.swift` 新增的 3 个测试都没有编译过。下次有 Mac 时先跑 `ios/scripts/` 的生成与测试流程，再谈打包。

## 不要破坏的不变量

### 局面合法性（H2、L1）
- chess.js 0.12 只检查 FEN 语法，会允许「不走棋一方被将军」并能直接吃王。Stockfish 对这类局面行为未定义，iOS 引擎在进程内，可能整个 App 闪退。
- 网页统一入口：`S.positionProblem(fen)`（新起始局面，严格）与 `S.engineProblem(fen)`（送引擎前）。`S.move()` 永远拒绝吃王。`S.inferTurn()` 用于确认框自动选择先走方。
- Android 镜像实现：`PositionRules.kt`（`problem` / `strictProblem` / `sanitize`）。iOS 通过 `ChessRules.position()` 返回的 `problem`、`strictProblem`、`engineFen` 字段。三处规则要保持一致，改一处要同时改另外两处，并补 `tests/review-hardening.test.js`、`AuditHardeningTest.kt`、`CoreTests.swift`。
- 旧记录兼容：起始局面中与棋子不符的易位权在 `validate()` 时去掉；若主线因此无法重放则保留原值。不走棋方被将军的旧记录仍能打开浏览，只是不能分析。

### 重放缓存（H1）
- `core.js` 的 `replay(initialFen, moves)` 按「起始 FEN + 走法串」缓存冻结的行数据，最多 400 条。`timeline()` 每次复制行并现场挂上 `evaluation` 与 `review`，因为分析对象会被原地修改。不要把评估结果写进缓存行。
- `app.js` 的 `refresh()` 按 `id + updatedAt` 复用已校验记录。`save()` 会先改 `updatedAt`，所以保存过的记录一定会重新校验。若新增「不经 `save()` 就改写磁盘文件」的原生路径，记得同时更新 `updatedAt`，否则界面会继续显示旧对象。
- 复盘重绘时从时间线当前行的 FEN 生成只读棋盘。历史相关的重复次数取该行的 `repetitions`；落子与悔棋仍通过含完整历史的棋局。分支行和终局判断只在一次重绘内复用。

### 保存与分析（M6、M7、M12）
- 分析结果先 `markDirty()`，由 `armSave()` 600 ms 合并保存。用户主动「暂停分析」、离开复盘、App 进入后台、导出备份时调用 `flushSaves()` 立即落盘。`tests/review-audit-smoke.js` 依赖「点暂停后立即落盘」。
- 实时分析的整页重绘节流到每秒一次（`liveRender`）。
- budget 语义两端一致：有限时搜索完成后返回**请求值**，partial 与无限分析返回已用时间；终局结果始终视为最新。
- 原生 `saveGame` 带 `keepAnalysis`：保存时把磁盘上更深的分析合并回来（Android `GameStore.mergeAnalyses`，iOS `GameStore.mergeAnalyses`），避免界面旧副本覆盖原生刚合并的结果。

### 采集与识别（M4、M9、M10）
- `CaptureTracker.allowRollback`：练习题为 `true`（回到旧局面算撤回），完整对局为 `false`（改为待校对）。`CapturePipeline` 在创建、确认局面、续录三处都要设置。
- 受节点数或时间限制的搜索失败会缓存 1 秒（`LIMITED_RETRY_NS`），完整搜索失败一直缓存到局面变化。
- 采集与手记复盘区分三次重复、50 回合可申请和棋，以及五次重复、75 回合自动判和。将死优先。校验手记时，可申请和棋的局面保留原赛果与待校对提示。

### 引擎（M2、M3）
- Android `StockfishEngine.cancel()` 与发出 `go` 前的令牌检查共用 `searchLock`。不要绕过 `go()` 直接 `send("go ...")`。
- 网络文件只复制当前引擎选项默认值引用的文件，写临时文件、核对字节数、改名，并写 `*.ok` 标记。未被引用的旧副本会在启动时删除（ARM64 上可释放约 69 MB）。
- 截图识别、选框建议、录屏定位走 `visionExecutor`，不与引擎共用线程。

### 导出与导入（M1、L6）
- 备份与导入统一 32 MB（UTF-8 字节，`S.BACKUP_LIMIT`），单篇手记 12 MB（`S.RECORD_LIMIT`）。备份 JSON 不缩进。
- Android 大文件用 `exportBegin / exportAppend / exportCommit / exportAbort` 分块写入，切块时避开代理对。所有导出接口返回空串或错误信息，界面必须把错误显示出来。
- 自有 `schema:1` 备份按 32 MiB 限制恢复，外部走谱数组保留每批 500 局限制。导入先校验全部资料与关联，再提交手记、收藏和 Elo。网页版对整批手记只写一次；原生写入失败时逐篇撤回新增副本。

## 尚未处理、需要井井决定或真机验证

- **M11 正式签名**：仍是 debug 签名。改为 release 需要新建签名密钥，并且新签名的安装包无法覆盖安装旧的 debug 版，属于发布决策。
- **按 ABI 分包**：会改变 Release 附件形态和更新检查逻辑，未做。
- **L8 评分口径、L9 书本库**：改动会让已有表现分和角标整体变化，未做。
- **双端识别阈值分叉**（`BoardVision.swift` 的 `best>2` 与 `BoardRecognizer.kt` 的 `best>8`）：需要真机样本对比后再统一。
- **需真机确认的行为**：完整对局结束后回看旧局面可能留下待校对项；回看画面恰好能接上合法走法时，可能生成续录分段。三次重复后若多邻国直接结算，复盘保留末尾提示供用户核对。
- `app.js` 仍是单个大 IIFE，审查报告第四节的拆分建议本轮未做。

## 打包注意

- 不要运行 `gradlew clean`：本地公开仓库快照放在 `android/recorder/build/reports/github-oscar-youre-done/`，clean 会把它一起删掉。
- `packageDebug --rerun` 能去掉 debug 增量打包留下的空洞，得到压实的 APK，但会清空 `android/recorder/build/outputs/apk/debug/`。先把要保留的旧版 APK 移到别处；已发布版本可用 `gh release download` 取回并按 Release 里的 SHA-256 核对。

## 常用验证命令

```powershell
npm test                                   # 含 tests/review-hardening.test.js
$env:NODE_PATH="$HOME\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\node_modules"
node tests/review-audit-smoke.js           # 其他 tests/review-*-smoke.js 同理
$env:JAVA_HOME="$HOME\.jdks\temurin-24.0.2"
Set-Location android; .\gradlew.bat :recorder:testDebugUnitTest :recorder:lintDebug :recorder:assembleDebug
```
