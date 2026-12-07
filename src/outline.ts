/**
 * region 大纲视图。
 * 
 * @author deepseek-v41-flash
 *
 * 把两类 region 汇总成一棵树，并用 VSCode 原生 TreeView 呈现
 * （外观与行为接近内置的"大纲"面板）：
 *  1. 显式标记：`#region` / `#endregion`（`// #region`、`# region`、
 *     块注释 `/* #region 标题`、`<!-- #region -->`、`-- region` 等注释风格均可）；
 *  2. 智能 region：`# --- 标题` 这类分割线注释推导出的范围（由 region.ts 计算）。
 *
 * 节点之间按行范围的包含关系嵌套，默认为全部展开。
 *
 * 注意：大纲只是"只读的展示"，不会改变编辑器里的折叠 / 高亮，
 * 因此这里不做语言过滤——任何语言的文件都能看它的 region 结构。
 */

import * as vscode from 'vscode';
import { computeRegions } from './region';

/** 大纲视图 id，与 package.json 中 contributes.views 保持一致 */
export const OUTLINE_VIEW_ID = 'smart-region.outline';

/** 大纲所在的视图容器 id（活动栏面板 "Region 大纲"），与 contributes.viewsContainers 保持一致 */
export const OUTLINE_CONTAINER_ID = 'smart-region';

/** region 的来源 */
export enum RegionSource {
  /** 显式 `#region` / `#endregion` 标记 */
  Explicit = 'explicit',
  /** 由 `---` 分割线注释推导出的智能 region */
  Smart = 'smart',
}

/** 大纲中的一个 region 节点（已按包含关系组织成树） */
export interface RegionNode {
  label: string;
  source: RegionSource;
  startLine: number;
  endLine: number;
  children: RegionNode[];
}

/** 未解析出范围、也未解析出"开始/结束"的中间结构 */
interface RawRegion {
  label: string;
  source: RegionSource;
  startLine: number;
  endLine: number;
}

/**
 * 行首的注释前缀（捕获组：1 = 缩进，2 = 注释前缀，3 = 前缀之后的正文）。
 *
 * 只认"注释开头"：`//`、`#`、`--`（Lua / SQL）、`/*`、`<!--`。
 * 这里刻意不列 `*`：`/** ... *\/` 的续行（如 ` * region 标题`）并不是 region 标记。
 */
