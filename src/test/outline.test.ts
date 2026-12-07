/**
 * region 大纲树的构建测试。
 *
 * 只测解析结果（行范围 / 来源 / 嵌套关系），不依赖视图渲染。
 */

import * as assert from 'assert';
import * as vscode from 'vscode';
import { buildRegionTree, RegionNode } from '../outline';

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

  test('未闭合的 #region 补到文档末尾，多余的 #endregion 忽略', async () => {
    const roots = await buildTree([
      '// #region open',
      'code',
      '// #endregion',
      '// #endregion',
      '// #region another',
      'more',
    ].join('\n'));

    assert.deepStrictEqual(shape(roots), [
      'explicit:open@0-2',
      'explicit:another@4-5',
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
});
