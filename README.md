<!-- inkspace:view {"font":"serif"} -->
# Inkspace

Inkspace 是一款 Windows 桌面 Markdown 编辑器。它以本地文件或文件夹为工作区，不需要账户，不使用浏览器本地存储，也不会访问网络。打开 Markdown 文件后，文档会直接以 UTF-8 保存在原路径。

## 下载与运行

前往 [Releases](https://github.com/Ayaname-Rei/first_markdown/releases/latest) 下载以下任一文件：

- `Inkspace-0.1.0-setup.exe`：推荐。以管理员权限安装后会注册 `.md` 和 `.markdown` 文件类型，可在 Windows 的“默认应用”中将 Inkspace 设为默认编辑器。
- `Inkspace-0.1.0-portable.exe`：无需安装，下载后可直接运行；便携版不修改系统默认应用设置。

当前发行版适用于 Windows 10/11 64 位系统。程序未进行代码签名，Windows SmartScreen 首次运行时可能显示发布者未知的提示；确认下载来源为本仓库后，可在“更多信息”中选择“仍要运行”。

## 快速开始

1. 启动 Inkspace 后选择“新建文档”或“打开文件”，也可以双击已关联的 `.md` / `.markdown` 文件。
2. 直接编辑并按 `Ctrl+S` 保存；自动保存同样会写回原文件。
3. 使用 `Ctrl+Shift+S` 另存为，或在右下角点击“文件位置”定位原文件。
4. 需要管理一组笔记时，选择“打开文件夹”，在左侧栏新建、重命名或整理页面。
5. 在顶部切换“编辑”“源码”“分栏”“预览”。分栏左侧编辑 Markdown 源码，右侧实时预览。点击右边大纲中的标题，可以在两侧定位到相应章节。
6. 点击“导出”可生成 Markdown、HTML 或 PDF 文件。点击侧栏顶端的 Inkspace 标志可返回首页。

## 常用操作

| 操作 | 使用方法 |
| --- | --- |
| 找文件 | 打开文件夹后按 `Ctrl+Shift+F`，输入文件名或相对路径。多个关键词用空格分隔。 |
| 找命令 | 按 `Ctrl+P` 打开命令面板，按 ↑ 或 ↓ 选择，按 Enter 执行，按 Esc 关闭。 |
| 插入内容 | 在“编辑”模式的空行输入 `/`，选择标题、清单、公式、表格等内容。 |
| 编辑链接 | 选中文字或把光标放在已有链接中，按 `Ctrl+K` 添加、编辑或移除链接。 |
| 编辑公式 | 点击工具栏的 Σ 或文档中的公式，输入 LaTeX 并查看预览。按 Enter 应用行内公式，按 `Ctrl+Enter` 应用独立行公式。 |
| 调整默认排版 | 打开“设置 → 外观与排版”，选择主题、字体、字号和行宽。可在“快捷键”页查看常用按键。 |
| 单独调整当前文档 | 点击顶部调色板。单独设置的样式保存在文档开头的 Markdown 注释中。点击“恢复默认”即可让文档重新跟随全局排版。 |

单独打开文件时，侧栏只显示该文件。需要浏览同目录文件或管理子页面时，请使用“打开文件夹”。删除操作使用系统回收站。若目录中含有其他类型的文件、隐藏目录或链接，应用会停止整组移动，请在资源管理器中处理。

每个页面的子页面会存放在与父文档同名的文件夹中。例如：

```text
知识库/
  项目.md
  项目/
    会议记录.md
```

因此整个工作区可以直接用资源管理器、Git 或其他 Markdown 工具管理，不依赖私有数据库或云服务。

## 功能

- 本地优先：只访问用户显式打开的文件或文件夹；应用内网络请求和网页跳转默认被拦截。
- 类 VS Code 文件操作：支持双击打开 Markdown、`Ctrl+O` 打开文件、`Ctrl+S` 保存、`Ctrl+Shift+S` 另存为、关闭窗口前保存，以及在资源管理器中定位当前文件。
- Notion 风格的文档树、子页面、搜索、暗色界面与侧栏展开/收起。
- 所见即所得 Markdown 编辑，支持标题、任务清单、表格、代码块、链接、引用、删除线、下划线和分隔线。
- 实时数学公式：行内 `$...$` 与块级 `$$...$$` 均在本地渲染，可点击后直接编辑。
- Obsidian 常用预览语法：Frontmatter、Callout 和简单脚注。
- 代码块支持语言选择、复制、2 空格 Tab/Shift+Tab 缩进和横向滚动。
- 每篇文档可独立选择无衬线、书法标题或衬线字体，以及字号和行宽。
- 内置离线字体：Noto Sans SC、Ma Shan Zheng、Source Han Serif CN。
- 导出 Markdown、HTML、PDF；导出过程同样不加载外部资源。

## 从源码运行或构建

Electron 需要 Node.js 22.12 或更高版本，推荐 Node.js 24 LTS。安装包与便携版面向 Windows x64。

```powershell
npm ci
npm test
npm run desktop
```

构建可分发的安装版和便携版：

```powershell
npm run dist:win
```

生成的文件位于 `release/`，包括安装版 `Inkspace-0.1.0-setup.exe` 和便携版 `Inkspace-0.1.0-portable.exe`。安装版会注册 Markdown 文件类型；Windows 会保留用户对默认应用的最终选择，可在应用菜单“文件 → 设置 Markdown 默认应用”中打开系统设置确认。该目录被 Git 忽略，正式发行文件应通过 GitHub Releases 分发。

## 第三方声明

依赖和字体的许可证信息见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。字体许可证原文位于 `licenses/SIL-OFL-1.1.txt`。
