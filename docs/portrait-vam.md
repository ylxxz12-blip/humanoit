# 从照片到 VaM 1.x 角色包

先按[白模验收顺序](portrait-gnm.md)确认三维结构。这个工具把参考头模的形状拟合到 Genesis 2 Female 原始拓扑，保留全身顶点编号。形态只调整头部皮肤及随鼻孔边缘移动的鼻腔内壁，另可把 V18 面部原色烘焙到 G2F 的 Base Female UV。眼球、牙齿、舌头、骨骼、表情控制和头发不随形态迁移。VaM 2、动画和 VR 交互需要单独验证。

## 从照片直接进入

本机编辑器「项目 → 照片建模 · GNM」选正面照，点击「照片 → VaM 1.x 角色包」。编辑器依次运行 GNM 和 HumanReconstruct V18，将白模、姿态、定位点和同一任务的皮肤贴图传给转换窗口。在浏览器选取本地 G2F 女性主包后，13 对必填点齐全时自动拟合，缺点时留在定位页面。可取消自动拟合并手动调整定位。回读成功会生成角色包，等待选择保存或安装。不会自动更改磁盘文件或运行脚本。

角色包使用 VaM 原生 Person 的身体和骨架。带面部贴图的预设会选择 Female 1 并加载面部原色。发型和动画交给 VaM。测试场景和动作脚本针对 VaM 1.x，实际运行结果需在相应客户端验证。

## 在本地拟合

