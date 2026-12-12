/**
 * region 大纲树的构建测试。
 *
 * 只测解析结果（行范围 / 来源 / 嵌套关系），不依赖视图渲染。
 */

import * as assert from 'assert';
import * as vscode from 'vscode';
import { buildRegionTree, RegionNode, RegionOutlineProvider } from '../outline';

async function buildTree(content: string): Promise<RegionNode[]> {
  const document = await vscode.workspace.openTextDocument({ language: 'typescript', content });
  return buildRegionTree(document);
}

/** 把树拍平成便于断言的字符串数组 */
function shape(nodes: RegionNode[], depth = 0): string[] {
  const prefix = '  '.repeat(depth);
  return nodes.flatMap(node => [
    `${prefix}${node.source}:${node.label}@${node.startLine}-${node.endLine}`,
    ...shape(node.children, depth + 1),
  ]);
}

suite('Region outline tree', () => {
  test('显式 #region 支持嵌套', async () => {
    const roots = await buildTree([
      '// #region A',
      '// #region B',
      'code',
      '// #endregion',
      '// #endregion',
    ].join('\n'));

    assert.deepStrictEqual(shape(roots), [
      'explicit:A@0-4',
      '  explicit:B@1-3',
    ]);
  });

  test('智能 region 按缩进嵌套，同级为兄弟', async () => {
    const roots = await buildTree([
      '# --- A',
      'code',
      '  # --- B',
      '  code',
      '# --- C',
      'code',
    ].join('\n'));

    assert.deepStrictEqual(shape(roots), [
      'smart:A@0-3',
      '  smart:B@2-3',
      'smart:C@4-5',
    ]);
  });

  test('显式 region 与智能 region 混合成树', async () => {
    const roots = await buildTree([
      '// #region group',
      '// --- inner',
      'foo();',
      '// #endregion',
      '// --- tail',
      'bar();',
    ].join('\n'));

    assert.deepStrictEqual(shape(roots), [
      'explicit:group@0-3',
      '  smart:inner@1-3',
      'smart:tail@4-5',
    ]);
  });

  test('无配对的 #region / #endregion 都被忽略（与内置折叠一致）', async () => {
    const roots = await buildTree([
      '// #region open',
      'code',
      '// #endregion',
      '// #endregion',
      '// #region without end',
      'more',
    ].join('\n'));

    assert.deepStrictEqual(shape(roots), [
      'explicit:open@0-2',
    ]);
  });

  test('JSDoc 注释正文不会被误判为 region', async () => {
    const roots = await buildTree([
      '/**',
      ' * region 大纲视图。',
      ' */',
      '/** region 的来源 */',
      '// #region Real',
      'x',
      '// #endregion',
    ].join('\n'));

    assert.deepStrictEqual(shape(roots), [
      'explicit:Real@4-6',
    ]);
  });

  test('行注释允许省略 #（// region ...）', async () => {
    const roots = await buildTree([
      '// region Bare',
      'x',
      '// endregion',
    ].join('\n'));

    assert.deepStrictEqual(shape(roots), [
      'explicit:Bare@0-2',
    ]);
  });

  test('兼容各类注释风格并解析标题', async () => {
    const roots = await buildTree([
      '/* #region 块注释 */',
      'x',
      '/* #endregion */',
      '<!-- #region html -->',
      'y',
      '<!-- #endregion -->',
      '-- region lua',
      'z',
      '-- endregion',
    ].join('\n'));

    assert.deepStrictEqual(shape(roots), [
      'explicit:块注释@0-2',
      'explicit:html@3-5',
      'explicit:lua@6-8',
    ]);
  });

  test('分割线记号也支持破折号一半（—）与等号（=）', async () => {
    const roots = await buildTree([
      '# ——— 破折号标题',
      'code',
      '# === 等号标题',
      'code',
      'x = y = z',
    ].join('\n'));

    assert.deepStrictEqual(shape(roots), [
      'smart:破折号标题@0-1',
      'smart:等号标题@2-4',
    ]);
  });

  test('行尾的闭合记号用 — / = 时也能被去掉', async () => {
    const roots = await buildTree([
      '// ——— 破折号闭合 ———',
      'code',
      '// === 等号闭合 ===',
      'code',
      '// --- 短横闭合 ---',
      'code',
    ].join('\n'));

    assert.deepStrictEqual(shape(roots), [
      'smart:破折号闭合@0-1',
      'smart:等号闭合@2-3',
      'smart:短横闭合@4-5',
    ]);
  });

  test('— / ─ / = 同样要求 3 个及以上，且不能混用', async () => {
    const roots = await buildTree([
      '# —— 两个破折号',
      '# ── 两个制表线',
      '# == 两个等号',
      '# --== 混用',
      '# -=- 混用',
      'code',
    ].join('\n'));

    assert.deepStrictEqual(shape(roots), []);
  });

  test('制表线记号（─ U+2500）同样被识别', async () => {
    const roots = await buildTree([
      '// ─── 控制台横幅',
      'code',
      '// ────────',
      'code',
      '// ─── 标题式闭合 ───',
      'code',
    ].join('\n'));

    assert.deepStrictEqual(shape(roots), [
      'smart:控制台横幅@0-1',
      'smart:标题式闭合@4-5',
    ]);
  });

  test('不把 region-specific 之类误判为标记', async () => {
    const roots = await buildTree([
      '// region-specific config',
      '# --- 分割线标题',
      'value',
    ].join('\n'));

    assert.deepStrictEqual(shape(roots), [
      'smart:分割线标题@1-2',
    ]);
  });

  test('无标题的 #region 使用默认名称', async () => {
    const roots = await buildTree([
      '// #region',
      'w',
      '// #endregion',
    ].join('\n'));

    assert.deepStrictEqual(shape(roots), [
      'explicit:#region@0-2',
    ]);
  });

  test('大纲不限制语言（视图提供者不做语言过滤）', async () => {
    const document = await vscode.workspace.openTextDocument({
      language: 'plaintext',
      content: ['#region A', 'x', '#endregion'].join('\n'),
    });

    const provider = new RegionOutlineProvider();
    try {
      provider.refresh(document);
      assert.deepStrictEqual(provider.getChildren().map(node => node.label), ['A']);
    } finally {
      provider.dispose();
    }
  });
});
