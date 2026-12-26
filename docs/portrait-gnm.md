# 单照头部建模与精修

## 最高优先级：面部三维结构与本人相似度

**先让白模在多个角度下像本人。** 如果脸型或五官结构仍有明显偏差，先回到相机校准和几何拟合。皮肤、妆容、毛发、灯光和渲染质量都排在后面。此原则适用于每张新照片和每次版本迭代。

遇到脸型收缩过度、眼神不自然、嘴角有钩、皮肤涂抹感或保存失败时，查阅[问题排查与验收表](portrait-review.md)。文末有可复制到私人任务目录的逐轮记录模板。

### 白模验收顺序

1. **校准机位。** 保留原照和 GNM 原始中性网格。先对齐原照的头部姿态、相机投影与画面比例，再单独检查标准正脸。排除转头、俯仰或透视造成的差异后再调整脸型。
2. **先看整体体积。** 隐藏发型、妆容和照片纹理，使用中性材质。对照脸长宽比、额头、颧骨、颧下凹陷、面中部深度、脸颊饱满度、下颌线、下巴宽度及前突量、颌颈过渡。先解决影响辨识度最大的偏差。
3. **再看五官和神态。** 锁定已认可的脸型，检查眼距与眼型、眼球和眼睑贴合、鼻梁和鼻尖、唇峰和嘴角。分别检查中性结构与表情，避免把一次表情固化为人物骨相。
4. **对比后再进入外观阶段。** 同机位、同尺度、同灯光并排展示原照、上一版和候选白模，首次用 GNM 原模作基线。另附标准正面、45° 和侧面前后对照，以及原照可见区域的轮廓叠加。记录尚存偏差、推断区域和本轮结论。若结构仍有明显偏差，保留基线并继续修形。通过后保存几何版本，后续纯材质迭代核对顶点和对象变换未改变。

二维关键点或轮廓误差只说明对应投影的贴合程度，不能换算为人物相似度。单张正面照无法验证侧脸深度，缺少参考时注明推断，保留可调参数。若上色后发现不像，先用同机位白模复查，区分结构、姿态与光照问题。

分阶段精修默认先展示白模。界面提供原照和当前版本的双栏预览，切换目标版本可复查之前的白模。精确的轮廓叠加、多版并排评审和相似度判断仍需人工完成。

选照片后可直接点「照片 → VaM 1.x 角色包」，自动执行 GNM 和 V18 精修。带皮肤时可把面部原色转换到 Base Female UV，随形态和预设一起保存。也可以在分阶段白模验收后进入 [VaM 1.x 头部拟合与角色包导出](portrait-vam.md)，对比转换前后的正脸、45° 和侧脸。

## 环境与操作步骤

在同一个工作区并排放置 `GNM`、`HumanReconstruct`、`humanoit`。使用 Node.js 24、Blender 4.3 和两个 Python 3.12 虚拟环境。此版本按 Linux 云环境布局查找 `.human-env/gnm/bin/python` 与 `.human-env/ahmr/bin/python`。GNM 需要其项目依赖与 predict 扩展。AHMR 需要 NumPy、SciPy 和 Pillow。Blender 可通过 PATH 或 AHMR_BLENDER 指定。

在 humanoit 目录完成[本地角色安装](local-setup.md)后运行 `npm run dev`。也可以先 `npm run build:web` 再 `npm run preview:web`。使用本机回环地址打开编辑器，静态站点没有建模接口。首次建模会下载约 2 GB 官方权重，包括 GLR edge_xxs、GMR vit_large 和 GNM v4 Head。云环境需允许 huggingface.co 及其文件分发域名 us.aws.cdn.hf.co。权重缓存在工作区的 `.human-env/cache/gnm/models`。

