[中文](./README.zh.md) | [English](./README.md)

# Smart Region

Declare region selections intelligently, portably, seamlessly, and quickly, and optimize how region selections are displayed.

## Usage

No configuration or startup is required. It works out of the box.

You can use comment separators `# ---` / `// ---` / `/* ---` to conveniently and quickly define collapsible regions.

The section will be automatically ended by indentation or the "next delimiter comment". It can also be manually ended by a comment without a title.

## Installation

Search for `Smart Region` in the extension marketplace and install it.

Alternatively, manually download the `.vsix` file from the GitHub release page, then in the VSCode Extensions view, click the three-dot icon > "Install from VSIX".

## Features

### Smart Region Folding

As long as you use a line of "separator comment" as a title in your code, it will automatically form a **Region** folding area:

```python
# --- Utility functions ---
def foo(): ...
def bar(): ...

# --- Business logic ------
class Service:
    ...
```

```typescript
// --- Data layer ---------
function load() { ... }
function save() { ... }

// --- View layer ---------
function render() { ... }
```

A comment will be recognized as a separator if it matches one of the following forms:

| Language style | Example |
| --- | --- |
| Shell / Python / YAML | `# --- Title` |
| C / JS / TS / Go / Rust | `// --- Title` |
| C-style block comment | `/* --- Title` |

The separator mark must be **3 or more** characters long. Besides `-`, the mark can also be written as `—` (half of the dash `——`), `─` (box drawing U+2500, common in comment banners and terminal output) or `=`, all four are equivalent:

```python
# ——— Utility functions
def foo(): ...

# ─── Business logic ───
class Service:
    ...
```

The mark itself must be **3 or more consecutive identical characters**, though — mixed runs such as `--==` or `-=-` are not recognized.

### Indentation-sensitive End Rules

Each separator corresponds to a folding range. The range ends when any of the following conditions is met:

1. A code line with **smaller indentation** (ends on the line above it);
2. Another separator with the **same indentation** (ends on the line above it);
3. The **end of the document** is reached (ends on the last line).

Blank lines do not participate in boundary detection, and trailing blank lines are automatically trimmed to avoid empty folds that "fold but contain no content".

Optional setting: when `smartRegion.enableIndentEnd` is disabled, all separators are treated as top-level.  
That is, rule 1 no longer applies, and a separator ends automatically only when the next separator is encountered.

### Highlight Indicator

Optional setting: when `smartRegion.enableHighlight` is disabled, this feature is turned off.

Optional setting: the color can be configured.

### Region Outline View

Run `Smart Region: 显示 Region 大纲视图` (Show Region Outline) from the Command Palette to open an outline-like panel (its own activity bar panel, named "Region 大纲"):

- It lists both **explicit `#region` markers** (`#region`, `// #region`, `/* #region */`, `<!-- #region -->`, `-- region`) and the **smart regions** derived by this extension;
- An explicit marker must be paired with `#endregion` to be listed (same as VSCode's built-in `#region` folding); JSDoc comment text such as `/** region xxx */` or ` * region xxx` is never mistaken for a region;
- Both kinds are arranged into a **nested tree** by line range, and everything is **expanded by default**;
- Clicking an item jumps to the first line of that region; moving the cursor automatically selects the region it belongs to;
- The view title button refreshes the outline manually; it also follows the active editor, document changes and settings automatically.

> The outline is read-only and never changes folding or highlighting, so it is **not filtered by language**:
> any file can show its region structure. Folding and highlighting still respect `smartRegion.languages`
> so that they never interfere with editing.

## Design Philosophy

`#region #endregion` is useful, but not useful enough; it is still somewhat cumbersome to write.  
Smart Region greatly simplifies the syntax for declaring regions by intelligently determining where a region ends.

In addition, adding `---` separators in comments is one of the common commenting habits of many people, even without this extension.  
So it does not introduce extra syntax, and the code remains clear and readable.

Drawbacks:

VSCode lacks some corresponding hooks, making it impossible to implement some region features:  
For example, `#region` or `// MARK:` uses the built-in `Minimap Section Headers` feature to display annotation names in the scroll minimap.  
Unless you use it like this: `// --- MARK: region area ---`, but even that is not good enough.

## Deploy

```bash
# Change "version": "0.0.2" in package.json
vsce package
vsce publish # Or manually publish at https://marketplace.visualstudio.com/manage/publishers/linczero
```