1. 从自己的 Daz 产品库打开 [Genesis 2 Starter Essentials](https://docs.daz3d.com/public/read_me/index/16280/start)，在 Manual 栏下载女性主包 `IM00016280-01_Genesis2StarterEssentialsFemale.zip`。截图中的版本为 456 MB。Templates、PoserCF、Male 和 Genesis 8 均不适用。无需安装 Daz Studio。
2. 用新版 Chrome 或 Edge 打开本机编辑器，进入「项目 → 照片建模 · GNM」。完成 V8 至 V18 任意一版精修后，点该版旁边的「VaM 1.x · G2F 拟合」，由编辑器传入白模和对应精修报告。也可在选照片前点此按钮，手动选择 GNM 工作流导出的 GLB 并自行标点。仅支持以米为单位、Y 向上的单个未绑定 GNM 或 Skin 表面，支持稀疏形态键。单独导入 GLB 时没有精修报告。
3. 右侧选择下载的 ZIP。仅在浏览器内读取所选基模，普通 ZIP 上限 768 MiB。若解压失败或浏览器内存不足，手动解压并选择 `Content/data/DAZ 3D/Genesis 2/Female/Genesis2Female.dsf`。DSF 支持 JSON 和 gzip，解压后上限 128 MiB。请使用 HTTPS 或本机回环地址，以便校验拓扑。
4. 预载白模已经带有定位点时，只需选择右侧基模。重复选择内容相同的 GLB 时会保留当前姿态和定位点。若另选了其他文件，点「恢复预载头模」可回到原来的参考，右侧仍保持已加载状态。两张图上的数字分别统计本侧必填点，按钮统计已配对的数量。
5. 按画面左右核对 13 对必填点。依次为四个眼角、鼻尖、鼻小柱与上唇交界、下巴前端、两个嘴角、两侧鼻翼、上唇上缘和下唇下缘中央。基模的 6、7、10、11 号点根据内眼角间距、鼻尖和唇缘位置投到正面可见表面。请重点核对这四点，留空时按提示补点。选中编号后点相应一侧的皮肤可纠正该点。「清除这一对」会清空两侧。可补齐 14–18 的鼻根、两处鼻梁和两侧眉弓，只有成对的点会参与计算。
6. 设一个未使用过的 Morph 名称，点「拟合并检查」。先看整体轮廓，再看眼睑、鼻翼、嘴角、下唇和颈部。可返回修点重算。关闭页面会清除工作状态，先保存所需的三视图、指标 JSON 与 Morph ZIP。不要把照片、模型、标记、报告或基模提交到代码仓库。

## 皮肤原色与 Base Female UV

- 从 V15–V18 进入时，同时读取对应的 `skin.glb`。白模与肤色版会按三角面逐角检查位置，允许 UV 接缝产生的重复顶点，坐标误差不得超过 0.001 mm。头模、表情和定位点沿用白模。独立导入带贴图的 GNM / Skin GLB 时只读取该表面绑定的内嵌原色，不访问外部链接。纯白模仍可单独输出形态。
- 「转换面部原色」默认开启。原始 ZIP 自动查找 `Content/data/DAZ 3D/Genesis 2/Female/UV Sets/DAZ 3D/Base/Base Female.dsf`。只选几何 DSF 时可单独补选此 UV 文件。转换保留 Daz 原始多边形编号，按 [DSON UV 规则](https://docs.daz3d.com/public/dson_spec/object_definitions/uv_set/start) 逐角处理接缝，三角化时保留四边形的分裂 UV。
- 默认输出 2048 × 2048，可选 4096 × 4096。4K 烘焙的像素和计算量约为 2K 的四倍。放大 2K 源图不会增加已有细节。相同的三维定位和 Morph 用于两种分辨率。
- 在目标 UV 三角形内逐像素反查回读后的 Morph 曲面，再投到配准后的源三角面，使用该面的 UV 双线性采样。烘焙只用原色，不用渲染视图或场景光照。UV 边缘外扩，输出高质量 sRGB JPEG。不会把旧切线空间的法线直接复制到另一套 UV。粗糙度、法线、反射和眼球使用 VaM 的材质。
- 「查看肤色」显示原色和重新解码的 JPEG。头皮、耳廓及颈部独立使用躯干 UV。默认用灰色表示这一区域，启用「头颈肤色过渡」时在灰色底材上显示半透明叠层。独立眼球、眉毛网格、睫毛不参与近邻搜索。点击「切换白模」可检查几何。「保存三视图」保存当前显示模式。深度图始终测量几何。
- 报告中的 `skin.texels` 是面部 UV 有效范围内的像素数，`projected` 为在 12 mm 内找到源表面的数量，`over3mm` 为其中距离大于 3 mm 的数量。另列覆盖重叠数和填补空洞数。采样覆盖率与相似度无换算关系。超过 0.5% 的像素未命中、UV 严重重叠或仍有空洞时，工具会提示贴图失败并仅保留形态结果。
- 目标分区参考 Vkit 的 `vam/uv.rs` 和 `vam/skin.rs`。带贴图的两种入口均使用 `textures.faceDiffuseUrl`。目标人物的实际 UV 随角色变化，需在 VaM 中核对 Female 1、面部与躯干的色差、耳前及下颌交界、闭眼与张口。浏览器着色与 Blender 测试无法代替该验收。

### 可选的头颈肤色过渡

勾选「头颈肤色过渡」后，工具在形态回读后的 Head、Neck、Ears 面片上重新采样源头模，生成 2048 × 2048 透明 PNG。仅此区域允许最大 35 mm 的最近面搜索距离，覆盖保留原位的耳廓。胸部和四肢不参与。沿颈部下缘 52 点计算每个顶点到最近边界点的距离，插值到贴图像素，9 mm 以内透明，约 37 mm 起完全覆盖。对颈部特别短的模型请实际检查过渡带。

该选项会占用 VaM 的 `torsoDecalUrl` 贴花槽。若已有躯干纹身或其他贴花，建议先另存预设。工具不替换 `torsoDiffuseUrl`。上部接缝需比较 Face 与 Head、Ears、Neck 共边两侧的原色，下部则要核对叠层衰减和 VaM 原有躯干颜色。浏览器的灰色底材仅用于检查透明度。

鼻孔边缘沿用面部拟合结果。将边缘的位移沿原始网格边向 52 个内壁点做调和延拓。回读 VMB 后单独检查鼻腔的 128 个三角面在形态权重 0 到 1 时的面积变化，报告记录在 `nostrils`。此步骤不会更改眼球、唇部或皮肤定位点。

## 本地保存与恢复

点击保存后，页面会保留当前文件的下载链接。浏览器接受下载请求后，网页通常无法知道文件是否落盘。独立窗口支持文件选择器时可使用「选择保存位置」，写入完成后会显示实际文件名。嵌入式预览可能禁止下载、剪贴板或本地存储。

- PNG 会同时显示为完整大图，可以直接复制或使用浏览器图片菜单。JSON 会显示为可选文本。ZIP 可通过链接另存。
- 启用暂存的私人预览页在每次成功拟合后尝试用当前标签页的会话存储保留最新一组三视图、报告、Morph ZIP 和成功生成的角色包，不存入输入基模和原照。刷新同一标签页后可取回。下次成功暂存会替换上次副本，页面也可手动清除。若存储被禁用或容量不足，页面会提示。暂存无法替代长期保存，也无法找回启用前的结果。
- 重新拟合、返回定位和切换导出文件可能使旧的临时下载链接失效。关闭标签页可能清除暂存。私人文件仅供授权使用。

## 如何看误差

三视图共用参考头模的正交取景。左列是配准后的参考，中央是把导出的 VMB 读回基模后的结果。右列比较面部范围内同一像素所见表面的深度，青色接近零，橙红色达到或超过 3 毫米，紫色表示目标缺失。斜侧与侧面均朝画面右方。

- `views[].depthMm` 只统计两边都看得见的参考脸部像素。先看 `unmatched / visible`，缺失处不会以零误差计入。掠射角和眼眶开口附近可能出现很大的深度差。
- `views[].contourMm` 按行比较两边都有覆盖的头部外缘，包含可见耳部。正面取两侧，45° 和 90° 取朝前一侧。`pixelMm` 是一个像素在模型中的宽度。
- `fit.surfaceBeforeMm` 与 `fit.surfaceAfterMm` 为参与统计的目标顶点到参考最近三角面的距离 P95，统计区域包括头部后方与受保护的耳廓，排除固定颈缝。它与沿视线测得的深度差不同。`fit.pinRmsMm` 为已参与拟合的点的均方根误差，不能代替独立验收。

耳廓原始位置与形状保持固定，耳根外两圈降低最近面约束的权重。`fit.earP95Mm` 单独报告耳廓到参考面的距离，无法据此推断耳朵是否已经对齐。任一视角轮廓 P95 超过 5 毫米时，界面提醒检查耳部与下颌，阈值仅作复核提示。

P95 表示 95% 的样本偏差不超过该值。单位为配准后的模型毫米。低误差仍可能伴随唇角错位、眼睑变钝或鼻梁变形。单张照片不能验证真人侧脸深度，这些距离也无法换成人物相似度百分比。

## 角色包内容与本机安装

「保存角色包 ZIP」会生成 `<名称>-VaM.zip`，解压回读并逐字节核对后提供下载。带图时还会核对场景和预设选择的 Female 1、同名形态及其权重、面部 JPEG 路径和内容。若请求了贴图而烘焙失败，停止打包与安装，保留单独的 Morph 下载。需要纯形态角色包时，返回定位页取消「转换面部原色」后重新拟合。沿用 VaM 根目录相对路径。下列内容仅供本机使用，Morph 位移和还原后的皮肤贴图均属于个人数据。

| 文件 | 用途 |
| --- | --- |
| `Custom/Atom/Person/Morphs/female/Humanoit/<名称>.vmi` 和同名 `.vmb` | 形态元数据和稀疏位移 |
| `Custom/Atom/Person/Textures/Humanoit/<名称>_FaceD.jpg` | 启用并成功转换时写入的面部原色，含嘴唇 |
| `Custom/Atom/Person/Textures/Humanoit/<名称>_Neck.png` | 选用头颈过渡时包含，应用到躯干贴花槽 |
| `Custom/Atom/Person/Appearance/Preset_<名称>.vap` | 引用同名 VMI，值为 1。带图时选择 Female 1 并载入面部原色，无图时保留原角色 |
| `Saves/scene/Humanoit/<名称>.json` | 带图使用 Female 1，无图使用 Female 3，带背心和短裤的测试场景，含相机和灯光 |
| `Custom/Scripts/Humanoit/PortraitMotion.cs` | 可选动作测试插件，场景未绑定脚本 |
| `Custom/Scripts/Humanoit/PortraitReview.cs` | 带图 ZIP 附带的桌面三视图检查插件，直接安装时可单独勾选，需在客户端手动加载 |

关闭 VaM 后保留目录结构解压，跳过同名文件。支持目录访问的顶层窗口另有「安装到 VaM 目录」。此功能仅写入本次拟合的文件，默认不写脚本。检查所选目录内的 VaM.exe、Custom 和 Saves，预先核对全部目标路径。发现内容不同的同名文件会停止，内容相同则复用。新文件写完会回读。若中途失败请查看提示中的路径和已写入数量，已完成的文件仍会保留。目录回读只确认磁盘内容。

启动 VaM 1.x 后打开上述测试场景，或在女性 Person 的 Appearance Presets 中加载对应预设。核对形态名称、值和衣物。需要时执行 Reload Custom Morphs。此流程不需要安装 Vkit。

## 在 VaM 内核对脸颈肤色

1. 用 VaM 1.x 桌面模式打开生成的测试场景。保持背心和短裤、相同光照、静止中性姿态，等贴图载入。在 Person 的 Plugins 中手动加载 `Custom/Scripts/Humanoit/PortraitReview.cs`，点击 `Save three views`。插件不会随场景自动执行，也不会上传画面。
2. 插件核对 Female 1、唯一启用的 Humanoit 头部形态及其权重 1、同名面部贴图引用与文件、测试服装。若使用头颈过渡，在 VaM 中另查躯干贴花槽是否载入同名 PNG。在一个回调里保持人物不动，按眼球中点和头部方向设置三个相机位置，结束后复原相机。图片保存在 `Saves/PluginData/Humanoit/Portrait-<时间戳>.png`，从左至右为正脸、45°、侧脸。缺少相机或处于 VR 模式时停止拍摄。
3. 先确认眼妆和唇色确实出现。正脸看两侧下颌到脖颈的明暗变化，45° 看耳前、下颌角和下巴下缘，侧脸看太阳穴到耳朵及颈侧。换一个灯位复拍，查找随材质边界固定的色带。拍摄时保留默认躯干材质，记录 VaM 版本、角色、灯光和贴图尺寸。

头模下缘的 52 点约束只保护几何连接。面部与头皮、耳朵、颈部使用不同的贴图，几何吻合不能证明肤色连贯。两个 Daz DSF 也不包含 VaM 的实际躯干材质。浏览器三视图的灰区和自动测试中的合成场景均不能用于评价真实色差。只有在客户端看到实际图像后才记录实机结论。

## 独立 Morph 和运行验收

「仅导出 Morph ZIP」保留原来的双文件导出。解压前先确认没有同名文件。此 ZIP 内仅有 `Custom/Atom/Person/Morphs/female/Humanoit/<名称>.vmi` 和同名 `.vmb`。保留相对路径解压到 VaM 1.x 根目录，执行 Reload Custom Morphs，使用全新的女性角色，关闭其他形态，并搜索所取的名称。依次检查 0、0.5、1 三档的眼睑和眼球、口腔穿插、鼻翼、嘴角和颈缝。再独立检查眨眼、张口、转头和 VR 近距离观察。出现问题先回到定位页调整。缺少关节或眼球跟随的情形还需另做修正。浏览器回读通过并不能证明 VaM 内已通过验收。

### 可选动作与 VR 控制

在 Person 的 Plugins 中加载 `Custom/Scripts/Humanoit/PortraitMotion.cs`，手动选择动作。插件在加载时仅扫描通道。各按钮也注册为同名 VaM 触发器动作，可供场景或 VR 控制调用。

- `Scan` 显示检测到的形态和表情。多个头部形态可用 `Next Portrait` 切换测试对象。
- `Preview 0-50-100` 检查形态插值，`Blink`、`Smile`、`Open Mouth` 和 `Turn Head` 分别检查表情与头部运动。
- `Play Test` 顺序测试可用通道，缺失的通道不会被强行驱动。用 `Stop and Restore` 停止并恢复仍由插件控制的参数。头部被抓取或附身时插件让出旋转控制。

实机验收要记录客户端版本、形态是否加载、表情通道是否识别、近距离观察有无穿插、停止后是否复位，以及控制器抓取和释放的表现。插件触发接口本身无法验证显卡、头显、跟踪和设备输入。

## 实现与复测

参照 [Vkit 源码](https://github.com/yass3d/vkit/tree/90f0c66302ef49923318049e2fb9a962fe2f0bf8/native/vkit_core/src) 的 `formats/dsf.rs`、`formats/g2_obj.rs`、`pipeline/mod.rs`、`fit` 与 `vam`，在浏览器独立实现计算和文件读写。[MIT 声明](../public/licenses/Vkit.txt)随构建发布。仓库不包含 Daz 基模或原生 Vkit 可执行文件。请遵守[资产使用条款](https://www.daz3d.com/eula)和人像授权。

下表按功能标出参考来源和本项目实现。Vkit 的原生求解器、骨骼迁移、关节校正与完整资产导入没有随此功能移植。当前求解器使用带定位点和网格平滑约束的迭代拟合，结果无需与 Vkit 逐顶点相同。

| 关注点 | Vkit 源码位置 | humanoit 实现 |
| --- | --- | --- |
| DSF、原始点序、头部范围 | `formats/dsf.rs` 和 `formats/g2_obj.rs` | [g2.js](../src/portrait-transfer/g2.js) |
| 定位和稠密配准 | `fit/landmark_warp.rs` 和 `fit/dense_registration.rs` | [fit.js](../src/portrait-transfer/fit.js)、[fit-laplacian.js](../src/portrait-transfer/fit-laplacian.js) 和 [fit-guard.js](../src/portrait-transfer/fit-guard.js) |
| VaM 元数据与二进制位移 | `vam/vmi.rs` 和 `vam/vmb.rs` | [g2.js](../src/portrait-transfer/g2.js) 中的 `writeMorph` 和 `readMorph` |
| 皮肤重投影 | `texture_bake.rs`、`vam/uv.rs`、`vam/skin.rs` | [g2-uv.js](../src/portrait-transfer/g2-uv.js)、[bake.js](../src/portrait-transfer/bake.js)、[skin.js](../src/portrait-transfer/skin.js) |
| 流程衔接和验收 | `pipeline/mod.rs` | [review.js](../src/portrait-transfer/review.js)、[studio.js](../src/portrait-transfer/studio.js) 和 [character.js](../src/portrait-transfer/character.js) |

- 校验 21,556 个顶点、21,098 个多边形和原始拓扑指纹。从 Face、Head、Neck、Ears、Lips 提取 3,841 点和 7,536 个三角面，锁定头部之外的点、耳廓和 52 点颈缝。
- 用无镜像相似变换统一参考尺度和姿态，以重心坐标约束定位点，平滑位移并分四阶段逐步收紧表面搜索。沿网格距离在颈缝附近渐变回原始形态。检查 0 至 1 区间三角形相对原面的投影面积，仍需人工排查自相交。
- VMB 使用全局顶点序号、小端单精度米制位移，X 轴按 VaM 约定翻转。回读后复查锁点与三角面。保留源拓扑不会自动传递表情绑定或关节校正。

在 humanoit 目录运行以下命令。合成数据测试不需要 Daz 文件。安装 Mono 和 mcs 后，两项脚本测试还会编译 C# 并在模拟环境中检查动作恢复和三视图拍摄。真实基模与 VaM 复测需在授权设备进行。

```sh
node --test tests/app/portrait-{fit,g2,g2-uv,source-uv,bake,transfer,install,motion,package,nostrils,review}.test.mjs tests/platform/portrait*.test.mjs
npm run build:web
node scripts/qa/portrait-stages.mjs
node scripts/qa/portrait-save.mjs
node scripts/qa/portrait-vam.mjs
```
