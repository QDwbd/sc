// 查看页 / 文章页 / 管理页逻辑：按地址栏的短链调 /m/ 元数据接口与原文接口取内容，再渲染。
// 地址形式：/d/短链、/a/短链、/短链、/短链:管理密钥、/view.html?id=短链
(function () {
  var 应用 = document.getElementById('应用');
  var 路径 = window.location.pathname;
  var 查询 = new URLSearchParams(window.location.search);
  var 模式 = document.body.dataset.mode || '查看';
  var 短链 = (document.body.dataset.id || '').replace(/^~/, '');
  var 提示 = document.body.dataset.提示 || '';
  var 管理密钥 = '';
  var 是文章 = false;

  function 解析地址() {
    var 待解析 = 短链;
    if (!待解析) {
      if (查询.get('id')) { 待解析 = 查询.get('id'); }
      else {
        var 段 = 路径.split('/').filter(Boolean);
        if (段[0] === 'd' || 段[0] === 'a') { 是文章 = 段[0] === 'a'; 待解析 = 段[1] || ''; }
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
  function 密码参数() {
    var 密码 = 查询.get('pwd') || 查询.get('password') || '';
    return 密码 ? '?pwd=' + encodeURIComponent(密码) : '';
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
    if (!是文件 || 是文本文件 || 元数据.类型 === '文本' || 元数据.类型 === '链接') {
      try {
        var 原响应 = await fetch('/' + 短链 + '?raw=1' + (密码参数() ? '&pwd=' + encodeURIComponent(查询.get('pwd') || 查询.get('password') || '') : ''));
        if (原响应.ok) { 原文 = await 原响应.text(); }
      } catch (e) { 原文 = null; }
    }
    渲染();
  }

  function 渲染() {
    var 标题 = 元数据.文件名 || ('内容 ' + 短链);
    var 工具栏 = '<div class="工具栏">'
      + '<button type="button" onclick="复制内容()">复制内容</button>'
      + '<a href="/' + 短链 + '?raw=1' + (密码参数() ? '&pwd=' + encodeURIComponent(查询.get('pwd') || '') : '') + '"><button type="button" class="次要">查看原文</button></a>'
      + '<a href="/' + 短链 + '?download=1"><button type="button" class="次要">下载</button></a>'
      + (是文章
        ? '<a href="/d/' + 短链 + '"><button type="button" class="次要">查看纯文本</button></a>'
        : '<a href="/a/' + 短链 + '"><button type="button" class="次要">渲染文章</button></a>')
      + (元数据.类型 === '链接' ? '<a href="/u/' + 短链 + '"><button type="button" class="次要">打开跳转链接</button></a>' : '')
      + (管理密钥 ? '<button type="button" class="危险" onclick="删除内容()">删除</button>' : '')
      + '</div>';
    var 内容区;
    if (元数据.类型 === '文件' && 原文 === null) {
      内容区 = '<p>这是一个文件，点击下载查看。</p>';
    } else if (原文 === null) {
      内容区 = '<p>内容读取失败，请稍后重试。</p>';
    } else if (原文.length > 500000) {
      内容区 = '<p>内容较大，请用原文或下载查看。</p>';
    } else if (是文章) {
      内容区 = '<div class="card"><div id="渲染区"><pre>' + 转义(原文) + '</pre></div></div>';
    } else {
      内容区 = '<pre id="内容块"><code id="代码块">' + 转义(原文) + '</code></pre>';
    }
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
      + (元数据.类型 === '链接' ? '　类型：<b>链接跳转</b>' : '') + '</p>'
      + 工具栏 + 内容区 + 管理区
      + '<p><a href="/">返回首页</a></p>';
    if (是文章 && window.marked) {
      try { document.getElementById('渲染区').innerHTML = marked.parse(原文); } catch (e) {}
    }
    try {
      if (!是文章 && window.hljs) {
        var 块 = document.getElementById('代码块');
        if (块) { hljs.highlightElement(块); }
      }
    } catch (e) {}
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
