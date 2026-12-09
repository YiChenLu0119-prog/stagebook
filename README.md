# Stagebook · 走台本

**Now evolving from a single HTML tool into a full offline-first Stagebook App — native macOS desktop app, cross-platform desktop & mobile shells, built-in local production library, live rehearsal-room QR sync, and 100% backwards-compatible portable ZIP / HTML handoff.**

**现已从单一网页工具升级为完整的离线优先「走台本 App」形态——原生 macOS 桌面应用、跨平台桌面与移动端外壳、内置自动管理的本地演出库、排练室局域网扫码同屏，同时 100% 兼容原有离线 ZIP / 单文件 HTML 分享包。**

> **[App Form & Platforms / 全新 App 形态](#the-new-app-form--全新的-app-形态)** · **[What's New / 近期重磅更新](#whats-new--近期重磅更新)** · **[Quick Start / 三步上手](#start-in-three-steps--三步快速上手)** · **[Hamilton Demo / 汉密尔顿示例](#try-the-hamilton-production--体验汉密尔顿完整示例包)** · **[FAQ / 常见问题](#faq--常见问题)** · **[Download v10.1.2 Offline Archive / 旧版离线归档](https://github.com/YiChenLu0119-prog/stagebook/releases/download/v10.1.2/Stagebook-v10.1.2-offline.zip)** · [Roadmap](docs/ROADMAP.md)

![Stagebook App Edit workspace with partner hand-holding, actor-bound dance and golden beat diamonds on each actor's timeline row](docs/images/v10.2/blocking-choreo.jpg)

---

## The New App Form · 全新的 App 形态

**English:** Stagebook is no longer just a loose HTML file you hunt for in Downloads and risk losing when clearing browser cache. It is now built as a **true standalone rehearsal app** while keeping the zero-account, zero-cloud, open-folder philosophy intact:

**中文：** 走台本不再只是一个容易混在浏览器标签页里、清缓存就怕丢数据的孤立网页文件，而是真正面向剧团日常排练打造的**独立 App 形态**，同时完整保留「免账号、零云端依赖、数据完全握在自己手里」的原则：

| Platform / 形态 | English | 中文 |
| :--- | :--- | :--- |
| **macOS Native App** (`Stagebook.app` / `.dmg`) | Lightweight native Swift + WebKit app (`desktop/macos/`). Double-click from Applications—features **built-in managed local storage** (`~/Library/Application Support/Stagebook/Library/`), native Finder reveal & file dialogs, native **120Hz trackpad two-finger pinch-to-zoom** on the timeline, automatic rolling backups, and a one-click **QR LAN Sync Room**. | 轻量原生 Swift 客户端（`desktop/macos/`），像普通 Mac 软件一样双击即用：内置**自动管理的本地演出库**（`~/Library/Application Support/Stagebook/Library/`）、原生访达定位与文件选择、丝滑的 **Mac 触控板双指捏合缩放时间线**、自动滚动备份，以及一键开启**局域网扫码同屏房间**。 |
| **Mobile & Tablet App** (iOS / iPadOS / Android PWA & Capacitor) | Responsive mobile rehearsal shell (`mobile/`) built for actors holding a phone or iPad on stage—featuring a dedicated **bottom rhythm-game beat cue strip**, large-type lyrics, touch two-finger pinch zoom, and instant **QR-code join** to the director's rehearsal room with zero app-store friction. | 专为演员拿在手里排练优化的移动端形态（`mobile/`）：自动切换**舞台下方音游卡点条**、大字练歌、触屏双指缩放时间线；排练现场扫导演电脑上的二维码就能免安装同步进房，也支持添加到主屏幕像原生 App 一样离线使用。 |
| **Cross-Platform Desktop** (Electron) | Full Windows / Linux / macOS desktop shell (`desktop/electron/`) with native disk folder save, atomic writes, recent-project menu, and local media streaming. | 跨平台 Electron 桌面外壳（`desktop/electron/`），支持 Windows / Linux / macOS 本地文件夹直存、原子写入防损坏与最近项目快捷切换。 |
| **Portable ZIP & Single-File HTML** | Every show stays 100% open in standard `stagebook-library` v1 JSON + media folders. Export a clean **ZIP** or standalone **Stagebook.html** anytime so anyone without the installed app can still open it offline. | 所有演出始终以公开透明的标准 `stagebook-library` v1 文件夹与 JSON 格式存放；随时可一键导出便携 **ZIP 演出包** 或免安装单文件 **Stagebook.html**，没装客户端的成员也能直接打开。 |

---

## What's New · 近期重磅更新

| English | 中文 |
| :--- | :--- |
| **Set Props & Handheld Props v2** — First-class separation for **Large Set Props** (tables, chairs with backrest direction, risers—rendered under actors with live on-stage **corner resize**, **15°-snap rotation**, and **1-click lock**) and **Handheld Props** (letters, glasses, pistols—orbiting shoulder pills that follow actors, **drag-and-drop directly onto another actor for curved arc handoffs** or onto a table so they move & rotate with it, with chips right inside each actor's timeline row). | **大道具与随身道具分离重构（Props v2）** — 彻底区分**大道具**（长桌、圆桌、带靠背方向的椅子、平台台阶——铺在演员下方，支持舞台上直接**拉角改尺寸、拖顶钮 15° 旋转**与**一键锁定防误拖**）与**随身道具**（信件、酒杯、手枪等——自动随人走位，在舞台上**直接把徽章拖给另一位演员即可生成弧线递交**，或**拖到桌子上随桌子一起移动旋转**，流转色条自动显示在演员自己的时间轴行里）。 |
| **Built-In Illustrated FAQ Handbook** — A searchable, categorized **10-topic Illustrated FAQ** built right into Stagebook (`? → Illustrated FAQ` or `⋯ → Illustrated FAQ`), complete with offline vector diagrams for props, blocking, rhythm cues, trackpad zoom, LAN sync, and storage—each with a 1-click button that jumps straight to the feature. | **应用内图文常见问题专区（FAQ）** — 内置支持分类筛选与关键词搜索的 **10 大高频场景图文指南**（顶栏 `?` 使用引导或 `⋯ → 常见问题（图文）` 一键打开），每条均配有离线矢量示意图、分步说明、实用小技巧和「直达该功能」快捷按钮。 |
| **Unlimited Multi-Hour Storage v2 & Update Checker** — Zero-RAM local media streaming (`stagebook://` HTTP Range), SHA-256 asset deduplication, incremental saves, and Browser IDB v2 + OPFS storage built for 2–3 hour full musicals, plus an optional startup **Update Checker** with native 1-click download. | **多小时大戏储存架构 v2 与更新检测** — 桌面端零内存按需流式读取大音视频、素材 SHA-256 自动去重、仅保存变动曲目、网页端支持分库 + OPFS，轻松承载两三小时整剧；并支持可选的**启动自动检查更新与一键下载**。 |
| **3-Role Workspace & Larger Stage** — Streamlined single-row header split into **Edit**, **Cast** (*Walkthrough · Sing · Rehearsal video*), and **Cue deck**, giving the stage ~24% more vertical room while syncing your selected role automatically across Walkthrough and Sing. | **三大角色工作台与更大舞台视野** — 精简为单行顶栏：**排戏**、**练戏**（*走位排练 · 大字练歌 · 排练视频*）、**控台**；舞台可视高度提升约 24%，切换「走位排练」与「大字练歌」自动保持同一角色。 |
| **Rhythm-Game Advance Beat Cue in Walkthrough** — In Cast Walkthrough, dance beat hits transform into **osu!-style shrinking golden Approach Circles** around performers on stage plus a **3-second horizontal Beat Runway & Hit Line** (desktop side panel, fullscreen top bar, and mobile bottom bar) so actors anticipate every hit on time. | **排练视图音游级卡点预告** — 演员在「走位排练」中练习时，舞台人物周围会出现类似音游的**金色缩圈预告（撞边即卡点）**，同时配备**提前 3 秒滑动的音游判定轨**（桌面侧栏、全屏舞台顶部与手机端舞台下方自动适配），跟着节奏一眼踩准大卡点。 |
| **Actor-Bound Timeline Actions** — Dances, beat hits, partner holds, hugs, spins, and turns live **directly inside each actor's own timeline row** (no separate crowded detail lane): non-overlapping moves sit inline with walks, while simultaneous actions stack neatly underneath. | **动作与卡点直接绑定到演员时间轨** — 原地跳舞、大卡点、牵手、拥抱、转圈与转身直接作为演员自己的动作显示在**对应演员行内**（无需单独占一栏）；不重叠时与走位同一行排布，边走边牵手等同时动作自动叠放在该演员下方。 |
| **Unified Dance Ripples, Beat Hits & Live Tap-to-Edit** — Soft ripples indicate in-place dancing while big golden ripples mark exact musical hits inside the same dance clip. Turn on **🎹 Tap-to-Edit** to drop dances (`D`), golden beats (`B`), turns (`T`), holds (`H`), hugs (`G`), spins (`R`), and steps (`M`) live without pausing the music, then drag golden diamonds on the timeline to polish. | **原地跳舞小涟漪、卡点大涟漪与听歌快编** — 小涟漪表示原地跳舞状态，大涟漪标出舞段里的关键音乐卡点；开启 **🎹 听歌快编** 可不暂停音乐直接按键打卡（`D` 跳舞、`B` 卡点、`T` 转身、`H` 牵手、`G` 拥抱、`R` 转圈、`M` 加步骤），之后在演员时间条里拖动金色菱形点精修。 |
| **Expressive Partner Actions & Optional Facing** — Two-actor **Hold hands** (drag one actor to move both in lockstep; hold `Alt` to nudge one alone), **Hug**, and **Spin** around Actor A, Actor B, or their midpoint. **Facing & turns** are strictly optional—zero arrows appear unless you choose to set a direction. | **双人互动动作与完全可选朝向** — 选中两位演员即可设置**牵手**（拖动一人自动同步走位，按住 `Alt` 可单独微调）、**拥抱**、以及以 A / B / 两人中点为圆心的**牵手转圈**；**朝向与转身完全可选**，未设置时舞台与播放画面零箭头干扰。 |
| **Sharp-Corner Polyline Blocking & Formation Bar** — Add acute corners directly inside a single movement step for crisp L-turns and zigzags with uniform travel speed along the path, alongside smooth curved routes and a floating multi-select formation bar (**Arc**, **Mirror L/R**, align & distribute). | **折线走位（单步锐角拐弯）与快捷队形条** — 一个步骤内即可直接画出锐角折线拐弯并保持匀速移动，与曲线绕弯自由切换；框选多名演员后自动浮出队形条，支持**弧形排布**、**左右镜像**与对齐等距。 |
| **1-Click Lyric-to-Blocking & Synced Video Lyrics** — Hover any lyric line in Edit to drop a blocking step right at that timestamp (`+ Step`); Rehearsal Video displays synced scrolling lyrics and lets you click any lyric to jump straight to that moment. | **歌词一键转走位与录像同步字幕** — 排戏时点歌词旁按钮即可在该句秒数一键新建走台步骤；排练视频页同步高亮滚动歌词，点任意一句即可跳转录像对应位置。 |
| **Native Trackpad Pinch Zoom & Storage Manager** — Smooth two-finger trackpad pinch-to-zoom on macOS native App, Safari, Chrome, and touchscreens, plus a unified **Storage Manager** showing space breakdown, cleanup tools, and optional Git team backup. | **触控板双指缩放与内置储存管理** — 全面修复并打通原生 Mac 客户端、Safari、Chrome 与触屏的双指捏合缩放时间线；左下角新增**储存管理**，直观查看各剧目与素材占用、清理旧备份并支持可选 Git 团队同步。 |

![Large set props with on-stage resize/rotate/lock handles, handheld props with curved pass arc, table-attached glass, and actor-bound timeline prop chips](docs/images/v10.2/props-workspace.jpg)

![Walkthrough view with osu-style golden Approach Circle on stage, Rhythm-Game Beat Runway HUD, and actor-bound timeline](docs/images/v10.2/walkthrough-rhythm.jpg)

---

## Start in Three Steps · 三步快速上手

### English
1. **Launch the App.** Open **Stagebook.app** on macOS (built via `python3 desktop/macos/build_macos.py`), run the Electron desktop shell, install the mobile PWA, or open the standalone **dist/Stagebook.html** offline—no account or internet required.
2. **Open or create a production.** Explore the bundled demo, start fresh with the 3-step blank-song coach, or choose **⋯ → Import → Import production ZIP** to bring in an existing show. Your library saves automatically into local app storage.
3. **Switch by rehearsal role.** Use **Edit** to stage blocking & choreography, **Cast** (*Walkthrough · Sing · Rehearsal video*) to practise your role (or join live via **QR LAN Sync** on a phone/tablet), or **Cue deck** at the lighting & stage-management desk.

*Switch among **English**, **Simplified Chinese (简体中文)**, **Traditional Chinese (繁體中文)**, **Japanese (日本語)**, and **Spanish (Español)** anytime under **⋯ → Interface language**. Use **Find a feature** (magnifying glass) to highlight any control by name.*

### 中文
1. **打开 App。** 在 Mac 上直接打开原生客户端 **Stagebook.app**（可通过 `python3 desktop/macos/build_macos.py` 本地一键打包 `.app` / `.dmg`），或使用跨平台桌面端、手机端 PWA，也可以直接双击离线单页 **dist/Stagebook.html**——全程免注册、免联网。
2. **新建或导入演出。** 可以先看内置示例、用空白曲目三步引导从零编排，或点右上角 **⋯ → 导入 → 导入演出包 ZIP** 导入剧团发来的排练包；所有改动自动保存到本地应用储存库中。
3. **按排练角色切换界面。** 导演/编舞进 **排戏**，演员进 **练戏**（走位排练、大字练歌、排练视频，也可手机扫码加入导演开启的**局域网同屏**），灯光/场控进 **控台**。

*右上角 **⋯ → 界面语言** 支持在 **简体中文、繁體中文、English、日本語、Español** 间即时切换；找不到某个功能时，点放大镜 **查找功能** 搜关键词即可直接高亮指向它。*

---

## From Blocking to Rehearsal · 从排戏编排到现场排练

### 1. Directors & Choreographers · 导演与编舞（排戏 / Edit）

**English:** Move the playhead to an entrance or lyric (or click `+ Step` beside a lyric line), add a step, and drag cast members to their destinations. Choose **Straight**, **Polyline** (acute corners inside one step), or **Curved** paths. Select multiple performers to align, mirror, or arrange in an **Arc**; select a pair to **Hold hands** (synced walking, `Alt` to nudge one alone), **Hug**, or **Spin**. Turn on **🎹 Tap-to-Edit** to mark dances, golden beat hits, turns, and partner actions live while the soundtrack plays, then fine-tune everything directly inside each actor's own timeline row. Pinch with two fingers on a trackpad (or `⌘/Ctrl + wheel`) to zoom the timeline around your pointer.

**中文：** 把播放指针拖到入场点或某句歌词处（也可直接点歌词旁的「+ 走台」），添加步骤并拖动演员设定落点。路线支持**直走**、**折线（单步内锐角拐弯）**和**绕弯**；多选演员可一键**弧形排布**、**左右镜像**或等距对齐；选中两位演员可添加**牵手**（同步移动，按住 `Alt` 单独微调）、**拥抱**或**牵手转圈**。开启 **🎹 听歌快编** 可边听歌边按键实时记下原地跳舞（小涟漪）、大卡点（大涟漪）、转身与双人动作，随后在**演员各自的时间行**里拖动色条与金色菱形点精修，并支持触控板双指捏合流畅缩放时间轴。

---

<details>
<summary><strong>2. Actors · Walk Through Your Part & Hit Every Beat / 演员 · 走位排练与音游卡点预告</strong></summary>

**English:** In **Cast → Walkthrough**, pick your role to see your next move countdown, the lyric line that triggers your entrance, prev/next **My Moves** navigation, and director notes. Whenever your role has dance beat hits, Stagebook turns rehearsal into a rhythm cue: golden **Approach Circles** shrink onto your dot on stage right as a **3-second horizontal Beat Runway** glides golden diamonds into the **Hit Line**—working seamlessly in desktop side-panel, fullscreen stage, and mobile layouts.

**中文：** 在 **练戏 → 走位排练** 中选好自己的角色，就能看到下一次移动倒计时、触发你走位的歌词提示、上一动/下一动快捷切换与导演备注。如果这一段标有音乐大卡点，排练视图会自动开启**音游式提前预告**：舞台上你的圆点周围会出现**逐渐缩小的金色缩圈**（缩圈撞边即卡点），右侧面板（以及全屏舞台顶部、手机端舞台下方）同步出现**提前 3 秒滑动的音游判定轨**，跟着金色菱形撞上判定线轻松踩准每一拍。

![Walkthrough showing a selected role, rhythm-game beat cue, and countdown](docs/images/v10.2/walkthrough-rhythm.jpg)

</details>

<details>
<summary><strong>3. Singers · Lyrics & Continuous-Staff Harmony Practice / 演唱 · 大字练歌与五线谱和声</strong></summary>

**English:** In **Cast → Sing**, your role carries over automatically from Walkthrough. Highlight your own lines while keeping other voices visible, jump to your next entrance, slow playback, loop a section, or attach a personal browser-local **My note** to any lyric. For songs with vocal data, **Harmony practice** renders a continuous staff so you can audition a single voice part, hear all parts together, or practise a connected range of passages. Exact unison lines merge cleanly onto one staff while keeping individual parts editable.

**中文：** 切到 **练戏 → 大字练歌** 时会自动延续你刚选好的角色。自己的唱词自动高亮，同时保留其他角色的词方便找进句；支持跳到上一句/下一句自己的词、调慢倍速、循环片段，或点每句旁的「我的备注」记下个人提醒。带有声部数据的曲目可进入 **和声练习**，在连续五线谱上单独试听某一声部、全声部合听或连段循环，完全同音齐唱的声部会自动合谱显示且保持各自可编辑。

![Harmony practice with a continuous staff and controls for listening to and rehearsing voice parts](docs/images/v10.1/harmony.jpg)

</details>

<details>
<summary><strong>4. Lighting & Stage Management · Cue Deck / 灯光与场控 · 控台提醒</strong></summary>

**English:** In **Cue deck**, place lighting or stage-management cues at the playhead or attach them to a lyric line so they automatically follow lyric retiming. Sketch lighting zones directly on the stage, review the live countdown and faint next-cue preview in fullscreen, and turn on **Live lock** during run-throughs or performances to prevent accidental edits while keeping playback and cue navigation active.

**中文：** 在 **控台** 模式下，可以在任意时间点添加灯光或场控提示，也能绑定到某句歌词让提示时间随歌词自动联动；支持直接在舞台图上涂鸦标出光区，全屏视图大字展示倒计时、当前词与下一条提示草图预览；联排或演出时开启 **现场锁定** 可防止误改数据，同时保留播放与逐条定位功能。

![Light cues showing a large countdown, the stage sketch, the active lyric, and cue markers](docs/images/v10.1/light-cues.jpg)

</details>

<details>
<summary><strong>5. Cast & Crew · Rehearsal Video with Synced Lyrics / 全组复盘 · 带同步歌词的排练视频</strong></summary>

**English:** Attach a rehearsal recording to any song, watch synced scrolling lyrics beside the player, click any lyric to jump directly to that moment in the video, or mark **A / B** loop points to repeat a tricky transition automatically. You can also export an offline stage blocking video (up to 720p with live lyrics & audio) directly from Stagebook.

**中文：** 可为每首曲目关联排练录像，播放时侧边同步高亮滚动歌词，点击任意歌词即可秒跳到录像对应瞬间；也能标记起止片段反复循环复盘，或直接从 Stagebook 离线导出带舞台走位、实时歌词与配乐的 720p 排练演示视频。

![Rehearsal video workspace showing a Stagebook stage recording, the seek bar, and start and end markers](docs/images/v10.1/rehearsal-video.jpg)

</details>

---

## Try the Hamilton Production · 体验《汉密尔顿》完整示例包

**English:** [Download the complete 17-song Hamilton production ZIP](https://github.com/YiChenLu0119-prog/stagebook/releases/download/v10.1.2/Hamilton-17-song-production-vocal-reviewed.zip) (~323 MB). It includes audio, timed lyrics, editable vocal practice data, blocking for **Alexander Hamilton** and **My Shot**, a lighting cue, rehearsal video for the opening number, and saved version snapshots. Open Stagebook and choose **⋯ → Import → Import production ZIP** to explore it. *(Most extracted voice data still requires musical review and is not a performing score.)*

**中文：** [下载完整 17 曲《汉密尔顿》排练包 ZIP](https://github.com/YiChenLu0119-prog/stagebook/releases/download/v10.1.2/Hamilton-17-song-production-vocal-reviewed.zip)（约 323 MB），包含配乐、逐句时间轴歌词、可编辑多声部和声数据、《Alexander Hamilton》与《My Shot》完整走位、开场曲灯光提示与排练视频及历史版本快照。打开最新版 Stagebook 后选 **⋯ → 导入 → 导入演出包 ZIP** 即可直接体验。（*注：部分自动提取的声部音符仍需音乐排练复核，不作为正式演出总谱。*）

---

## Offline Storage & Team Sync · 本地离线储存与排练室同屏

### English
- **Transparent local library (`stagebook-library` v1):** Every show lives in clean, human-readable JSON files plus standard media folders (`manifest.json`, `shows/<id>/show.json`, `shows/<id>/songs/<id>/song.json`, `assets/`, and `backups/`).
  - **macOS Native App (`Stagebook.app`)**: Stored automatically under `~/Library/Application Support/Stagebook/Library/` (customizable anytime via **Storage manager**).
  - **Web / Offline HTML**: Uses browser local IndexedDB storage or a connected local disk folder, and exports portable **ZIP** or standalone single-file **HTML** shares with zero lock-in.
- **Rehearsal Room LAN Sync**: Start a PIN-protected local Wi-Fi room with a scannable QR code directly from the desktop App so actors' phones and tablets follow blocking, lyrics, and audio live—no internet or external server required.
- **Optional Git Sync**: Connect a Git repository in **Storage manager → Advanced** to version-control your blocking folders with your creative team.

### 中文
- **完全透明的本地文件夹储存格式（`stagebook-library` v1）：** 所有剧目都以清晰可读的标准结构存放，绝不加密锁死数据——根目录包含 `manifest.json`（总清单）、`shows/<剧目>/show.json`（舞台与角色）、`songs/<曲目>/song.json`（走位、歌词、编舞与卡点）、`assets/`（音频图片视频素材）以及 `backups/`（自动备份）。
  - **macOS 原生桌面版（`Stagebook.app`）**：默认自动保存在 `~/Library/Application Support/Stagebook/Library/`，可在左下角 **储存管理** 中一键打开访达或自定义储存目录。
  - **浏览器离线网页版**：支持浏览器本地离线库或直接连接电脑文件夹，随时导出便携 **ZIP 演出包** 或发给演员的单文件包。
- **排练室局域网扫码同屏**：在桌面 App 里一键开启带口令与二维码的局域网房间，排练现场演员用手机/平板扫码即可免安装同步查看走位、歌词与配乐，全程不走外网服务器。
- **可选 Git 版本同步**：在 **储存管理 → 高级** 中可按需关联 Git 仓库，方便主创团队协作备份。

---

## FAQ · 常见问题

**English:** Stagebook also includes a built-in, offline **Illustrated FAQ & Guide** (`?` → **Illustrated FAQ** or `⋯ → Illustrated FAQ`) with 10 searchable visual walkthroughs and 1-click jump buttons.

**中文：** 软件内部现已自带完全离线的 **图文常见问题指南（FAQ）**（点顶栏 `?` 或右上角 `⋯ → 常见问题（图文）` 即可打开），内置 10 大高频场景的示意图、步骤拆解与一键直达入口。

![Built-in Illustrated FAQ Handbook with category pills, search bar, and vector stage diagrams](docs/images/v10.2/faq-handbook.jpg)

<details>
<summary><strong>How do I edit Large Set Props vs. Handheld Props on stage? · 大道具（桌椅）和随身道具（信件/酒杯）怎么高效编辑？</strong></summary>

**English:**
- **Large Set Props (tables, chairs, risers):** Open the left **Props** tab → **+ Set prop**. Click a set prop on stage to drag its **bottom-right corner** to resize (`W×H`), drag its **top handle** to rotate (15° snap), and click **🔒 Lock** so it never shifts accidentally while blocking actors.
- **Handheld Props (letters, glasses, pistols):** Click **+ Handheld prop** (or open **Handheld props** right inside any actor's inspector). Drag its orbiting pill badge directly onto another actor to create a smooth **curved handoff**, or drop it onto a table so it moves and rotates with that table automatically.

**中文：**
- **大道具（桌椅、平台、景片）：** 在左侧「道具」栏点 **＋ 大道具**。在舞台上点选大道具后，拖**右下角金色方点**改尺寸、拖**顶部圆点**旋转（每 15° 自动吸附），摆好后点 **🔒 锁定**，排演员时就不会误碰拖歪。
- **随身道具（信件、酒杯、手枪）：** 点 **＋ 随身道具**，或在演员右侧面板直接新建。在舞台上把演员肩旁的道具小徽章**直接拖到另一位演员身上**，会自动生成弧线递交动画；**拖到大道具上**会自动摆在桌面上并跟随桌子移动与旋转。

![Large set props and handheld props editing workspace](docs/images/v10.2/props-workspace.jpg)

</details>

<details>
<summary><strong>How do I open a ZIP someone sent me? · 收到别人发来的演出包 ZIP 怎么打开？</strong></summary>

**English:** Open the Stagebook App (or HTML) and choose **⋯ → Import → Import production ZIP**, then pick the `.zip` file directly. Save your current work first if you have another production open.

**中文：** 打开 Stagebook 应用（或网页版），点右上角 **⋯ → 导入 → 导入演出包 ZIP**，直接选中收到的 `.zip` 文件即可。如果当前正在编辑另一场演出，请先点保存。

![Open production dialog with the Import production ZIP button](docs/images/v10.1/import-production.jpg)

</details>

<details>
<summary><strong>Why is there no sound? · 为什么播放时没有声音？</strong></summary>

**English:** Packaged MP3s connect automatically. If the transport bar says **Import audio** or **Connect audio**, select the song's MP3 file and save to keep the link. You can also click **Silent playback** to rehearse blocking without an MP3.

**中文：** 完整演出包里自带的 MP3 会自动连上。如果底部播放栏显示 **导入音乐** 或 **连接音乐**，点一下重新选中这首歌的 MP3 并保存即可；暂时没有音频时也可以点 **静音走台** 正常预览走位。

</details>

<details>
<summary><strong>How do I add, retime, or delete a move, dance, or beat? · 怎么添加、调整或删除走位、跳舞与卡点？</strong></summary>

**English:**
1. In **Edit → Timeline**, move the playhead and press **N** (or **+ Add step**), then drag an actor on stage. Right-click a path (or use the inspector) to switch between **Straight**, **Polyline** sharp corners, and **Curved** routes.
2. Turn on **🎹 Tap-to-Edit** to record dances (`D`), golden beats (`B`), turns (`T`), holds (`H`), hugs (`G`), and spins (`R`) while the music plays—or add them directly from the actor inspector / two-actor formation bar.
3. Every action appears right inside that actor's timeline row: drag the middle to shift timing, drag edges to resize, drag golden diamonds to adjust exact beat timestamps, or press **Delete / Backspace** and **⌘/Ctrl + Z** to undo.

**中文：**
1. 在 **排戏 → 时间轴** 移动播放指针，按 **N**（或点 **＋ 添加动作**）再拖动舞台上的演员即可；在右侧或右键菜单可一键切换**直走 / 折线锐角拐弯 / 绕弯**。
2. 点击播放栏的 **🎹 听歌快编**，边放音乐边按 `D` 记原地跳舞、`B` 记大涟漪卡点、`T` 转身、`H` 牵手、`G` 拥抱、`R` 转圈；也可以直接在右侧面板或双人浮条上手动添加。
3. 所有动作都会直接出现在对应演员的时间行内：拖动色条整体移动，拖两端改时长，拖紫条上的**金色菱形点**精修具体卡点秒数；随时可按 **Delete** 删除或 **⌘/Ctrl + Z** 撤销。

</details>

<details>
<summary><strong>How do I loop one section? · 怎么反复循环练其中一小段？</strong></summary>

**English:** In **Edit** or **Walkthrough**, move the playhead to the start and click **A**, move to the end and click **B**. Click active **B** to pause looping while keeping **A**; click active **A** to clear both markers.

**中文：** 在 **排戏** 或 **走位排练** 的底部播放栏中，移到起点点 **A**、移到终点点 **B** 即可循环这段；再点 **B** 暂停循环但保留起点，再点 **A** 清除全部循环标记。

![Playback bar with A and B active and the chosen time range displayed beside them](docs/images/v10.1/ab-loop.jpg)

</details>

<details>
<summary><strong>Which file should I keep vs. share with the cast? · 自己留档和发给演员分别用哪个？</strong></summary>

**English:** Use **Save** to keep your full working library including version history. Use **⋯ → Share with cast** to export a clean package of just the current production (blocking, lyrics, and connected media) for actors.

**中文：** 自己平时留档直接点 **保存**（会保留完整演出库和历史版本记录）；要发给全团排练时点 **⋯ → 发给演员**，会打包只含当前演出的精简排练包（含走位、歌词与已连接音视频）。

![Share with cast dialog showing the current production and its download button](docs/images/v10.1/share-with-cast.jpg)

</details>

---

## Prepare a Production with AI · 搭配 AI 助手快速建本

**English:** Share [AI-GUIDE.md](AI-GUIDE.md) and a saved production with your AI assistant to draft stage dimensions, cast lists, movement paths, lyric timestamps, or vocal harmony data into an import-ready ZIP, then review and refine inside Stagebook. For code contributions, see [AI-DEVELOPMENT.md](AI-DEVELOPMENT.md).

**中文：** 把仓库中的 [AI-GUIDE.md](AI-GUIDE.md) 和现有演出包发给 AI 助手，可以让它根据场地尺寸草拟舞台图、整理演员表、生成逐句歌词时间轴或初步走位与声部数据，并打包为可直接导入的 ZIP，再在 Stagebook 里可视化精修。参与代码开发请参考 [AI-DEVELOPMENT.md](AI-DEVELOPMENT.md)。

---

## Build Apps, Test & License · 构建客户端、测试与开源协议

```bash
# 1. Build native macOS App & DMG with automated smoke test / 一键打包原生 macOS 客户端与 DMG 并自检
python3 desktop/macos/build_macos.py --smoke-test

# 2. Stage mobile PWA / Capacitor web app / 构建移动端 App 资源
python3 mobile/build_mobile.py

# 3. Build portable offline web edition (dist/Stagebook.html) / 构建便携离线单文件网页版
python3 build.py

# 4. Run all 42 automated test suites & package validator / 运行全部 42 组自动化测试与数据校验
node scripts/check.cjs
python3 validate.py dist
```

**English:** See [docs/development.md](docs/development.md), [docs/quick-start.md](docs/quick-start.md), and [docs/data-and-privacy.md](docs/data-and-privacy.md). Stagebook is licensed under **[GPL-3.0-only](LICENSE)**. Imported music, lyrics, and production materials retain their own copyrights.

**中文：** 更多开发说明与隐私说明请见 [docs/development.md](docs/development.md)、[docs/quick-start.md](docs/quick-start.md) 与 [docs/data-and-privacy.md](docs/data-and-privacy.md)。Stagebook 采用 **[GPL-3.0-only](LICENSE)** 开源协议发布；用户自行导入的音乐、歌词与剧目素材保留各自原有版权。