1. 打开角色项目，从项目菜单选择「照片建模 · GNM」。选择一张有授权的单人正面 JPG 或 PNG，表情自然，鼻翼清楚可见。限制为 12 MiB 和 2400 万像素。
2. 点击「生成中性头模」。GNM 用 GLR 定位人脸，用 GMR 回归参数，再由 v4 Head 计算中性皮肤网格。可下载原始 GLB 与 NPZ 参数。NPZ 保存原始预测的身份、表情、旋转和平移，GLB 用身份参数生成中性表情，按预测的拍摄角度整体旋转，让精修预览与原照对齐。NPZ 中的 photo_rotation 保存该旋转矩阵，采用行向量约定。
3. 选择精修方式。
   - 新照片建议先选 V8 看轮廓，V10 看体积，V13 复核整脸，V15 复核末版白模，再比较 V16～V18 材质。每次选好目标后点击对应的精修按钮。默认「一键精修至 V18」会连续计算全部自动阶段，完成后先显示白模，途中不会暂停验收。
   - 常规方式点击「五官拟合与照片贴图」。使用 GNM 环境中的 OpenCV、trimesh、SciPy 和 Pillow。HumanReconstruct 用可见点估计弱透视投影，平滑调整横纵坐标，保留 GNM 深度。每五个点留一个检查平均投影误差，该值不能衡量身份相似度。投射前排除眉眼、鼻孔与嘴唇对光照估计的影响，用两种尺度的平滑亮度和色度场减弱阴影。两只眼球独立生成。拖动预览比较侧面。单照不能恢复真实反照率、头发或背面，未观察区域沿用估计肤色。
   - 手动方式在 HumanReconstruct 面板依次点击模型和照片上的 11 组对应点。放大鼻部复核后点击「提交精修」。当前仅调整鼻翼横向几何。若没有安全改善，保留原模型。
4. 常规方式下载带贴图 GLB 可保留材质及眼球。也可以下载纯几何 GLB 或选择「拟合到当前角色」。后者需要支持自定义头部拟合的 MetaHuman 角色和相应资源。在 Points 中配准眼角、鼻尖、下巴等分散点，运行拟合，检查侧面与颈部后再应用。网格导入不会自动替换骨架或迁移贴图。

照片与模型在运行编辑器的主机处理。每次只运行一个建模或精修任务。先保存所需文件再关闭弹窗。正常关闭会清理临时目录，服务运行时也会在任务创建后一小时清理，活动中的精修会等到结束。异常退出可能遗留系统临时目录中的 `humanoit-portrait-*`。请勿把人物文件、权重和缓存放进仓库。

## V8～V18 分阶段检查

在同一个 GNM 任务内可切换目标并再次点击精修按钮。每次从本张照片的 GNM 结果计算到所选阶段，不依赖某个样例的手工标注或常规贴图。旧的「五官拟合与照片贴图」和手动鼻翼调整独立运行，均不会覆盖分阶段结果。请在切换流程前导出需要保留的发型设置。

- **先看白模。** 预览左侧是原照，右侧是可旋转的模型。「原照角度」保留预测姿态。报告提供旋转矩阵时，「标准正脸」「45°」「侧脸」依据该矩阵转正再切换角度。单照无法确认侧脸真实形状。
- **再看材质。** V8～V14 提供白模和 JSON 报告。V15～V18 可另选「肤色」，白模和肤色切换时保持当前视角和缩放。GLB 预览使用浏览器灯光，和 Blender 渲染可能有差异。
- **按版本保存。** 下载白模、肤色 GLB 和精修报告时文件名带版本号。原始 GNM 参数与头模仍可单独下载。选择目标不会自动改动预览，需点击精修按钮。再次打开同一目标会读取当前任务的缓存并优先显示白模。

本地编辑器用 GNM 的 Python 环境调用 `ahmr.portrait_refine JOB --through N`。服务只接受本机编辑器发起的 `POST /portrait/{id}/refine-vN`，版本号为 8～18 的整数。任务目录由服务管理。只有对应的 `refine-vN` 目录含完整模型和匹配的报告时才开放该版本的 `white.glb`、可选的 `skin.glb` 和 `report.json`。发型库继续使用常规贴图输出的 `portrait.glb`。升级本地接口后请重启编辑器服务。

## 离线检查

在工作区根目录执行以下命令。测试使用合成数据，不需要下载模型。分阶段测试包括 pytest 函数，请在已安装 pytest、OpenCV 和 trimesh 的 GNM 环境运行，单独执行 unittest 会漏掉这些检查。

