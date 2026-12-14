/**
 * 宿主提供的界面汉化层 —— 所有移植应用共用这一份。
 *
 * 用法（应用自己的 index.html，放在 main.js **之后**即可）：
 *
 *   <script src="/club/zh-cn.js" data-app="documents" defer></script>
 *
 * 为什么是"运行期替换文本"而不是改上游源码：
 *
 *  - 这些应用里英文是**写死在代码里**的（documents 约 3100 条、pdf 约 1170 条、
 *    演示约 1600 条、白板约 5900 条），没有 i18n 框架可用。改源码意味着上千处
 *    编辑，而且上游每发一版都要重做一遍、每次冲突都要人工合 —— 那才是真正的
 *    维护灾难。
 *  - 放在宿主侧的一份脚本，只依赖**稳定的 DOM 形状**（按钮文字、菜单项、
 *    占位符）。上游改文案时这里最多某一条命中不到，界面退回英文，不会坏。
 *
 * 三条安全红线（都写在下面对应的位置）：
 *
 *  1. **只翻译完全匹配的文本**。用户自己的内容（文档正文、单元格、白板上的字）
 *     只有在"整段恰好等于字典键"时才会被换掉，概率极低；再叠加上第 2 条，
 *     基本不可能误伤。
 *  2. **跳过用户内容区域**：`contenteditable`、输入框、画布、SVG、
 *     `role=grid/textbox`、以及应用自己的编辑面板。这些地方的字是数据，不是界面。
 *  3. **不改 `value`**，只改可见文本与 `title` / `placeholder` / `aria-label`
 *     这类"说明性"属性 —— 前者改了会污染用户输入，后者改了才会有中文提示。
 */
