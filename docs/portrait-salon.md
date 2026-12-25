# 动态梳理室

在本地编辑器的「照片建模 · GNM」中，可以直接打开「动态梳理室 · 导入 GLB 和 DATA」，选择与当前头像对应的 portrait.glb 和发丝 .data。完成「五官拟合与照片贴图」后也可点击「动态梳理室」，此时自动使用当前贴图头模。关闭窗口会丢弃未导出的梳理操作。

## 操作

1. 使用米制、Y 轴向上、保持原点的 GNM 精修头模和已匹配的发丝文件。头皮网格应为直接位于 GLB 场景下的 Skin。导入不会自动为另一张脸校准发根。
2. 点「梳子」进入中性姿态。从发束上拖动，松开保留梳理结果。半径按毫米计。单次操作按起点到终点施加平滑位移，短距离多次梳理通常更稳。可以撤销或完整恢复。关闭梳子后拖动旋转视角，滚轮缩放。
3. 「转头」「低头」「微风」分别播放四秒动作循环。风力是相对强度，非实测风速。手动调整角度和风力可组合动作。头部绕颈部枢轴旋转，眼睛、眉毛和睫毛跟随。下颈部逐渐减少转动权重，肩部固定。
4. 先选「加密肩颈碰撞检测」，再播放动作，可额外检测发段中点。接触点计数是最近一次时间步中执行肩颈投影的可见发丝控制点数，不代表最终穿透数。
5. 「导出梳理后的 .data」保存完整静态梳理结果，不烘焙转头和风力。头模 OBJ 仅含中性姿态的头颈皮肤网格和法线，供原生模拟碰撞使用。GLB 保留贴图和眼球。

## 连接 Digital Salon

当前适配基于 [Digital Salon](https://github.com/digital-salon/Digital-Salon/tree/4aacd4913a48d0b32012a672da2b35f27fc8f171)，代码为 MIT 许可。见 public/licenses/DigitalSalon.txt。外部发型和头模需分别确认使用权，不随编辑器发布。

- src/app/salon-physics.js 移植 HairLoader.cpp 的 .data 读写、HairSim.cu 的外力和沿发根至发尾的应变限制，并借鉴选择柱体和碰撞投影。文件为小端 int32 发丝数，逐根 int32 控制点数和连续 float32 XYZ 坐标。通过可见发丝采样运行 60 Hz 固定步长阻尼积分。梳子松开时在全量数据上写入一笔。
- 浏览器实现使用头部、颈部和肩部椭球近似体。它没有上游完整的 CUDA 隐式求解、网格速度场、逐三角形距离场、发丝自碰撞或 AI 生成。碰撞、形变和发丝显示精度均有限。不要将接触计数当成真实网格无穿插的证明。
- tools/export-salon-groom.py 将 Blender 世界坐标换成 GLB 坐标。它读取未隐藏的原生 CURVES 控制点，不求值程序化子发。应先应用需要的几何节点修改器。目标文件若存在将中止。

```sh
blender -b Wavy.blend --python-exit-code 1 -P tools/export-salon-groom.py -- Wavy.data
```

### 可选原生运行

在上游对应提交的干净工作树中应用 tools/digital-salon-sandbox.patch，再按上游 INSTALL.md 编译、安装资产。需要 CUDA 11.6 或更高版本及合适的 NVIDIA 设备。补丁仅在同时给出下面两个环境变量时替换 SANDBOX 的默认输入。它把头和头发一同放大 100 倍以使用厘米。保留原版工作目录，使用绝对路径。

```sh
git apply /absolute/path/to/humanoit/tools/digital-salon-sandbox.patch
export HUMANOIT_SALON_HEAD=/absolute/path/to/gnm.obj
export HUMANOIT_SALON_GROOM=/absolute/path/to/combed.data
```

在同一终端中按上游说明启动编译后的应用。当前云环境只验证了补丁可应用、原版 C++ 读写器可往返导出的 .data、以及浏览器流程。未运行原生 CUDA 仿真，原版相机、长度和物理设置可能需要调校。