```bash
(cd GNM && ../.human-env/gnm/bin/python -B -m unittest gnm.prediction.examples.export_head_test)
(cd HumanReconstruct && ../.human-env/gnm/bin/python -B -m pytest -q tests/test_portrait*.py tests/test_gnm_portrait.py tests/test_swept_hair.py)
(cd HumanReconstruct && ../.human-env/ahmr/bin/python -B -m unittest discover -s tests)
(cd humanoit && node --test tests/platform/portrait.test.mjs tests/platform/portrait-hair.test.mjs tests/platform/portrait-salon.test.mjs)
```

已安装角色资源并完成构建后，可在 humanoit 目录运行 `node scripts/qa/portrait.mjs`。它使用合成几何替代神经网络预测，在 Chromium 中验证标注、Blender 精修、精修头模导入与任务清理。默认浏览器路径是 `/usr/bin/chromium`，可通过 CHROMIUM 指定。该检查不执行角色绑定。

运行 `npm run build:web` 后，执行 `node scripts/qa/portrait-stages.mjs`。该检查直接载入构建后的照片弹窗及其样式，用合成照片与三角形网格验证版本选择、白模优先、角度切换、肤色加载、常规入口和任务清理。默认不需要角色资源、Python 或 Blender。已安装本地角色资源时，可加 `--editor` 从完整编辑器的项目菜单进入。

### 三仓库联调

有本地授权照片和完整环境时，可选运行 `node scripts/qa/portrait-local.mjs "$PHOTO"`。此检查启动临时回环接口，实际执行 GNM、Blender 和 V8～V18，校验白模与肤色版边界、贴图、报告、缓存和清理。首次运行可能下载权重。脚本不会把照片或生成物写入仓库。精修命令行、可编辑 Blender 工程及逐步验收见 HumanReconstruct 的 `tools/portrait_stages/README.md`。

## 常规贴图分支的皮肤材质与灯光检查

以下操作使用「五官拟合与照片贴图」生成的 `portrait.glb`。分阶段精修使用 `white.glb` 和 V15 起的 `skin.glb`，其 Blender 工程按上文三仓库联调说明生成。

`portrait.glb` 包含基础色、切线空间法线、金属度与粗糙度贴图。粗糙度由五官位置和局部细节估算，法线叠加固定随机种子的微细纹理。单照无法测出实际毛孔和皮下散射系数。

若要生成 Blender 工程，先将下载的 portrait.glb 放入独立输出目录。在 HumanReconstruct 目录中运行以下命令，将 JOB 换成该目录。会在其中写入 skin.blend 和四个同名场景的 PNG，已有同名渲染会被覆盖。

```bash
blender -b --factory-startup --python-exit-code 1 -P tools/portrait_lights.py -- JOB
```

在 Blender 4.3 的场景菜单选择 Soft、Amber、Ice 或 Flash，按 F12 渲染。工程中的皮肤材质额外启用了次表面散射。浏览器预览和 GLB 仅使用标准金属度与粗糙度材质。

### 全头 UV

GNM 导出皮肤三角面的逐角 UV 和耳部区域。旧任务缺少这些字段，需要重新运行 GNM。HumanReconstruct 按原始三角面顺序烘焙 2048 × 2048 的基础色、金属度与粗糙度、切线空间法线。接缝处拆分 UV 顶点时保留原曲面法线。常规分支导出的 `portrait.glb` 已内嵌贴图，纯几何拟合输入保持原来的拓扑。

手动运行 ahmr.gnm_portrait 时，输出目录中的 photo-weight.png 是正面照片的混合权重。白色表示主要使用照片颜色，灰色为过渡，黑色为程序补全或 UV 空白区域。只凭正面照无法确认侧后方的真实肤色、皮肤斑点和耳廓细节。请勿将该权重图作为身份匹配或几何精度报告。

在上述 Blender 命令末尾附加 `--views`，可在同一柔光下渲染 Front、ThreeQuarter、Profile、Reverse 和 Rear。该模式也会写入 skin.blend，建议将不同工程分别保存到独立目录。

### 眼部细节

带贴图 GLB 的眼球在虹膜前方有平滑隆起的角膜表面。低粗糙度反光依赖场景中的灯光。下眼睑的 Waterline、上下睫毛 UpperLashes / LowerLashes 和眉毛 Brow 均为单独的静态对象，后缀 .R 和 .L 表示人物本人的右侧和左侧。眉毛依赖照片中的局部明暗对比，无法判断时会保留皮肤贴图。单张照片不足以测出眼表含水量和毛发数量。该效果不含流体仿真或眨眼绑定。