const COMMENT_PREFIX_REGEX = /^(\s*)(\/\/+|#+|--|\/\*|<!--)(.*)$/;

/**
 * 注释前缀之后匹配 region 关键字（捕获组：1 = 显式 `#`，2 = `end`，3 = 标题）。
 *
 * `region` 后面不能紧跟字母 / 数字 / 下划线 / 连字符，
 * 避免把 `// region-specific config` 这类注释当成标记。
 */
const REGION_KEYWORD_REGEX =
  /^\s*(#?)\s*(end\s*-?\s*)?region(?![A-Za-z0-9_\-])(?:\s*:?\s*(.*?))?\s*(?:\*\/|-->)?\s*$/i;

/**
 * 解析一行文本是否为显式 region 标记。
 *
 * 判定规则：
 *  - 必须出现在注释开头，`/** ... *\/` 的 `*` 续行不算；
 *  - `// region`、`# region`、`-- region` 这类行注释允许省略 `#`
 *    （与 VSCode 内置 `folding.markers` 的 `#?region` 写法一致）；
 *  - JSDoc（`/** ... *\/`）里只认显式的 `#region`，避免注释正文被误判成区域。
 */
function parseRegionMarker(text: string): { kind: 'start' | 'end'; label: string } | undefined {
  const prefixMatch = COMMENT_PREFIX_REGEX.exec(text);
  if (!prefixMatch) { return undefined; }

  const prefix = prefixMatch[2];
  let body = prefixMatch[3];

  // `/** ... */` 是 JSDoc 块注释：其中的普通文字不能被当成 region 标记
  let isDocComment = false;
  if (prefix === '/*') {
    const stars = /^\*+/.exec(body);
    if (stars) {
      isDocComment = true;
      body = body.slice(stars[0].length);
    }
  }

  const marker = REGION_KEYWORD_REGEX.exec(body);
  if (!marker) { return undefined; }
  if (isDocComment && marker[1].length === 0) { return undefined; }

  return {
    // 结束标记带 `end` 前缀：`endregion` / `end region` / `end-region`
    kind: marker[2] ? 'end' : 'start',
    label: (marker[3] ?? '').trim(),
  };
}

/** 没有标题时使用的默认名称 */
function getDefaultLabel(source: RegionSource): string {
  return source === RegionSource.Explicit ? '#region' : 'region';
}

/**
 * 收集显式 `#region` / `#endregion` 标记对应的范围。
 *
 * 结束标记采用栈式配对，因此天然支持嵌套；多余的结束标记直接忽略（不报错），
 * 而没有配对结束标记的开始标记同样忽略——与 VSCode 内置 `#region` 折叠的行为一致
 * （不存在"一个开始标记折叠到文件末尾"这种情况）。
 */
function parseExplicitRegions(
  document: vscode.TextDocument,
  token?: vscode.CancellationToken
): RawRegion[] {
  const regions: RawRegion[] = [];
  const stack: { label: string; startLine: number }[] = [];

  for (let line = 0; line < document.lineCount; line++) {
    if (token?.isCancellationRequested) { return []; }

    const marker = parseRegionMarker(document.lineAt(line).text);
    if (!marker) { continue; }

    if (marker.kind === 'start') {
      stack.push({ label: marker.label, startLine: line });
      continue;
    }

    const open = stack.pop();
    if (!open) { continue; } // 多余的结束标记，忽略
    regions.push({
      label: open.label,
      source: RegionSource.Explicit,
      startLine: open.startLine,
      endLine: line,
    });
  }

  return regions;
}

/**
 * 把显式 region 与智能 region 合并成一棵按行范围嵌套的树。
 *
 * 合并规则：
 *  - 按 `startLine` 升序、`endLine` 降序排列，用栈维护当前的"父亲链"；
 *  - 后代范围完全落在祖先范围内时成为其子节点；
 *  - 范围发生交叉（智能 region 跨过 `#endregion` 等）时裁剪到父节点范围内，
 *    保证树结构自洽、不会出现"子节点比父节点长"的怪异显示。
 */
export function buildRegionTree(
  document: vscode.TextDocument,
  token?: vscode.CancellationToken
): RegionNode[] {
  if (!vscode.workspace.getConfiguration('smartRegion').get<boolean>('enable', true)) {
    return [];
  }

  // 两类来源统一成 RawRegion，再一起排序建树
  const raw: RawRegion[] = [
    ...parseExplicitRegions(document, token),
    ...computeRegions(document, token).map(range => ({
      label: range.label ?? '',
      source: RegionSource.Smart,
      startLine: range.startLine,
      endLine: range.endLine,
    })),
  ];
  if (token?.isCancellationRequested) { return []; }

  raw.sort((a, b) => a.startLine - b.startLine || b.endLine - a.endLine);

  const roots: RegionNode[] = [];
  const stack: RegionNode[] = [];

  for (const region of raw) {
    const node: RegionNode = {
      label: region.label || getDefaultLabel(region.source),
      source: region.source,
      startLine: region.startLine,
      endLine: region.endLine,
      children: [],
    };

    // 与智能 region 保持一致：没有任何内容的退化范围不进入大纲
    if (node.endLine <= node.startLine) { continue; }

    // 弹掉所有已经结束的祖先（siblings / 祖先的兄弟）
    while (stack.length > 0 && stack[stack.length - 1].endLine < node.startLine) {
      stack.pop();
    }

    const parent = stack[stack.length - 1];
    if (!parent) {
      roots.push(node);
    } else {
      if (node.endLine > parent.endLine) { node.endLine = parent.endLine; } // 范围交叉 → 裁剪
      if (node.endLine <= node.startLine) { continue; }                     // 裁剪后退化 → 丢弃
      parent.children.push(node);
    }
    stack.push(node);
  }

  return roots;
}

/** 判断某个节点是否包含指定行 */
function contains(node: RegionNode, line: number): boolean {
  return line >= node.startLine && line <= node.endLine;
}

/** 找出包含指定行的最深层节点（兄弟节点范围互不重叠，可逐层向下查找） */
function findDeepestRegion(nodes: RegionNode[], line: number): RegionNode | undefined {
  for (const node of nodes) {
    if (!contains(node, line)) { continue; }
    return findDeepestRegion(node.children, line) ?? node;
  }
  return undefined;
}

/** 生成大纲条目的悬浮提示 */
function buildTooltip(node: RegionNode): vscode.MarkdownString {
  const kind = node.source === RegionSource.Explicit
    ? '显式 #region 标记'
    : '智能 region（分割线注释）';
  const tooltip = new vscode.MarkdownString();
  tooltip.appendText(node.label);
  tooltip.appendMarkdown('\n\n');
  tooltip.appendText(`${kind} · 第 ${node.startLine + 1}-${node.endLine + 1} 行`);
  return tooltip;
}

/**
 * 大纲的树数据提供者。
 *
 * 每次刷新都会重新解析文档并重建节点对象，因此：
 *  - 所有节点都是新对象 → 渲染时按 TreeItem 的 `Expanded` 状态展开，
 *    即"默认总是全展开"；
 *  - `getParent` 通过父节点映射实现，配合 `TreeView.reveal` 定位到光标所在区域。
 */
export class RegionOutlineProvider implements vscode.TreeDataProvider<RegionNode>, vscode.Disposable {
  private readonly changeEmitter = new vscode.EventEmitter<RegionNode | undefined | void>();
  readonly onDidChangeTreeData = this.changeEmitter.event;

  private document: vscode.TextDocument | undefined;
  private roots: RegionNode[] = [];
  private readonly parents = new Map<RegionNode, RegionNode>();

  /** 当前大纲对应的文档 */
  get currentDocument(): vscode.TextDocument | undefined {
    return this.document;
  }

  /** 当前大纲是否为空 */
  get isEmpty(): boolean {
    return this.roots.length === 0;
  }

  /** 重新解析文档并通知视图刷新 */
  refresh(document: vscode.TextDocument | undefined): void {
    this.document = document;
    this.roots = [];
    this.parents.clear();

    // 大纲只做展示，不做语言过滤（折叠 / 高亮才需要避免误伤用户操作）
    if (document) {
      this.roots = buildRegionTree(document);
      this.indexParents(this.roots, undefined);
    }

    this.changeEmitter.fire();
  }

  getTreeItem(node: RegionNode): vscode.TreeItem {
    const explicit = node.source === RegionSource.Explicit;
    const item = new vscode.TreeItem(
      node.label,
      node.children.length > 0
        ? vscode.TreeItemCollapsibleState.Expanded // 默认全展开
        : vscode.TreeItemCollapsibleState.None
    );
    item.iconPath = new vscode.ThemeIcon(
      explicit ? 'symbol-namespace' : 'symbol-structure',
      new vscode.ThemeColor(explicit ? 'symbolIcon.namespaceForeground' : 'symbolIcon.moduleForeground')
    );
    item.description = `${node.startLine + 1}–${node.endLine + 1}`;
    item.tooltip = buildTooltip(node);
    item.contextValue = explicit ? 'smartRegionExplicitRegion' : 'smartRegionSmartRegion';
    item.command = {
      command: 'smart-region.revealRegion',
      title: '跳转到 region',
      arguments: [{ uri: this.document?.uri, startLine: node.startLine }],
    };
    return item;
  }

  getChildren(node?: RegionNode): RegionNode[] {
    return node ? node.children : this.roots;
  }

  getParent(node: RegionNode): RegionNode | undefined {
    return this.parents.get(node);
  }

  dispose(): void {
    this.changeEmitter.dispose();
  }

  private indexParents(nodes: RegionNode[], parent: RegionNode | undefined): void {
    for (const node of nodes) {
      if (parent) { this.parents.set(node, parent); }
      this.indexParents(node.children, node);
    }
  }
}

/** 点击大纲条目时用于定位的参数 */
export interface RegionRevealTarget {
  uri?: vscode.Uri;
  startLine?: number;
}

/**
 * 跳转到指定文档的指定行（点击大纲条目时调用）。
 * 目标文档已经可见时直接复用现有编辑器，避免额外打开编辑组。
 */
export async function revealRegion(target?: RegionRevealTarget): Promise<void> {
  const uri = target?.uri;
  const line = Math.max(0, target?.startLine ?? 0);

  let editor = uri
    ? vscode.window.visibleTextEditors.find(e => e.document.uri.toString() === uri.toString())
    : vscode.window.activeTextEditor;

  if (!editor && uri) {
    const document = await vscode.workspace.openTextDocument(uri);
    editor = await vscode.window.showTextDocument(document, { preview: true });
  }
  if (!editor) { return; }

  // 目标编辑器不是当前活动编辑器时（例如分屏），先聚焦它，否则光标位置的变化看不见
  if (editor !== vscode.window.activeTextEditor) {
    editor = await vscode.window.showTextDocument(editor.document, {
      viewColumn: editor.viewColumn,
      preview: true,
    });
  }

  const position = new vscode.Position(
    Math.min(line, Math.max(editor.document.lineCount - 1, 0)),
    0
  );
  editor.selection = new vscode.Selection(position, position);
  editor.revealRange(
    new vscode.Range(position, position),
    vscode.TextEditorRevealType.InCenterIfOutsideViewport
  );
}

/**
 * 大纲视图的控制器。
 *
 * 负责创建 TreeView、跟随活动编辑器 / 内容 / 配置变化刷新，
 * 以及把光标所在的 region 同步选中（与内置大纲面板的行为一致）。
 */
export class RegionOutlineView implements vscode.Disposable {
  private readonly provider = new RegionOutlineProvider();
  private readonly view: vscode.TreeView<RegionNode>;
  private readonly disposables: vscode.Disposable[] = [];

  private refreshTimer: ReturnType<typeof setTimeout> | undefined;
  private revealTimer: ReturnType<typeof setTimeout> | undefined;
  private lastRevealed: RegionNode | undefined;

  constructor() {
    this.view = vscode.window.createTreeView(OUTLINE_VIEW_ID, {
      treeDataProvider: this.provider,
      // 默认全展开，因此不提供"全部折叠"按钮
      showCollapseAll: false,
      canSelectMany: false,
    });
    this.disposables.push(this.view, this.provider);

    this.disposables.push(
      // 切换活动编辑器 → 换成新文档的大纲（与大纲面板一致）
      vscode.window.onDidChangeActiveTextEditor(editor => this.refresh(editor?.document)),
      // 光标移动 → 选中光标所在的 region
      vscode.window.onDidChangeTextEditorSelection(e => {
        if (e.textEditor.document !== this.provider.currentDocument) { return; }
        this.scheduleRevealCursor();
      }),
      // 文档内容变化 → 防抖后重建大纲
      vscode.workspace.onDidChangeTextDocument(e => {
        if (e.document !== this.provider.currentDocument) { return; }
        this.scheduleRefresh();
      }),
      // 文档被关闭 → 让大纲回到当前活动编辑器
      vscode.workspace.onDidCloseTextDocument(document => {
        if (document !== this.provider.currentDocument) { return; }
        this.refresh(vscode.window.activeTextEditor?.document);
      }),
      // 配置变化（语言列表、总开关、缩进规则等）→ 重建
      vscode.workspace.onDidChangeConfiguration(e => {
        if (e.affectsConfiguration('smartRegion')) { this.refresh(); }
      }),
      // 视图被展开 / 打开 → 重建一次，避免显示过期内容
      this.view.onDidChangeVisibility(e => {
        if (!e.visible) { return; }
        this.refresh();
        this.revealCursor(true);
      })
    );

    this.refresh();
  }

  /**
   * 命令入口：显示大纲视图。
   * 先刷新数据，再聚焦视图（必要时展开它在资源管理器中的折叠区域）。
   */
  async show(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      vscode.window.showInformationMessage('Smart Region：请先打开一个文件，再查看 region 大纲视图');
      return;
    }

    this.refresh(editor.document);
    await this.focusView();
    this.revealCursor(true);
  }

  /** 刷新大纲（命令与事件共用入口） */
  refresh(document: vscode.TextDocument | undefined = vscode.window.activeTextEditor?.document): void {
    this.provider.refresh(document);
    this.lastRevealed = undefined;
    this.view.message = this.statusMessage(document);
  }

  dispose(): void {
    if (this.refreshTimer) { clearTimeout(this.refreshTimer); }
    if (this.revealTimer) { clearTimeout(this.revealTimer); }
    for (const disposable of this.disposables) { disposable.dispose(); }
    this.disposables.length = 0;
  }

  /** 聚焦大纲视图；视图 id 的 `focus` 命令由 VSCode 自动提供 */
  private async focusView(): Promise<void> {
    try {
      await vscode.commands.executeCommand(`${OUTLINE_VIEW_ID}.focus`);
    } catch {
      // 极旧版本等情况下没有该命令：退回到"打开视图容器"命令
      await vscode.commands.executeCommand(`workbench.view.extension.${OUTLINE_CONTAINER_ID}`);
    }
  }

  private scheduleRefresh(): void {
    if (this.refreshTimer) { clearTimeout(this.refreshTimer); }
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined;
      this.refresh();
    }, 350);
  }

  private scheduleRevealCursor(): void {
    if (this.revealTimer) { clearTimeout(this.revealTimer); }
    this.revealTimer = setTimeout(() => {
      this.revealTimer = undefined;
      this.revealCursor();
    }, 120);
  }

  /** 在树中选中光标所在的 region */
  private revealCursor(force = false): void {
    if (!this.view.visible) { return; }

    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document !== this.provider.currentDocument) { return; }

    const node = findDeepestRegion(this.provider.getChildren(), editor.selection.active.line);
    if (!node || (!force && node === this.lastRevealed)) { return; }

    // 视图被收起 / 元素已过期时 reveal 会失败，忽略即可，下次光标移动会重试
    void this.view.reveal(node, { select: true, focus: false }).then(
      () => { this.lastRevealed = node; },
      () => { /* noop */ }
    );
  }

  /** 视图为空时给出的提示文案 */
  private statusMessage(document: vscode.TextDocument | undefined): string | undefined {
    if (!document) {
      return '打开一个文件即可查看它的 region 大纲';
    }
    if (!vscode.workspace.getConfiguration('smartRegion').get<boolean>('enable', true)) {
      return 'Smart Region 已关闭，可在设置 smartRegion.enable 中开启';
    }
    if (this.provider.isEmpty) {
      return '没有找到 region：可以用 "#region" 标记（需要 "#endregion" 结束）或 "---" 分割线注释来定义区域';
    }
    return undefined;
  }
}
