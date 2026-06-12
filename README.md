# ComfyUI-AtSignRef

**@ 角色引用增强插件 — 在提示词中用 `@角色名` 选择角色图片，自动注入图片参考**

[![ComfyUI](https://img.shields.io/badge/ComfyUI-Flux/latest-blue)](https://github.com/comfyanonymous/ComfyUI)

---

## 功能

在 ComfyUI 的 CLIP 文本编码器中直接输入 `@角色名` 引用角色图片，前端自动弹出图片选择面板，编码时自动清理 `@` 标记。

![截图占位](docs/screenshot.png)

### 核心特性

- **@引用** — 在提示词中输入 `@` 自动弹出角色图片选择浮层
- **缩略图预览** — 弹出面板显示每个角色的缩略图（工作流执行前后均可用）
- **自动清理** — CLIP 编码时自动移除 `@角色名`，保留纯净文本
- **图片转发** — 所有 IMAGE 输入原样输出，方便串联下游节点（如 LiconMSR）

---

## 安装

### 方法一：ComfyUI-Manager（推荐）

在 ComfyUI-Manager 中搜索 **AtSignRef** 并安装。

### 方法二：手动安装

```bash
cd ComfyUI/custom_nodes/
git clone https://github.com/你的用户名/ComfyUI-AtSignRef.git
```

重启 ComfyUI。

---

## 使用方式

### 1. 替换 CLIPTextEncode

在工作流中直接用 **@ CLIP文本编码 (AtSignRef)** 节点替换原来的 `CLIPTextEncode`。

### 2. 配置角色映射

在节点的 `map_config` 输入框中配置角色与输入端口的映射：

```
@角色A=1
@角色B=2  
@角色C=3
@角色D=4
@背景=bg
```

每行一条，格式：`@角色名=端口号`

### 3. 连接图片

将 `LoadImage` 的 IMAGE 输出连到节点对应的输入口（1/2/3/4/background）。

### 4. 输入提示词

在 `text` 输入框中输入提示词，当输入 `@` 时自动弹出角色选择面板：

```
a beautiful girl, @角色A, wearing a red dress, @背景
```

### 5. 连接下游

节点会自动转发图片到对应输出（1_img ~ bg_img），可连接下游节点（如 LiconMSR）。

### 节点连线示意图

```
LoadImage("角色A") ──┬──→ AtSignRef.1 ──→ 1_img ──→ LiconMSR.角色图
LoadImage("背景") ──┴──→ AtSignRef.bg ──→ bg_img ──→ LiconMSR.背景图

                                      ↓
                              CONDITIONING → KSampler
```

---

## 输入/输出

### 输入

| 名称 | 类型 | 说明 |
|------|------|------|
| `map_config` | STRING | 角色→端口映射配置（多行文本） |
| `text` | STRING | 提示词，支持 `@角色名` 引用 |
| `clip` | CLIP | CLIP 模型 |
| `1` ~ `4` | IMAGE (可选) | 角色图片输入端口 |
| `background` | IMAGE (可选) | 背景图片输入端口 |

### 输出

| 名称 | 类型 | 说明 |
|------|------|------|
| `CONDITIONING` | CONDITIONING | CLIP 编码后的条件 |
| `parsed_text` | STRING | 清理 @ 标记后的纯净文本 |
| `1_img` ~ `4_img` | IMAGE | 对应端口的图片转发 |
| `bg_img` | IMAGE | 背景图片转发 |

---

## 技术细节

### 前端扩展 (`web/at_sign_clip_encode.js`)

纯 DOM 操作方式，不依赖 `ComfyApp.registerExtension`，兼容 ComfyUI 最新版独立前端包。

- **@弹出面板**：监听 textarea 的 `input` 事件检测 `@`，弹出浮层
- **图片加载策略**：四层降级策略确保预览图在各种工作流结构中都能加载
- **多框架适配**：支持新版 Vue 前端和旧版 LiteGraph 前端

### 后端 (`nodes.py`)

- `_clean_at_mentions()`：正则移除 `@角色名` 标记及残留符号
- `_parse_map_config()`：解析配置，支持逗号或换行分隔
- IMAGE 端口为空时自动填入零张量，防止下游报错

---

## 开发

### 目录结构

```
ComfyUI-AtSignRef/
├── __init__.py            # 节点注册入口
├── nodes.py               # 节点逻辑
├── web/
│   └── at_sign_clip_encode.js  # 前端扩展
├── requirements.txt       # 依赖（无第三方依赖）
├── README.md
└── LICENSE
```

### 本地测试

将本仓库克隆到 `ComfyUI/custom_nodes/` 下，重启 ComfyUI 即可。

---

## 依赖

- **运行时**：无需额外 pip 包（仅需 ComfyUI 内置的 torch）
- **开发**：无

---

## License

MIT