将上面 Blender 命令的 JOB 后面加上 `--eyes` 可生成 Eyes 眼部特写和 Face 整脸两个场景。请与 `--views` 分开执行。将输出写入独立目录以免覆盖已有的 skin.blend。

### 动态梳理室

已有逐根发丝资产时，参见[动态梳理室与 Digital Salon](portrait-salon.md)。可以载入配套 GLB 和 DATA、梳理发束、预览转头和微风，导出静态发型。

### 发型库

选择「五官拟合与照片贴图」后点击「打开发型库」。默认显示静态后梳盘发，露出脸颊和肩颈。首次打开时，HumanReconstruct 根据当前照片和精修网格生成后梳发根和发际线，适合额头和鬓角清晰可见的深色头发正面照。随后在浏览器里切换长发、短发、马尾、卷发和盘发，无需重跑 GNM。披发与马尾采用按当前 GNM 标准坐标设计的曲线发束，盘发使用发根组件自带的发髻。

可以自选发色或点选色卡，调节蓬松度（65% 到 145%）、发际线高度（约 ±9 mm，正值上移）和碎发密度（0% 到 100%，控制额前和发顶的细发）。切换造型和隐藏发型会保留参数，重置仅恢复当前造型的默认参数。可拖动旋转、滚轮缩放或快速切换四个视角。

发束由沿曲线排列的多层 Hair Cards 组成。底层覆盖头皮，外层通过带透明通道的贴图分离细丝，短发和刘海在头顶沿曲线等距采样。发片和发根材质使用 KHR_materials_anisotropy。查看器不支持此扩展时，高光外观会有差异。

选中「拨动头发」后，用鼠标或触屏拖拽发片，松手观察回弹。在空白处拖动依然可以旋转。点「微风」切换风力，点「静止」立即复位。动态预览用六节点阻尼弹簧按发片纵向 UV 分配位移，发根固定，松散发尾活动较大，后梳发根和发髻两端固定。切换造型、调参、隐藏或导出时会复位。

「仅下载发型」输出当前造型的独立 GLB，和 portrait.glb 在同一个米制坐标系，导入时保留原点和变换。「下载带发头模」将当前造型与精修头模合并到同一 GLB。浏览器中的修改仅在导出时保存。导出的 GLB 保存静止造型，不包含浏览器里的交互模拟、骨骼和动态碰撞。不同肩颈轮廓、极端参数下可能局部穿插。角色拟合只传递头部几何。

### 复现后梳发根与基础盘发

在 HumanReconstruct 目录可针对现有精修任务单独运行。JOB 是保留 portrait.png、portrait.glb、detail.glb、detail.json 和 features.npz 的任务目录。以下命令会在该目录中生成或更新 hair.glb、styled.glb 和 hair.json。

```bash
../.human-env/gnm/bin/python -B -m ahmr.swept_hair JOB --volume 1 --bun 1 --seed 37
blender -b --factory-startup --python-exit-code 1 -P tools/portrait_lights.py -- JOB --hair
```

volume 调节蓬松度（0.6 到 1.6），bun 调节发髻大小（0 到 1.3，0 为移除），seed 固定细发的随机分布。hair.json 记录前额采样结果与参数。Blender 输出 styled.blend 和 Front、Profile、ThreeQuarter、Rear 四个角度。只检查轮廓时可在命令末尾加 --draft，生成低采样预览图并略过工程保存。

## V1～V7 离线精修

需要按版本审查并保留 Blender 形态键时，使用并排仓库中的
`HumanReconstruct/tools/portrait_stages/README.md`。将同一次任务的导出和标定文件复制到独立工作目录，
单独标注轮廓、五官及眼球。V1 调轮廓，V2 调颧骨、脸颊、下巴及深度，V3 调五官，
V4 调眼球、眼睑与口鼻，V5 调眉睫和眼褶，V6 调眼部反射与泪线，V7 只加肤色和粗糙度。
每步都保留上一步结果，白模通过后再做 V7。界面不会自动执行这七步。
照片、标注、模型、权重和渲染图均留在本地，分享代码时排除整个任务目录。