(() => {
  const script = document.currentScript;
  const APP =
    script?.dataset?.app ||
    (location.pathname.split('/').filter(Boolean)[0] ?? '');

  if (!APP) {
    console.warn('[zh] 无法确定应用名，汉化层未安装');
    return;
  }

  /* -------------------------------------------------------------- 词表 */

  /**
   * 通用词：几乎每个应用都会用到的那一小撮。
   *
   * 键是**英文原文**，必须与代码里的字面量逐字一致（含大小写与标点）——
   * 这是第 1 条红线的代价：不做模糊匹配，所以宁可漏也不误伤。
   */
  const COMMON = {
    // 动作
    Save: '保存',
    'Save as': '另存为',
    'Save As': '另存为',
    Cancel: '取消',
    Close: '关闭',
    Open: '打开',
    Delete: '删除',
    Remove: '移除',
    Rename: '重命名',
    Duplicate: '创建副本',
    Copy: '复制',
    Paste: '粘贴',
    Cut: '剪切',
    Undo: '撤销',
    Redo: '重做',
    Print: '打印',
    Download: '下载',
    Upload: '上传',
    Import: '导入',
    Export: '导出',
    Share: '分享',
    Settings: '设置',
    Options: '选项',
    Help: '帮助',
    Apply: '应用',
    Reset: '重置',
    Done: '完成',
    Edit: '编辑',
    View: '视图',
    Insert: '插入',
    Format: '格式',
    Tools: '工具',
    File: '文件',
    Home: '主页',
    Back: '返回',
    Next: '下一步',
    Previous: '上一步',
    Continue: '继续',
    Retry: '重试',
    'Try again': '重试',
    Search: '搜索',
    'Find and replace': '查找和替换',
    'Select all': '全选',
    'Zoom in': '放大',
    'Zoom out': '缩小',
    'Fit page': '适应页面',
    'Fit width': '适应宽度',
    'Actual size': '实际大小',
    'Keyboard shortcuts': '键盘快捷键',
    'More options': '更多选项',
    'More commands': '更多命令',
    'New file': '新建文件',
    'New folder': '新建文件夹',
    'All files': '所有文件',
    'Not saved': '未保存',
    'Saving…': '正在保存…',
    'All changes saved': '所有更改已保存',
    'Save failed': '保存失败',
    'Read only': '只读',
    'Read-only': '只读',
    'Sign in': '登录',
    'Sign in to continue': '登录后继续',
    'Sign out': '退出登录',
    Account: '账号',
    'Account and settings': '账号与设置',
    Username: '用户名',
    Password: '密码',
    'Confirm password': '确认密码',
    'The passwords do not match.': '两次输入的密码不一致。',
    'Search for commands or text': '搜索命令或文本',
    'No results': '没有结果',
    Loading: '正在加载',
    'Loading…': '正在加载…',
    'Please wait': '请稍候',
    'That file no longer exists': '那个文件已不存在',
    'Could not be loaded': '加载失败',
    'An error occurred': '出错了',
    'This action could not be completed.': '这个操作没能完成。',
    Untitled: '无标题',

    // 格式
    Bold: '加粗',
    Italic: '倾斜',
    Underline: '下划线',
    Strikethrough: '删除线',
    'Font size': '字号',
    'Font color': '字体颜色',
    'Text color': '文字颜色',
    'Fill color': '填充颜色',
    'Line color': '线条颜色',
    'Fill colors': '填充色',
    'Outline colors': '轮廓色',
    'Line spacing': '行距',
    'Paragraph spacing': '段落间距',
    Alignment: '对齐',
    'Align left': '左对齐',
    'Align center': '居中对齐',
    'Align right': '右对齐',
    Justify: '两端对齐',
    'Vertical alignment': '垂直对齐',
    'Page setup': '页面设置',
    'Page size': '纸张大小',
    'Paper size': '纸张大小',
    'Page number': '页码',
    'Page numbers': '页码',
    'Number format': '数字格式',
    'Number of columns': '列数',
    'Column widths': '列宽',
    'Special characters': '特殊字符',
    'Find text or tools': '查找文本或工具',
  };

  /** 每个应用自己那一部分。键同样是逐字对齐的英文原文。 */
  const BY_APP = {
    /* ---------------------------------------------------------- 文档 */
    documents: {
      'Untitled document': '无标题文档',
      'New document': '新建文档',
      'Document pages': '文档页面',
      'This document is read-only.': '本文档为只读。',
      'This document is read only.': '本文档为只读。',
      'This document is open read-only.': '本文档以只读方式打开。',
      'You can only view this shared document.': '这份共享文档你只能查看。',
      'The document is not open.': '文档没有打开。',
      'This document has been deleted': '本文档已被删除',
      'The HWPX XML is damaged.': 'HWPX 文件已损坏。',
      'The content could not be imported': '内容无法导入',
      'That comment no longer exists.': '那条批注已不存在。',
      'Put the cursor in a table first.': '请先把光标放进表格里。',
      'Start of document': '文档开头',
      'Start at': '起始于',
      'Apply to': '应用于',
      'Whole document': '整篇文档',
      'Body text': '正文',
      'Special indent': '特殊缩进',
      'Tab leader': '制表符前导符',
      'Table of Authorities': '引文目录',
      'Outline level': '大纲级别',
      'Stars and Banners': '星形与横幅',
      'All borders': '全部边框',
      'Edit drawing text': '编辑绘图文字',
      'Bring to Front': '置于顶层',
      'Send to Back': '置于底层',
      'In Line with Text': '嵌入型',
      'In Front of Text': '浮于文字上方',
      'Add to Dictionary': '加入词典',
      'Mark as decorative': '标记为装饰性',
      'Set as Default': '设为默认',
      'Characters (with spaces)': '字符数（含空格）',
      'Print preview': '打印预览',
      'Sort by': '排序依据',
      'Sign in with Puter to continue.': '请登录后继续。',
      'Sign in to Puter': '登录',
      'Your Puter AI allowance has run out for now.': 'AI 用量已用完。',
    },

    /* ---------------------------------------------------------- PDF */
    pdf: {
      'Organize pages': '整理页面',
      'Rotate pages': '旋转页面',
      'Rotate clockwise': '顺时针旋转',
      'Rotate counterclockwise': '逆时针旋转',
      'Rotate all pages': '旋转所有页面',
      'Crop pages': '裁剪页面',
      'Extract pages': '提取页面',
      'Insert pages': '插入页面',
      'Combine files': '合并文件',
      'Add page numbers': '添加页码',
      'Bates numbering': 'Bates 编号',
      'Add watermark': '添加水印',
      'Enter the watermark text.': '输入水印文字。',
      'Remove password': '移除密码',
      'Fill color': '填充颜色',
      'Stroke width': '线条粗细',
      'Add text': '添加文字',
      'Edit text': '编辑文字',
      'Text is locked for this note.': '这条注释的文字已锁定。',
      'Add link': '添加链接',
      'Remove link': '移除链接',
      'Remove attachment?': '移除附件？',
      'Find in PDF': '在 PDF 中查找',
      'Find text & redact': '查找并涂黑',
      'Select an area to redact.': '选择要涂黑的区域。',
      'Select text or an area to mark.': '选择要标记的文字或区域。',
      'Highlight selection': '高亮所选',
      'Recognize text': '识别文字',
      'Local workspace': '本机工作区',
      'Save as a new file': '另存为新文件',
      'Choose an option': '选择一个选项',
      'Please wait for the current edit to finish.': '请等当前编辑完成。',
      'This PDF has no certificate signatures.': '这份 PDF 没有证书签名。',
      'This attachment could not be read.': '这个附件无法读取。',
      'Choose a valid color.': '请选择一个有效的颜色。',
      'All tools': '全部工具',
      'Compare files': '比较文件',
      'Print production': '印前处理',
      'Pages panel': '页面面板',
      'Page cropped.': '页面已裁剪。',
      'Page duplicated.': '页面已复制。',
      'Link removed.': '链接已移除。',
      'Puter user': '当前账号',
      'Sign in to save': '登录后保存',
      'Choose a supported text style.': '请选择支持的文本样式。',
      'Choose one of the available form options.': '请从可用的表单选项里选一个。',
      'That widget does not exist.': '那个表单控件不存在。',
      'Go to linked page': '跳到链接页面',
    },

    /* ---------------------------------------------------------- 笔记 */
    notes: {
      'Opening your notebooks...': '正在打开你的笔记本…',
      "Couldn't open your notebooks": '无法打开你的笔记本',
      "Couldn't sign in. Try again.": '登录失败，请重试。',
      'Check your connection and try again.': '检查网络后重试。',
      'All changes saved': '所有更改已保存',
      'Save failed': '保存失败',
      'Opening shared page...': '正在打开共享页面…',
      'Shared page': '共享页面',
      "This link doesn't work": '这个链接打不开',
      'This link has expired or was removed': '这个链接已过期或被移除',
      'Add section': '添加分区',
      'Add page': '添加页面',
      'Note container': '笔记容器',
      'Copy Link to Page': '复制页面链接',
      'Link copied': '链接已复制',
      'Move or Copy...': '移动或复制…',
      'Drag to move this note container': '拖动以移动这个笔记框',
      'Drag to change the width': '拖动以改变宽度',
      'Bottom navigation': '底部导航',
      'Back to pages': '返回页面',
      'Back to sections': '返回分区',
      'Page canvas': '页面画布',
      'Page title': '页面标题',
      'Page date': '页面日期',
      'Page time': '页面时间',
      'No such notebook': '没有这个笔记本',
      'No such section': '没有这个分区',
      'Read aloud': '朗读',
      'Pause recording': '暂停录音',
      'Voice speed': '语音速度',
      'Saved as files in your own Puter cloud': '已保存为你自己的文件',
    },

    /* ---------------------------------------------------------- 演示 */
    presentation: {
      'Untitled presentation': '无标题演示文稿',
      'New presentation': '新建演示文稿',
      'Untitled slide': '无标题幻灯片',
      'New slide': '新建幻灯片',
      'Next slide': '下一张',
      'Previous slide': '上一张',
      'All slides': '所有幻灯片',
      'See all slides': '查看所有幻灯片',
      'Slide size': '幻灯片大小',
      'Slide numbers': '幻灯片编号',
      'Speaker notes': '演讲者备注',
      'No notes for this slide.': '这张幻灯片没有备注。',
      'Notes pages': '备注页',
      'Slides per page': '每页幻灯片数',
      'Grid and Guides': '网格和参考线',
      'Date and time': '日期和时间',
      'Move up': '上移',
      'Move down': '下移',
      'Replace with': '替换为',
      'Web address': '网址',
      'Edit link': '编辑链接',
      'Fill colors': '填充色',
      'Outline colors': '轮廓色',
      'Background styles': '背景样式',
      'Theme colors': '主题颜色',
      'Gradient stops': '渐变光圈',
      'Numbering styles': '编号样式',
      'Effect options': '效果选项',
      'Show empty cells as': '空单元格显示为',
      'Collapse the ribbon': '折叠功能区',
      'Open with': '打开方式',
      'Open from Puter': '从云端打开',
      'Save to Puter': '保存到云端',
      'New comment': '新建批注',
      'New chat': '新建对话',
      'Laser pointer': '激光笔',
      'Pointer and ink tools': '指针与墨迹工具',
      'Pause the timer': '暂停计时',
      'Custom show': '自定义放映',
      'AI is not available here.': '这里不支持 AI。',
      'The AI did not answer.': 'AI 没有作答。',
      'The assistant is still answering.': '助手还在作答。',
      'Try again': '重试',
      'The PPTX archive is damaged.': 'PPTX 文件已损坏。',
      'PowerPoint file downloaded.': 'PowerPoint 文件已下载。',
      'Back to presentations': '返回演示文稿',
      'Keyboard shortcuts': '键盘快捷键',
      'That slide is no longer there.': '那张幻灯片已不存在。',
    },

    /* ---------------------------------------------------------- 白板 */
    whiteboard: {
      'Untitled board': '无标题画布',
      'This board is read-only.': '这块画布为只读。',
      'Sticky note': '便签',
      'Sticky notes': '便签',
      'Bulk sticky notes': '批量便签',
      'Cluster sticky notes': '聚合便签',
      'Mind map': '思维导图',
      'Table cells': '表格单元格',
      'Add table': '添加表格',
      'Add link': '添加链接',
      'Object link': '对象链接',
      'Insert or edit text link': '插入或编辑文字链接',
      'Enter a valid http or https link.': '请输入有效的 http 或 https 链接。',
      'Open link': '打开链接',
      'Open in new tab': '在新标签页打开',
      'Share board': '分享画布',
      'Board edit': '编辑画布',
      'Can edit': '可编辑',
      'Can view': '可查看',
      'Select objects first.': '请先选择对象。',
      'Select one object first.': '请先选择一个对象。',
      'Select one image.': '请选择一张图片。',
      'Confirm delete': '确认删除',
      'Delete selection': '删除所选',
      'Duplicate selection': '复制所选',
      'Resize selection': '调整所选大小',
      'Copy as image': '复制为图片',
      'Crop image': '裁剪图片',
      'Replace image': '替换图片',
      'Save as reusable content': '保存为可复用内容',
      'Import document': '导入文档',
      'Find on board': '在画布中查找',
      'Help and training': '帮助与教程',
      'Send feedback': '反馈',
      'Save changes': '保存更改',
      'Not saved': '未保存',
      'No boards found': '没有找到画布',
      'Show more boards': '显示更多画布',
      'Last activity': '最近活动',
      'Hidden by the facilitator': '已被主持人隐藏',
      'Stop following': '停止跟随',
      'Previous page': '上一页',
      'Next page': '下一页',
      'Add comment': '添加批注',
      'Add yours': '添加你的',
      'Untitled task': '无标题任务',
      'Dot vote': '点投票',
      'Choose at least one frame.': '请至少选择一个画框。',
      'Frames and navigation': '画框与导航',
      'Board objects': '画布对象',
      'More options': '更多选项',
    },
  };

  /**
   * 「只读打开」的说明与特性名 —— 来自 documents 的 preview-notice.js。
   *
   * .docx 里有编辑器还不能无损保存的内容（文本框、图表、修订记录……）时，
   * 上游会**故意**只读打开：宁可不能改，也不能保存一次就把那些内容毁掉。
   * 这是好设计，但界面上只有一行英文小字，用户看到的是"打开了却改不了"。
   * 这几条把它翻成人话，配合宿主（PortedAppFrame）的中文横幅一起出现。
   */
  const READONLY = {
    'Some features are shown approximately. This document is read-only; downloads keep the original file.':
      '部分内容以近似方式显示。这份文档以只读方式打开；下载下来的是原始文件。',
    'This document is read-only; downloads keep the original file.':
      '这份文档以只读方式打开；下载下来的是原始文件。',
    'Unsupported features detected': '暂不支持的内容',
    'The viewer could not identify the feature that prevented a complete preview.':
      '预览器没能认出是哪一项内容阻止了完整预览。',
    // preview-notice.js 的 names 表（逐条对照）
    'Hidden text': '隐藏文字',
    'Display equations': '独立公式',
    'Tracked insertions': '修订（插入的文字）',
    'Tracked deletions': '修订（删除的文字）',
    'Tracked moved text': '修订（移动的文字）',
    'Tracked text-formatting changes': '修订（字符格式）',
    'Tracked paragraph-formatting changes': '修订（段落格式）',
    'Tracked table-row insertions': '修订（插入的表格行）',
    'Tracked table-row deletions': '修订（删除的表格行）',
    'Right-to-left columns or line numbers': '从右到左的分栏或行号',
    'Right-to-left table layout': '从右到左的表格布局',
    'Right-to-left gutters or vertical page text': '从右到左的页边距线或竖排文字',
    'Unsupported header or footer blocks': '暂不支持的页眉/页脚块',
    'Mirrored page margins': '对称页边距',
    'Page border styles': '页面边框样式',
    'Paragraph border styles': '段落边框样式',
    'Text fitted to table-cell width': '按单元格宽度缩放的文字',
    'Spacing between table cells': '表格单元格间距',
    'ANSI font kerning compatibility': 'ANSI 字距兼容',
    'First-line spacing compatibility': '首行间距兼容',
    'Top-of-page spacing compatibility': '页首间距兼容',
    'Last-line spacing compatibility': '页尾间距兼容',
  };

  const dict = Object.assign(Object.create(null), COMMON, BY_APP[APP] ?? {}, READONLY);

  /**
   * 带插值的文案：`3 pages`、`Save to 报告.docx` 这类拼出来的句子。
   *
   * 只用最保守的几条 —— 一条正则的收益远小于误伤数据内容的风险。
   */
  const PATTERNS = [
    [/^(\d+) pages?$/i, '$1 页'],
    [/^(\d+) slides?$/i, '$1 张幻灯片'],
    [/^Page (\d+)$/i, '第 $1 页'],
    [/^Page (\d+) of (\d+)$/i, '第 $1 页，共 $2 页'],
    [/^(\d+) results?$/i, '$1 个结果'],
    [/^(\d+) files? selected$/i, '已选 $1 个文件'],
    [/^(\d+) objects? selected$/i, '已选 $1 个对象'],
    [/^Unsupported features detected \((\d+)\)$/i, '检测到 $1 项暂不支持的内容'],
    [/^Fonts unavailable in pictures \((\d+)\)$/i, '有 $1 种字体在图片里不可用'],
  ];

  /* -------------------------------------------------------------- 引擎 */

  /**
   * 这些标签里的文本一律不碰。
   *
   * `TD` / `TH` 也要在这里：文档里的表格、白板的表格单元格会渲染成真正的
   * `<td>`，里面的字是**用户数据**。曾经漏掉过一次，于是表格里一个写着
   * "Page 3" 的单元格被换成了"第 3 页"—— 界面上一看就是数据被改了。
   * 宁可少翻几个用表格排版的对话框，也不能碰数据。
   */
  const SKIP_TAGS = new Set([
    'SCRIPT',
    'STYLE',
    'TEXTAREA',
    'CODE',
    'PRE',
    'CANVAS',
    'SVG',
    'KBD',
    'SAMP',
    'TD',
    'TH',
  ]);

  /**
   * 用户内容区域的判定。这是第 2 条红线：
   *
   * `contenteditable` 是文档正文/单元格/便签的通用标记；`role=grid|textbox`
   * 是表格与编辑区的语义标记；`aria-rowindex` 是表格行。宁可漏翻一个菜单项，
   * 也不能把用户写的一句话换成中文。
   */
  const SKIP_SELECTOR =
    '[contenteditable=""],[contenteditable="true"],input,textarea,canvas,svg,' +
    '[role="grid"],[role="textbox"],[role="treegrid"],[aria-rowindex],' +
    '[data-zh-skip],.cell,.spreadsheet,.editor-surface';

  const ATTRS = ['title', 'placeholder', 'aria-label', 'alt', 'data-tip'];

  function lookup(text) {
    const hit = dict[text];
    if (hit) return hit;
    for (const [re, to] of PATTERNS) {
      if (re.test(text)) return text.replace(re, to);
    }
    return null;
  }

  function inSkipped(el) {
    for (let node = el; node && node !== document.body; node = node.parentElement) {
      if (node.nodeType !== 1) continue;
      if (SKIP_TAGS.has(node.tagName)) return true;
      if (node.isContentEditable) return true;
      if (node.matches?.(SKIP_SELECTOR)) return true;
    }
    return false;
  }

  function translateTextNode(node) {
    const raw = node.nodeValue;
    if (!raw) return;
    const text = raw.trim();
    if (!text || !/[A-Za-z]/.test(text)) return;
    const hit = lookup(text);
    if (hit === null) return;
    // 保留原有的前后空白：很多布局靠它撑开间距。
    node.nodeValue = raw.replace(text, hit);
  }

  function translateAttrs(el) {
    for (const name of ATTRS) {
      const value = el.getAttribute(name);
      if (!value) continue;
      const hit = lookup(value.trim());
      if (hit === null) continue;
      el.setAttribute(name, hit);
    }
  }

  function walk(root) {
    if (!root) return;
    if (root.nodeType === 3) {
      if (root.parentElement && !inSkipped(root.parentElement)) translateTextNode(root);
      return;
    }
    if (root.nodeType !== 1) return;
    const el = root;
    if (SKIP_TAGS.has(el.tagName) || el.isContentEditable) return;
    translateAttrs(el);
    if (el.matches?.(SKIP_SELECTOR)) {
      // 区域本身是用户内容：它自己的属性可以翻（比如 placeholder），
      // 但里面的文字一个都不碰。
      return;
    }
    for (let child = el.firstChild; child; child = child.nextSibling) walk(child);
  }

  /** 变更合并到一帧里做：大应用一次渲染几百个节点，逐个翻译会明显卡顿。 */
  let queued = false;
  const pending = new Set();

  function flush() {
    queued = false;
    for (const node of pending) {
      if (!node.isConnected) continue;
      if (node.nodeType === 3) {
        if (node.parentElement && !inSkipped(node.parentElement)) translateTextNode(node);
      } else if (node.nodeType === 1) {
        if (!SKIP_TAGS.has(node.tagName)) translateAttrs(node);
        walk(node);
      }
    }
    pending.clear();
  }

  function schedule(node) {
    pending.add(node);
    if (queued) return;
    queued = true;
    requestAnimationFrame(flush);
  }

  const observer = new MutationObserver((records) => {
    for (const rec of records) {
      if (rec.type === 'childList') {
        for (const node of rec.addedNodes) schedule(node);
      } else if (rec.type === 'characterData') {
        schedule(rec.target);
      } else if (rec.type === 'attributes' && rec.target.nodeType === 1) {
        schedule(rec.target);
      }
    }
  });

  /** 首屏：整棵树翻一遍，然后开始跟踪动态渲染出来的部分。 */
  function start() {
    walk(document.body);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ATTRS,
    });
    // 标题栏常被应用自己反复覆盖（`setWindowTitle`），最后再压一次。
    window.addEventListener('club:title', () => walk(document.body));
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
