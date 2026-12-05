// 查看页 / 文章页 / 管理页逻辑：按地址栏的短链调 /m/ 元数据接口与原文接口取内容，再渲染。
// 地址形式（按上游）：原文 /raw/短链（或 /短链）、显示 /d/短链、文章 /a/短链、HTML 预览 /h/短链、
// 元数据 /m/短链、跳转 /u/短链、管理 /短链:管理密钥；格式切换用 ?format=xxx 写进地址栏方便分享。
(function () {
  var 应用 = document.getElementById('应用');
  var 路径 = window.location.pathname;
  var 查询 = new URLSearchParams(window.location.search);
  var 模式 = document.body.dataset.mode || '查看';
  var 短链 = (document.body.dataset.id || '').replace(/^~/, '');
  var 提示 = document.body.dataset.提示 || '';
  var 服务端语言 = document.body.dataset.lang || '';
  var 管理密钥 = '';
  var 是文章 = false;

  function 解析地址() {
    var 待解析 = 短链;
    if (!待解析) {
      if (查询.get('id')) { 待解析 = 查询.get('id'); }
      else {
        var 段 = 路径.split('/').filter(Boolean);
        if (段[0] === 'd' || 段[0] === 'a' || 段[0] === 'h' || 段[0] === 'raw') { 是文章 = 段[0] === 'a'; 待解析 = 段[1] || ''; }
        else if (段[0]) { 待解析 = 段[0]; }
      }
    }
    if (路径.indexOf('/a/') === 0) { 是文章 = true; }
    待解析 = (待解析 || '').replace(/^~/, '');
    var 冒号 = 待解析.indexOf(':');
    if (冒号 >= 0) { 管理密钥 = 待解析.slice(冒号 + 1); 待解析 = 待解析.slice(0, 冒号); }
    短链 = 待解析;
  }
  解析地址();
  if (模式 === '管理') { 管理密钥 = 管理密钥 || (路径.split(':')[1] || ''); }

  function 转义(文本) {
    return String(文本 == null ? '' : 文本).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function 密码参数(分隔符) {
    var 密码 = 查询.get('pwd') || 查询.get('password') || '';
    return 密码 ? (分隔符 || '?') + 'pwd=' + encodeURIComponent(密码) : '';
  }
  function 显示不存在() {
    应用.innerHTML = '<h1>内容不存在或已过期</h1><p class="sub">链接可能输错了，或者内容到期已被自动删除。</p><p><a href="/">返回首页，重新创建</a></p>';
  }
  function 显示密码表单(错误提示) {
    应用.innerHTML = '<h1>需要访问密码</h1><p class="sub">这条内容设置了访问密码，请输入密码后查看。</p>'
      + (错误提示 ? '<div class="错误">' + 转义(错误提示) + '</div>' : '')
      + '<div class="card"><label for="密码">访问密码</label><input type="password" id="密码">'
      + '<p><button type="button" id="密码按钮">查看</button></p></div><p><a href="/">返回首页</a></p>';
    document.getElementById('密码按钮').onclick = function () {
      var 密码 = document.getElementById('密码').value;
      if (!密码) { alert('请先输入访问密码'); return; }
      window.location.search = '?pwd=' + encodeURIComponent(密码);
    };
  }

  var 元数据 = null;
  var 原文 = null;
  var 当前格式 = '';
  var 可用格式 = [];

  function 文件扩展名() {
    var 名 = 元数据.文件名 || '';
    var 点 = 名.lastIndexOf('.');
    return 点 >= 0 ? 名.slice(点 + 1).toLowerCase() : '';
  }
  function 有效语言() {
    var 查询语言 = (查询.get('lang') || '').trim().toLowerCase();
    if (查询语言) return 查询语言;
    if (服务端语言) return 服务端语言;
    if (元数据 && (元数据.highlightLanguage || 元数据.lang)) return 元数据.highlightLanguage || 元数据.lang;
    var 映射 = { js: 'javascript', ts: 'typescript', py: 'python', rs: 'rust', md: 'markdown', json: 'json', html: 'html', css: 'css', go: 'go', java: 'java', sql: 'sql', sh: 'bash', yaml: 'yaml', yml: 'yaml', xml: 'xml', c: 'c', cpp: 'cpp', txt: 'plaintext' };
    return 映射[文件扩展名()] || '';
  }
  function 内容种类() {
    var 扩展名 = 文件扩展名();
    if (/^(png|jpe?g|gif|webp|avif|bmp)$/.test(扩展名)) return '图片';
    if (/^(mp3|wav|ogg|m4a)$/.test(扩展名)) return '音频';
    if (/^(mp4|webm|mov)$/.test(扩展名)) return '视频';
    if (扩展名 === 'pdf') return 'PDF';
    if (扩展名 === 'svg') return '图片';
    return '文本';
  }
  function 是媒体() {
    var 种类 = 内容种类();
    return 种类 === '图片' || 种类 === '音频' || 种类 === '视频' || 种类 === 'PDF';
  }
  function 是Markdown() {
    return 有效语言() === 'markdown' || 文件扩展名() === 'md' || 文件扩展名() === 'markdown';
  }
  function 是HTML() {
    return 有效语言() === 'html' || 文件扩展名() === 'html' || 文件扩展名() === 'htm';
  }

  function 计算可用格式() {
    if (元数据.类型 === '文件' && 原文 === null && !是媒体()) return ['raw'];
    if (是媒体()) return ['media', 'raw'];
    var 列表 = [];
    if (是Markdown()) 列表.push('markdown');
    if (是HTML()) 列表.push('html');
    列表.push('text', 'code', 'raw');
    return 列表;
  }
  function 格式名(格式) {
    return { text: '纯文本', code: '代码高亮', markdown: 'Markdown 渲染', html: 'HTML 渲染', media: '预览', raw: '原文' }[格式] || 格式;
  }

  async function 主流程() {
    if (模式 === '不存在' || !短链) { 显示不存在(); return; }
    if (模式 === '密码') { 显示密码表单(提示); return; }
    var 元响应 = await fetch('/m/' + 短链 + 密码参数());
    if (元响应.status === 404) { 显示不存在(); return; }
    if (元响应.status === 401) { 显示密码表单('访问密码错误，请重试'); return; }
    if (!元响应.ok) { 应用.innerHTML = '<div class="错误">加载失败，请稍后重试</div>'; return; }
    元数据 = await 元响应.json();
    var 是文件 = 元数据.类型 === '文件';
    var 是文本文件 = 是文件 && (/text|json|javascript|css|html|markdown/.test(元数据.文件名 || '') || (元数据.文件名 || '').match(/\.(txt|md|json|js|ts|css|html|xml|csv|log)$/i));
    if (!是媒体() && (!是文件 || 是文本文件 || 元数据.类型 === '文本' || 元数据.类型 === '链接')) {
      try {
        var 原响应 = await fetch('/raw/' + 短链 + 密码参数());
        if (原响应.ok) { 原文 = await 原响应.text(); }
      } catch (e) { 原文 = null; }
    }
    可用格式 = 计算可用格式();
    var 请求格式 = (查询.get('format') || '').trim();
    if (请求格式 && 可用格式.indexOf(请求格式) >= 0) { 当前格式 = 请求格式; }
    else if (是文章 || 模式 === '文章') { 当前格式 = 'markdown'; }
    else if (是媒体()) { 当前格式 = 'media'; }
    else if (是HTML()) { 当前格式 = 'code'; }
    else if (有效语言()) { 当前格式 = 'code'; }
    else { 当前格式 = 'text'; }
    if (可用格式.indexOf(当前格式) < 0) { 当前格式 = 可用格式[0]; }
    渲染();
  }

  function 切换格式(格式) {
    if (可用格式.indexOf(格式) < 0) return;
    if (格式 === 'raw') { window.open('/raw/' + 短链 + 密码参数(), '_blank'); return; }
    当前格式 = 格式;
    var 新查询 = new URLSearchParams(window.location.search);
    新查询.set('format', 格式);
    try { window.history.replaceState(null, '', window.location.pathname + '?' + 新查询.toString()); } catch (e) {}
    渲染内容区();
    刷新格式按钮();
  }

  function 格式切换栏() {
    var html = '<div class="格式切换">';
    可用格式.forEach(function (格式) {
      if (格式 === 'raw') {
        html += '<a class="格式按钮" href="/raw/' + 短链 + 密码参数() + '">原文</a>';
      } else {
        html += '<button type="button" class="格式按钮' + (格式 === 当前格式 ? ' 选中' : '') + '" data-format="' + 格式 + '">' + 格式名(格式) + '</button>';
      }
    });
    html += '<a class="格式按钮" href="/' + 短链 + '?a' + (密码参数() ? '&pwd=' + encodeURIComponent(查询.get('pwd') || 查询.get('password') || '') : '') + '">下载</a>';
    html += '</div>';
    return html;
  }
  function 刷新格式按钮() {
    var 按钮们 = 应用.querySelectorAll('.格式按钮[data-format]');
    for (var i = 0; i < 按钮们.length; i++) {
      if (按钮们[i].dataset.format === 当前格式) 按钮们[i].classList.add('选中');
      else 按钮们[i].classList.remove('选中');
    }
  }

  function 渲染内容区() {
    var 区 = document.getElementById('内容区');
    if (!区) return;
    var 语言 = 有效语言();
    if (当前格式 === 'media') {
      var 地址 = '/raw/' + 短链 + 密码参数();
      var 种类 = 内容种类();
      if (种类 === '图片') 区.innerHTML = '<img class="媒体预览" src="' + 地址 + '" alt="' + 转义(元数据.文件名 || 短链) + '">';
      else if (种类 === '音频') 区.innerHTML = '<audio class="媒体预览" controls src="' + 地址 + '"></audio>';
      else if (种类 === '视频') 区.innerHTML = '<video class="媒体预览" controls src="' + 地址 + '"></video>';
      else if (种类 === 'PDF') 区.innerHTML = '<iframe class="媒体预览框" src="' + 地址 + '"></iframe>';
      return;
    }
    if (原文 === null) {
      区.innerHTML = '<p>这是一个文件，点击下载查看。</p>';
      return;
    }
    if (原文.length > 500000) {
      区.innerHTML = '<p>内容较大，请用原文或下载查看。</p>';
      return;
    }
    if (当前格式 === 'markdown') {
      if (window.marked) {
        try { 区.innerHTML = '<div class="markdown正文">' + marked.parse(原文) + '</div>'; return; } catch (e) {}
      }
      区.innerHTML = '<pre>' + 转义(原文) + '</pre>';
      return;
    }
    if (当前格式 === 'html') {
      区.innerHTML = '<p class="提示">HTML 在沙箱 iframe 里渲染，不会拿到本站权限；完整预览见 <a href="/h/' + 短链 + '">/h/' + 短链 + '</a>。</p>'
        + '<iframe class="html渲染框" sandbox="allow-scripts allow-forms allow-popups allow-modals"></iframe>';
      var 框 = 区.querySelector('iframe');
      if (框) { 框.srcdoc = 原文; }
      return;
    }
    if (当前格式 === 'code') {
      区.innerHTML = '<pre id="内容块"><code id="代码块"' + (语言 ? ' class="language-' + 转义(语言) + '"' : '') + '>' + 转义(原文) + '</code></pre>';
      try {
        if (window.hljs) {
          var 块 = document.getElementById('代码块');
          if (块) { hljs.highlightElement(块); }
        }
      } catch (e) {}
      return;
    }
    区.innerHTML = '<pre id="内容块">' + 转义(原文) + '</pre>';
  }

  function 渲染() {
    var 标题 = 元数据.文件名 || ('内容 ' + 短链);
    var 工具栏 = '<div class="工具栏">'
      + '<button type="button" onclick="复制内容()">复制内容</button>'
      + '<a href="/raw/' + 短链 + 密码参数() + '"><button type="button" class="次要">查看原文</button></a>'
      + '<a href="/' + 短链 + '?a' + (密码参数() ? '&pwd=' + encodeURIComponent(查询.get('pwd') || '') : '') + '"><button type="button" class="次要">下载</button></a>'
      + '<a href="/d/' + 短链 + '"><button type="button" class="次要">显示页</button></a>'
      + '<a href="/a/' + 短链 + '"><button type="button" class="次要">渲染文章</button></a>'
      + '<a href="/h/' + 短链 + '"><button type="button" class="次要">HTML 预览</button></a>'
      + (元数据.类型 === '链接' ? '<a href="/u/' + 短链 + '"><button type="button" class="次要">打开跳转链接</button></a>' : '')
      + (管理密钥 ? '<button type="button" class="危险" onclick="删除内容()">删除</button>' : '')
      + '</div>';
    var 管理区 = '';
    if (模式 === '管理' && 管理密钥) {
      管理区 = '<div class="card"><h2 style="font-size:16px;margin:0 0 8px">管理这条内容</h2>'
        + '<label for="新内容">更新内容（会替换原内容，过期时间重新计算）</label><textarea id="新内容" placeholder="输入新内容"></textarea>'
        + '<div class="row"><div><label for="新过期">新的过期时间</label><select id="新过期">'
        + '<option value="600">10 分钟</option><option value="3600">1 小时</option><option value="86400">1 天</option>'
        + '<option value="604800" selected>7 天</option><option value="2592000">30 天</option><option value="7776000">90 天</option>'
        + '</select></div></div>'
        + '<p><button type="button" onclick="更新内容()">保存更新</button>　<button type="button" class="危险" onclick="删除内容()">删除这条内容</button></p>'
        + '<p class="提示">管理链接请妥善保存，丢失后无法找回，只能等内容过期。</p></div>';
    }
    应用.innerHTML = '<h1>' + 转义(标题) + '</h1>'
      + '<p class="元数据">大小：<b>' + 转义(元数据.大小) + ' 字节</b>　创建时间：<b>' + 转义(元数据.创建时间) + '</b>　过期时间：<b>' + 转义(元数据.过期时间) + '</b>'
      + (元数据.highlightLanguage ? '　语言：<b>' + 转义(元数据.highlightLanguage) + '</b>' : '')
      + (元数据.类型 === '链接' ? '　类型：<b>链接跳转</b>' : '') + '</p>'
      + 工具栏 + 格式切换栏()
      + '<div id="内容区"></div>'
      + 管理区
      + '<p><a href="/">返回首页</a></p>';
    var 按钮们 = 应用.querySelectorAll('.格式按钮[data-format]');
    for (var i = 0; i < 按钮们.length; i++) {
      (function (按钮) {
        按钮.onclick = function () { 切换格式(按钮.dataset.format); };
      })(按钮们[i]);
    }
    渲染内容区();
  }

  window.复制内容 = function () {
    if (原文 === null) { alert('这是文件，请下载查看'); return; }
    if (navigator.clipboard) { navigator.clipboard.writeText(原文).then(function () { alert('已复制'); }); }
    else {
      var 临 = document.createElement('textarea'); 临.value = 原文;
      document.body.appendChild(临); 临.select(); document.execCommand('copy'); 临.remove(); alert('已复制');
    }
  };
  window.删除内容 = function () {
    if (!confirm('确定要删除这条内容吗？删除后无法恢复。')) { return; }
    fetch('/' + 短链 + ':' + 管理密钥, { method: 'DELETE' }).then(function (r) { return r.json(); }).then(function (d) {
      if (d.成功) { alert('已删除'); window.location.href = '/'; } else { alert(d.错误 || '删除失败'); }
    });
  };
  window.更新内容 = function () {
    var 内容 = document.getElementById('新内容').value;
    if (!内容) { alert('请先输入新内容'); return; }
    var 数据 = new FormData();
    数据.append('c', 内容);
    数据.append('e', document.getElementById('新过期').value);
    fetch('/' + 短链 + ':' + 管理密钥, { method: 'PUT', body: 数据 }).then(function (r) { return r.json(); }).then(function (d) {
      if (d.成功) { alert('已更新'); window.location.reload(); } else { alert(d.错误 || '更新失败'); }
    });
  };

  主流程();
})();
