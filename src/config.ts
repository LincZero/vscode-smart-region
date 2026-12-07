/**
 * 配置读取的公共入口。
 *
 * 折叠 / 高亮 / 大纲等多个功能都需要知道"哪些语言启用了 region"，
 * 统一放在这里，避免各处重复实现，也避免模块之间循环依赖。
 */

import * as vscode from 'vscode';

/** 默认启用语言列表（与 package.json 中 `smartRegion.languages` 的默认值保持一致） */
export const DEFAULT_LANGUAGES: string[] = [
  'javascript',
  'typescript',
  'java',
  'python',
  'ruby',
  'csharp',
  'cpp',
  'go',
  'rust',
  'php',
  'shellscript',
  'css',
  'scss',
];

/**
 * 读取用户配置的启用语言列表。
 * 非法值回退到默认语言列表。
 */
export function getConfiguredLanguages(): string[] {
  const langs = vscode.workspace
    .getConfiguration('smartRegion')
    .get<string[]>('languages');
  return Array.isArray(langs) ? langs : [...DEFAULT_LANGUAGES];
}

/** 该语言是否启用了 Smart Region */
export function isSupportedLanguage(languageId: string): boolean {
  return getConfiguredLanguages().includes(languageId);
}
