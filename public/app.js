// 首页逻辑：表单提交、拖放上传、创建后显示访问链接与管理链接
var 拖放区 = document.getElementById('拖放区');
var 文件框 = document.getElementById('文件');
var 结果区 = document.getElementById('结果');

拖放区.addEventListener('dragover', function (e) { e.preventDefault(); 拖放区.classList.add('激活'); });
拖放区.addEventListener('dragleave', function () { 拖放区.classList.remove('激活'); });
拖放区.addEventListener('drop', function (e) {
  e.preventDefault(); 拖放区.classList.remove('激活');
  if (e.dataTransfer.files.length) {
    文件框.files = e.dataTransfer.files;
    document.getElementById('内容').value = '已选择文件：' + e.dataTransfer.files[0].name;
  }
});

document.getElementById('过期').addEventListener('change', function () {
  document.getElementById('自定义过期').style.display = this.value === 'custom' ? 'block' : 'none';
});

document.getElementById('表单').addEventListener('submit', async function (e) {
  e.preventDefault();
  结果区.innerHTML = '<p class="提示">正在上传……</p>';
  var 数据 = new FormData();
  var 文件 = 文件框.files[0];
  if (文件) { 数据.append('c', 文件, 文件.name); }
  else { 数据.append('c', document.getElementById('内容').value); }
  var 过期选择 = document.getElementById('过期');
  var 过期秒数;
  if (过期选择.value === 'custom') {
    var 数值 = parseFloat(document.getElementById('自定义数值').value);
    var 单位 = parseInt(document.getElementById('自定义单位').value, 10);
    if (!数值 || 数值 <= 0) { 结果区.innerHTML = '<div class="错误">自定义过期时间请填一个大于 0 的数字</div>'; return; }
    过期秒数 = Math.floor(数值 * 单位);
    if (过期秒数 < 60) { 结果区.innerHTML = '<div class="错误">过期时间最少 1 分钟</div>'; return; }
    if (过期秒数 > 7776000) { 结果区.innerHTML = '<div class="错误">过期时间最长 90 天</div>'; return; }
  } else {
    过期秒数 = parseInt(过期选择.value, 10);
  }
  数据.append('e', String(过期秒数));
  var 自定 = document.getElementById('自定义').value.trim();
  if (自定) { 数据.append('n', 自定); }
  var 访问 = document.getElementById('访问密码').value;
  if (访问) { 数据.append('password', 访问); }
  var 管理 = document.getElementById('管理密码').value;
  if (管理) { 数据.append('s', 管理); }
  var 语言 = document.getElementById('高亮语言').value;
  if (语言) { 数据.append('lang', 语言); }
  if (document.getElementById('跳转').checked) { 数据.append('redirect', '1'); }
  try {
    var 响应 = await fetch('/', { method: 'POST', body: 数据 });
    var 答复 = await 响应.json();
    if (!响应.ok) { 结果区.innerHTML = '<div class="错误">' + (答复.错误 || '创建失败') + '</div>'; return; }
    结果区.innerHTML = '<div class="成功">创建成功，链接如下（管理链接只显示这一次，请保存好）</div>'
      + 链接行('访问链接', 答复.url) + 链接行('管理链接', 答复.manageUrl);
  } catch (错误) {
    结果区.innerHTML = '<div class="错误">上传失败：' + 错误.message + '</div>';
  }
});

function 链接行(名称, 地址) {
  return '<div class="链接行"><span>' + 名称 + '</span><input type="text" readonly value="' + 地址 + '"><button type="button" onclick="复制链接(this)">复制</button></div>';
}

function 复制链接(按钮) {
  var 输入 = 按钮.parentElement.querySelector('input');
  输入.select();
  if (navigator.clipboard) { navigator.clipboard.writeText(输入.value); }
  else { document.execCommand('copy'); }
  按钮.textContent = '已复制';
}
