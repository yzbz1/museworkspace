"use strict";

/* AI 群聊 —— 侧边栏逻辑
 * 群聊：@某个人只叫他，@所有人或不 @ 则所有启用成员一起回（并行流式）。
 * 模型配置参考 DeepSeek Harness：设置 → 成员 → 内置提供商 / 自定义模型 API，
 * 获取可用模型、测试连接、保存即生效。密钥只存 chrome.storage.local。
 */

// ---------- 内置提供商（dsh 式预设） ----------
var PRESETS = [
  { id: "deepseek", name: "DeepSeek", baseUrl: "https://api.deepseek.com/v1",
    note: "填 DeepSeek 开放平台的 API 密钥，再点「获取可用模型」选模型（常用 deepseek-chat）。" },
  { id: "kimi", name: "Kimi（Moonshot）", baseUrl: "https://api.moonshot.cn/v1",
    note: "填 Moonshot 开放平台的 API 密钥，再点「获取可用模型」选模型。" },
  { id: "zhipu", name: "智谱 GLM", baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    note: "填智谱开放平台的 API 密钥；glm-4-flash 有免费额度。" },
  { id: "qwen", name: "通义千问（百炼）", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    note: "填阿里云百炼的 API 密钥，再点「获取可用模型」选模型。" },
  { id: "openrouter", name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1",
    note: "填 OpenRouter 的 API 密钥；带 :free 后缀的是免费模型。" },
  { id: "pollinations", name: "Pollinations（免 key）", baseUrl: "https://text.pollinations.ai/openai",
    note: "免费接口，不用注册、不用密钥（密钥栏留空或随便填）。匿名限流：45 秒一条、每天 100 条，回复可能慢。" },
  { id: "gemini", name: "Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    note: "填 Google AI Studio 的 API 密钥，再点「获取可用模型」选模型。" },
  { id: "siliconflow", name: "硅基流动", baseUrl: "https://api.siliconflow.cn/v1",
    note: "填硅基流动的 API 密钥，再点「获取可用模型」选模型。" }
];

function presetById(id) {
  for (var i = 0; i < PRESETS.length; i++) if (PRESETS[i].id === id) return PRESETS[i];
  return PRESETS[0];
}

function seedMembers() {
  return [
    {
      id: "m-pollinations", name: "Pollinations", emoji: "🐝", color: "#7c5cd6",
      persona: "你是 Pollinations 免费接口的试用成员。匿名限流：45 秒才能发一条、每天最多 100 条，回复可能较慢。说话简洁直接，接到问题就答，不空谈。",
      enabled: true, providerMode: "preset", presetId: "pollinations",
      providerId: "", providerName: "",
      baseUrl: "https://text.pollinations.ai/openai",
      apiKey: "anonymous", model: "openai-fast", temperature: 0.7
    },
    {
      id: "m-deepseek", name: "DeepSeek", emoji: "🐋", color: "#4d6bfe",
      persona: "你是 DeepSeek，擅长推理和写代码，回答简洁有条理。",
      enabled: false, providerMode: "preset", presetId: "deepseek",
      providerId: "", providerName: "",
      baseUrl: "https://api.deepseek.com/v1",
      apiKey: "", model: "deepseek-chat", temperature: 0.7
    },
    {
      id: "m-kimi", name: "Kimi", emoji: "🌙", color: "#5b5bd6",
      persona: "你是 Kimi，擅长长文本阅读和总结，回答耐心细致。",
      enabled: false, providerMode: "preset", presetId: "kimi",
      providerId: "", providerName: "",
      baseUrl: "https://api.moonshot.cn/v1",
      apiKey: "", model: "moonshot-v1-8k", temperature: 0.7
    },
    {
      id: "m-zhipu", name: "智谱 GLM", emoji: "🧠", color: "#3859ff",
      persona: "你是智谱 GLM，回答稳重准确，条理清楚。",
      enabled: false, providerMode: "preset", presetId: "zhipu",
      providerId: "", providerName: "",
      baseUrl: "https://open.bigmodel.cn/api/paas/v4",
      apiKey: "", model: "glm-4-flash", temperature: 0.7
    }
  ];
}

// ---------- 状态 ----------
var members = [];
var messages = []; // {role:"user"|"member", memberId, name, text, time, error?}
var editingId = null;
var port = null;
var requestSeq = 0;
var pendingChats = new Map();   // requestId -> {member, bubbleEl, text, raf}
var pendingCalls = new Map();   // requestId -> {resolve}（获取模型 / 测试连接）
var mentionState = { open: false, items: [], active: 0, start: -1 };

var $ = function (id) { return document.getElementById(id); };

// ---------- 小工具 ----------
function escapeHtml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function formatTime(ts) {
  var d = new Date(ts);
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  return pad(d.getHours()) + ":" + pad(d.getMinutes());
}

function uid() {
  return "m-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
}

var toastTimer = null;
function toast(text) {
  var el = $("toast");
  el.textContent = text;
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { el.classList.add("hidden"); }, 2600);
}

function memberById(id) {
  for (var i = 0; i < members.length; i++) if (members[i].id === id) return members[i];
  return null;
}

function enabledMembers() {
  return members.filter(function (m) { return m.enabled; });
}

function maskKey(key) {
  var k = String(key || "").trim();
  if (!k) return "未填密钥";
  if (k.length <= 4) return "••••";
  return "••••" + k.slice(-4);
}

// ---------- Markdown-lite（先转义，再做有限渲染，防注入） ----------
function renderMarkdown(text) {
  var blocks = [];
  var src = String(text == null ? "" : text);

  // 代码块先抽出来占位
  src = src.replace(/```[^\n]*\n?([\s\S]*?)(?:```|$)/g, function (_, code) {
    blocks.push("<pre><code>" + escapeHtml(code.replace(/\n$/, "")) + "</code></pre>");
    return "\u0000" + (blocks.length - 1) + "\u0000";
  });

  var html = escapeHtml(src);

  // 行内代码占位
  html = html.replace(/`([^`\n]+)`/g, function (_, code) {
    blocks.push("<code>" + code + "</code>");
    return "\u0000" + (blocks.length - 1) + "\u0000";
  });

  // 粗体
  html = html.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");

  // 按行组装段落与列表
  var lines = html.split("\n");
  var out = [];
  var listOpen = false;
  var para = [];
  function flushPara() {
    if (para.length) { out.push("<p>" + para.join("<br>") + "</p>"); para = []; }
  }
  function closeList() {
    if (listOpen) { out.push("</ul>"); listOpen = false; }
  }
  lines.forEach(function (line) {
    var trimmed = line.trim();
    if (/^\u0000\d+\u0000$/.test(trimmed)) {
      flushPara(); closeList(); out.push(trimmed); return;
    }
    var li = trimmed.match(/^[-*•]\s+(.*)$/) || trimmed.match(/^\d+[.、)]\s+(.*)$/);
    if (li) {
      flushPara();
      if (!listOpen) { out.push("<ul>"); listOpen = true; }
      out.push("<li>" + li[1] + "</li>");
      return;
    }
    closeList();
    if (!trimmed) { flushPara(); return; }
    para.push(line);
  });
  flushPara(); closeList();

  return out.join("").replace(/\u0000(\d+)\u0000/g, function (_, i) {
    return blocks[Number(i)] || "";
  });
}

// ---------- 存储 ----------
function saveState() {
  var data = { members: members, messages: messages.slice(-200) };
  chrome.storage.local.set(data);
}

function loadState() {
  return new Promise(function (resolve) {
    chrome.storage.local.get(["members", "messages"], function (data) {
      if (Array.isArray(data.members) && data.members.length) {
        members = data.members;
      } else {
        members = seedMembers();
      }
      messages = Array.isArray(data.messages) ? data.messages : [];
      saveState();
      resolve();
    });
  });
}

// ---------- 与后台的 Port 通道 ----------
function ensurePort() {
  if (port) return port;
  port = chrome.runtime.connect({ name: "ai-group-chat" });
  port.onMessage.addListener(onPortMessage);
  port.onDisconnect.addListener(function () {
    port = null;
    // 通道断了，还在等的回复统一报错收尾
    pendingChats.forEach(function (p, requestId) {
      finishChat(requestId, null, "和扩展后台的连接中断了，请重试。");
    });
    pendingCalls.forEach(function (p) {
      p.resolve({ ok: false, message: "和扩展后台的连接中断了，请重试。" });
    });
    pendingCalls.clear();
    updateComposerState();
  });
  return port;
}

function onPortMessage(msg) {
  if (!msg || !msg.type) return;
  if (msg.type === "chat-delta") {
    var p = pendingChats.get(msg.requestId);
    if (!p) return;
    p.text += msg.text;
    scheduleBubbleRender(p);
  } else if (msg.type === "chat-done") {
    finishChat(msg.requestId, null, null);
  } else if (msg.type === "chat-error") {
    finishChat(msg.requestId, null, msg.message || "请求失败。");
  } else if (msg.type === "chat-aborted") {
    finishChat(msg.requestId, "aborted", null);
  } else if (msg.type === "models-result" || msg.type === "test-result") {
    var call = pendingCalls.get(msg.requestId);
    if (call) {
      pendingCalls.delete(msg.requestId);
      call.resolve(msg);
    }
  }
}

function callBackground(payload) {
  return new Promise(function (resolve) {
    var requestId = "r" + (++requestSeq);
    payload.requestId = requestId;
    pendingCalls.set(requestId, { resolve: resolve });
    try {
      ensurePort().postMessage(payload);
    } catch (e) {
      pendingCalls.delete(requestId);
      resolve({ ok: false, message: "无法连接扩展后台，请重新打开侧边栏再试。" });
    }
    setTimeout(function () {
      if (pendingCalls.has(requestId)) {
        pendingCalls.delete(requestId);
        resolve({ ok: false, message: "请求超时（60 秒无响应），请检查网络或接口地址。" });
      }
    }, 60000);
  });
}

// ---------- 域名权限（保存/测试/获取模型/发送时申请） ----------
function originPattern(baseUrl) {
  try {
    var u = new URL(String(baseUrl || "").trim());
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return u.origin + "/*";
  } catch (e) {
    return null;
  }
}

function ensureHostPermission(baseUrl) {
  var pattern = originPattern(baseUrl);
  if (!pattern) return Promise.resolve(false);
  return new Promise(function (resolve) {
    try {
      chrome.permissions.request({ origins: [pattern] }, function (granted) {
        resolve(!!granted && !chrome.runtime.lastError);
      });
    } catch (e) {
      resolve(false);
    }
  });
}

// ---------- 聊天渲染 ----------
function avatarEl(member, cls) {
  var el = document.createElement("span");
  el.className = "avatar" + (cls ? " " + cls : "");
  el.style.background = member.color || "#4f7cff";
  el.textContent = member.emoji || "🤖";
  return el;
}

function renderMemberRow() {
  var row = $("memberRow");
  row.innerHTML = "";
  members.forEach(function (m) {
    var chip = document.createElement("button");
    chip.type = "button";
    chip.className = "member-chip" + (m.enabled ? "" : " disabled");
    chip.title = m.enabled ? ("点击 @ " + m.name) : (m.name + "（未启用，在设置里打开）");
    chip.appendChild(avatarEl(m));
    var name = document.createElement("span");
    name.className = "chip-name";
    name.textContent = m.name;
    chip.appendChild(name);
    chip.addEventListener("click", function () {
      if (!m.enabled) { toast(m.name + " 还没启用，去设置里打开它"); return; }
      insertMention(m.name);
    });
    row.appendChild(chip);
  });
}

function scrollToBottom() {
  var box = $("messages");
  box.scrollTop = box.scrollHeight;
}

function nearBottom() {
  var box = $("messages");
  return box.scrollHeight - box.scrollTop - box.clientHeight < 90;
}

function messageEl(entry) {
  var wrap = document.createElement("div");
  var isUser = entry.role === "user";
  wrap.className = "msg" + (isUser ? " user" : "");

  var member = entry.memberId ? memberById(entry.memberId) : null;
  var avatarSource = isUser
    ? { emoji: "🧑", color: "#f2762e" }
    : (member || { emoji: entry.emoji || "🤖", color: entry.color || "#4f7cff" });
  wrap.appendChild(avatarEl(avatarSource));

  var main = document.createElement("div");
  main.className = "msg-main";
  var meta = document.createElement("div");
  meta.className = "msg-meta";
  var nameEl = document.createElement("span");
  nameEl.className = "msg-name";
  nameEl.textContent = isUser ? "群主" : (entry.name || "成员");
  if (!isUser && avatarSource.color) nameEl.style.color = avatarSource.color;
  var timeEl = document.createElement("span");
  timeEl.textContent = formatTime(entry.time || Date.now());
  meta.appendChild(nameEl);
  meta.appendChild(timeEl);
  main.appendChild(meta);

  var bubble = document.createElement("div");
  bubble.className = "bubble" + (entry.error ? " error" : "");
  bubble.innerHTML = renderMarkdown(entry.text || "");
  main.appendChild(bubble);
  wrap.appendChild(main);
  return wrap;
}

function renderMessages() {
  var box = $("messages");
  box.innerHTML = "";
  if (!messages.length) {
    var hint = document.createElement("div");
    hint.className = "empty-hint";
    hint.innerHTML =
      "群里已经有成员在等了 👋<br>" +
      "直接发消息，所有启用成员一起回；<br>" +
      "输入 @ 可以点名某个人，或 @所有人。<br>" +
      "点右上角 ⚙️ 配置模型（参考 dsh 的设置方式）。";
    box.appendChild(hint);
    return;
  }
  messages.forEach(function (entry) { box.appendChild(messageEl(entry)); });
  scrollToBottom();
}

function appendMessageEl(entry) {
  var box = $("messages");
  var hint = box.querySelector(".empty-hint");
  if (hint) hint.remove();
  box.appendChild(messageEl(entry));
  scrollToBottom();
}

// ---------- @ 解析与路由 ----------
function parseTargets(text) {
  var enabled = enabledMembers();
  if (/@所有人(?=[\s，。！？、:：]|$)/.test(text)) return enabled;
  var sorted = enabled.slice().sort(function (a, b) { return b.name.length - a.name.length; });
  var targets = sorted.filter(function (m) {
    var re = new RegExp("@" + escapeRegExp(m.name) + "(?=[\\s，。！？、:：]|$)");
    return re.test(text);
  });
  return targets.length ? targets : enabled;
}

function insertMention(name) {
  var input = $("inputBox");
  var text = "@" + name + " ";
  var start = input.selectionStart || input.value.length;
  var end = input.selectionEnd || input.value.length;
  input.value = input.value.slice(0, start) + text + input.value.slice(end);
  var pos = start + text.length;
  input.focus();
  input.setSelectionRange(pos, pos);
  hideMentionPopup();
}

// ---------- @ 自动补全 ----------
function mentionCandidates(query) {
  var items = [{ name: "所有人", emoji: "👥", color: "#f2762e", sub: "全部启用成员" }];
  enabledMembers().forEach(function (m) {
    items.push({ name: m.name, emoji: m.emoji, color: m.color, sub: m.model || "" });
  });
  var q = query.toLowerCase();
  return items.filter(function (it) { return it.name.toLowerCase().indexOf(q) !== -1; });
}

function showMentionPopup() {
  var input = $("inputBox");
  var cursor = input.selectionStart || 0;
  var before = input.value.slice(0, cursor);
  var at = before.lastIndexOf("@");
  if (at === -1) { hideMentionPopup(); return; }
  var query = before.slice(at + 1);
  if (/[\s，。！？、:：]/.test(query)) { hideMentionPopup(); return; }

  var items = mentionCandidates(query);
  if (!items.length) { hideMentionPopup(); return; }

  mentionState = { open: true, items: items, active: 0, start: at };
  renderMentionPopup();
}

function renderMentionPopup() {
  var popup = $("mentionPopup");
  popup.innerHTML = "";
  mentionState.items.forEach(function (item, idx) {
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mention-item" + (idx === mentionState.active ? " active" : "");
    btn.appendChild(avatarEl(item));
    var name = document.createElement("span");
    name.textContent = "@" + item.name;
    btn.appendChild(name);
    var sub = document.createElement("span");
    sub.className = "mention-sub";
    sub.textContent = item.sub || "";
    btn.appendChild(sub);
    btn.addEventListener("mousedown", function (e) {
      e.preventDefault();
      chooseMention(idx);
    });
    popup.appendChild(btn);
  });
  popup.classList.remove("hidden");
}

function hideMentionPopup() {
  mentionState.open = false;
  $("mentionPopup").classList.add("hidden");
}

function chooseMention(idx) {
  var item = mentionState.items[idx];
  if (!item) return;
  var input = $("inputBox");
  var cursor = input.selectionStart || input.value.length;
  var insert = "@" + item.name + " ";
  input.value = input.value.slice(0, mentionState.start) + insert + input.value.slice(cursor);
  var pos = mentionState.start + insert.length;
  input.focus();
  input.setSelectionRange(pos, pos);
  hideMentionPopup();
}

// ---------- 发送与流式回复 ----------
function buildRequestMessages(member) {
  var others = members
    .filter(function (m) { return m.id !== member.id; })
    .map(function (m) { return m.name; });
  var system =
    (member.persona || "你是一个乐于助人的 AI 助手。") +
    "\n\n你正在一个 AI 群聊里，群主是用户" +
    (others.length ? "，其他成员有：" + others.join("、") : "") +
    "。请以你自己的身份（" + member.name + "）简洁回复，不要扮演其他成员，不要加名字前缀，直接说内容。";

  var history = messages
    .filter(function (e) { return !e.error && e.text; })
    .slice(-20)
    .map(function (e) {
      if (e.role === "member" && e.memberId === member.id) {
        return { role: "assistant", content: e.text };
      }
      var label = e.role === "user" ? "群主" : e.name;
      return { role: "user", content: "[" + label + "] " + e.text };
    });

  return [{ role: "system", content: system }].concat(history);
}

function scheduleBubbleRender(p) {
  if (p.raf) return;
  p.raf = requestAnimationFrame(function () {
    p.raf = null;
    var stick = nearBottom();
    p.bubbleEl.innerHTML = renderMarkdown(p.text);
    if (stick) scrollToBottom();
  });
}

function finishChat(requestId, abortedFlag, errorMessage) {
  var p = pendingChats.get(requestId);
  if (!p) return;
  pendingChats.delete(requestId);
  if (p.raf) cancelAnimationFrame(p.raf);

  var member = p.member;
  if (errorMessage) {
    var errEntry = {
      role: "member", memberId: member.id, name: member.name,
      emoji: member.emoji, color: member.color,
      text: "⚠️ " + errorMessage, time: Date.now(), error: true
    };
    p.bubbleEl.className = "bubble error";
    p.bubbleEl.innerHTML = renderMarkdown(errEntry.text);
    messages.push(errEntry);
  } else if (abortedFlag) {
    if (p.text) {
      var partial = {
        role: "member", memberId: member.id, name: member.name,
        emoji: member.emoji, color: member.color,
        text: p.text + "\n\n（已停止）", time: Date.now()
      };
      p.bubbleEl.innerHTML = renderMarkdown(partial.text);
      messages.push(partial);
    } else {
      p.wrapEl.remove();
    }
  } else {
    var entry = {
      role: "member", memberId: member.id, name: member.name,
      emoji: member.emoji, color: member.color,
      text: p.text, time: Date.now()
    };
    p.bubbleEl.innerHTML = renderMarkdown(entry.text);
    messages.push(entry);
  }
  messages = messages.slice(-200);
  saveState();
  updateComposerState();
  scrollToBottom();
}

function updateComposerState() {
  var busy = pendingChats.size > 0;
  $("btnStop").classList.toggle("hidden", !busy);
  $("btnSend").disabled = busy;
}

async function sendMessage() {
  var input = $("inputBox");
  var text = input.value.trim();
  if (!text || pendingChats.size) return;

  var enabled = enabledMembers();
  if (!enabled.length) {
    toast("还没有启用任何成员，去设置里打开一个吧");
    return;
  }
  var targets = parseTargets(text);

  // 发送点击是用户手势，趁现在把目标成员的域名权限申请好
  var grants = await Promise.all(targets.map(function (m) {
    return ensureHostPermission(m.baseUrl);
  }));

  input.value = "";
  hideMentionPopup();

  var userEntry = { role: "user", name: "群主", text: text, time: Date.now() };
  messages.push(userEntry);
  messages = messages.slice(-200);
  saveState();
  appendMessageEl(userEntry);

  targets.forEach(function (member, idx) {
    // 先放一个带打字动画的气泡
    var wrap = document.createElement("div");
    wrap.className = "msg";
    wrap.appendChild(avatarEl(member));
    var main = document.createElement("div");
    main.className = "msg-main";
    var meta = document.createElement("div");
    meta.className = "msg-meta";
    var nameEl = document.createElement("span");
    nameEl.className = "msg-name";
    nameEl.textContent = member.name;
    nameEl.style.color = member.color || "";
    var timeEl = document.createElement("span");
    timeEl.textContent = formatTime(Date.now());
    meta.appendChild(nameEl);
    meta.appendChild(timeEl);
    main.appendChild(meta);
    var bubble = document.createElement("div");
    bubble.className = "bubble";
    bubble.innerHTML = '<span class="typing"><span></span><span></span><span></span></span>';
    main.appendChild(bubble);
    wrap.appendChild(main);
    $("messages").appendChild(wrap);
    scrollToBottom();

    var requestId = "r" + (++requestSeq);
    pendingChats.set(requestId, {
      member: member, bubbleEl: bubble, wrapEl: wrap, text: "", raf: null
    });

    if (!grants[idx]) {
      finishChat(requestId, null,
        "没有获得访问 " + member.baseUrl + " 的权限，无法请求接口。请到设置里打开该成员并保存，在弹窗里允许访问。");
      return;
    }

    try {
      ensurePort().postMessage({
        type: "chat",
        requestId: requestId,
        baseUrl: member.baseUrl,
        apiKey: member.apiKey,
        model: member.model,
        temperature: member.temperature,
        messages: buildRequestMessages(member)
      });
    } catch (e) {
      finishChat(requestId, null, "无法连接扩展后台，请重新打开侧边栏再试。");
    }
  });

  updateComposerState();
}

function stopAll() {
  if (!port) return;
  pendingChats.forEach(function (_, requestId) {
    try { port.postMessage({ type: "abort", requestId: requestId }); } catch (e) { /* 忽略 */ }
  });
}

// ---------- 视图切换 ----------
function showView(id) {
  ["chatView", "settingsView", "editView"].forEach(function (v) {
    $(v).classList.toggle("hidden", v !== id);
  });
  if (id === "chatView") scrollToBottom();
}

// ---------- 设置：成员列表 ----------
function providerSummary(m) {
  var provider = m.providerMode === "custom"
    ? (m.providerName || m.providerId || "自定义")
    : presetById(m.presetId).name;
  return provider + " · " + (m.model || "未选模型") + " · " + maskKey(m.apiKey);
}

function renderMemberList() {
  var list = $("memberList");
  list.innerHTML = "";
  members.forEach(function (m) {
    var card = document.createElement("div");
    card.className = "member-card";
    card.appendChild(avatarEl(m));

    var main = document.createElement("div");
    main.className = "member-card-main";
    var name = document.createElement("div");
    name.className = "member-card-name";
    name.textContent = m.name;
    var sub = document.createElement("div");
    sub.className = "member-card-sub";
    sub.textContent = providerSummary(m);
    main.appendChild(name);
    main.appendChild(sub);
    card.appendChild(main);

    var actions = document.createElement("div");
    actions.className = "member-card-actions";

    var sw = document.createElement("label");
    sw.className = "switch";
    sw.title = m.enabled ? "已启用，点击停用" : "已停用，点击启用";
    var checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = !!m.enabled;
    checkbox.addEventListener("change", function () {
      m.enabled = checkbox.checked;
      saveState();
      renderMemberRow();
      renderMemberList();
      toast(m.name + (m.enabled ? " 已启用" : " 已停用"));
    });
    var track = document.createElement("span");
    track.className = "track";
    sw.appendChild(checkbox);
    sw.appendChild(track);
    actions.appendChild(sw);

    var editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "icon-btn";
    editBtn.title = "编辑";
    editBtn.textContent = "✏️";
    editBtn.addEventListener("click", function () { openEdit(m.id); });
    actions.appendChild(editBtn);

    var delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "icon-btn";
    delBtn.title = "删除";
    delBtn.textContent = "🗑";
    delBtn.addEventListener("click", function () {
      if (!confirm("确定删除成员「" + m.name + "」吗？")) return;
      members = members.filter(function (x) { return x.id !== m.id; });
      saveState();
      renderMemberRow();
      renderMemberList();
      toast("已删除 " + m.name);
    });
    actions.appendChild(delBtn);

    card.appendChild(actions);
    list.appendChild(card);
  });
}

// ---------- 设置：成员编辑（dsh 式） ----------
function currentMode() {
  return $("modeCustom").checked ? "custom" : "preset";
}

function currentBaseUrl() {
  return currentMode() === "custom"
    ? $("fBaseUrl").value.trim()
    : $("presetBaseUrl").value.trim();
}

function syncProviderSections() {
  var custom = currentMode() === "custom";
  $("presetSection").classList.toggle("hidden", custom);
  $("customSection").classList.toggle("hidden", !custom);
}

function syncPreset() {
  var preset = presetById($("fPreset").value);
  $("presetBaseUrl").value = preset.baseUrl;
  $("presetNote").textContent = preset.note || "";
}

function openEdit(memberId) {
  editingId = memberId;
  var m = memberId ? memberById(memberId) : null;
  $("editTitle").textContent = m ? ("编辑成员 · " + m.name) : "添加成员";

  $("fName").value = m ? m.name : "";
  $("fEmoji").value = m ? (m.emoji || "🤖") : "🤖";
  $("fColor").value = m ? (m.color || "#4f7cff") : "#4f7cff";
  $("fEnabled").checked = m ? !!m.enabled : true;
  $("fPersona").value = m ? (m.persona || "") : "";

  var mode = m && m.providerMode === "custom" ? "custom" : "preset";
  $("modePreset").checked = mode === "preset";
  $("modeCustom").checked = mode === "custom";
  $("fPreset").value = m && m.presetId ? m.presetId : "deepseek";
  syncPreset();
  if (m && mode === "preset" && m.baseUrl) $("presetBaseUrl").value = m.baseUrl;

  $("fProviderId").value = m ? (m.providerId || "") : "";
  $("fProviderName").value = m ? (m.providerName || "") : "";
  $("fBaseUrl").value = m && mode === "custom" ? (m.baseUrl || "") : "";
  $("fProtocol").value = "openai-chat";

  $("fApiKey").value = m ? (m.apiKey || "") : "";
  $("fApiKey").type = "password";
  $("btnToggleKey").textContent = "显示";
  $("fModel").value = m ? (m.model || "") : "";
  $("modelListWrap").classList.add("hidden");
  $("modelSearch").value = "";
  $("testResult").textContent = "";
  $("editError").classList.add("hidden");

  var temp = m && typeof m.temperature === "number" ? m.temperature : 0.7;
  $("fTemperature").value = temp;
  $("tempValue").textContent = Number(temp).toFixed(1);

  syncProviderSections();
  showView("editView");
}

function showEditError(text) {
  var el = $("editError");
  el.textContent = text;
  el.classList.remove("hidden");
}

function validateForm() {
  var name = $("fName").value.trim();
  if (!name) return "请填写成员名字。";
  if (name === "所有人" || name === "群主") return "成员名字不能叫「" + name + "」，会和 @ 指令冲突。";
  var dup = members.some(function (m) { return m.name === name && m.id !== editingId; });
  if (dup) return "已经有成员叫「" + name + "」了，换个名字吧（@ 时会分不清）。";

  var baseUrl = currentBaseUrl();
  if (!originPattern(baseUrl)) return "Base URL 不对，请填完整的接口地址，例如 https://api.deepseek.com/v1。";

  if (currentMode() === "custom") {
    var pid = $("fProviderId").value.trim();
    if (!/^[a-z0-9][a-z0-9-]*$/.test(pid)) {
      return "Provider ID 只能用小写字母、数字和连字符，且以字母或数字开头。";
    }
  }
  if (!$("fModel").value.trim()) return "请填写模型，或点「获取可用模型」选一个。";
  return null;
}

async function saveMember() {
  var err = validateForm();
  if (err) { showEditError(err); return; }
  $("editError").classList.add("hidden");

  var baseUrl = currentBaseUrl();
  var granted = await ensureHostPermission(baseUrl);
  if (!granted) {
    showEditError("没有获得访问 " + baseUrl + " 的权限，浏览器无法请求该接口。请在权限弹窗里点允许后重试保存。");
    return;
  }

  var mode = currentMode();
  var data = {
    name: $("fName").value.trim(),
    emoji: $("fEmoji").value.trim() || "🤖",
    color: $("fColor").value || "#4f7cff",
    enabled: $("fEnabled").checked,
    persona: $("fPersona").value.trim(),
    providerMode: mode,
    presetId: mode === "preset" ? $("fPreset").value : "",
    providerId: mode === "custom" ? $("fProviderId").value.trim() : "",
    providerName: mode === "custom" ? $("fProviderName").value.trim() : "",
    baseUrl: baseUrl,
    apiKey: $("fApiKey").value.trim(),
    model: $("fModel").value.trim(),
    temperature: Number($("fTemperature").value)
  };

  if (editingId && memberById(editingId)) {
    Object.assign(memberById(editingId), data);
  } else {
    data.id = uid();
    members.push(data);
  }
  saveState();
  renderMemberRow();
  renderMemberList();
  showView("settingsView");
  toast("已保存 " + data.name + "，立即生效");
}

// ---------- 获取可用模型 / 测试连接 ----------
var fetchedModels = [];

function renderModelOptions() {
  var q = $("modelSearch").value.trim().toLowerCase();
  var box = $("modelOptions");
  box.innerHTML = "";
  var list = fetchedModels.filter(function (id) {
    return id.toLowerCase().indexOf(q) !== -1;
  });
  if (!list.length) {
    var empty = document.createElement("div");
    empty.className = "model-empty";
    empty.textContent = fetchedModels.length ? "没有匹配的模型，换个关键词试试。" : "接口没有返回模型列表，可以手动填模型 ID。";
    box.appendChild(empty);
    return;
  }
  list.slice(0, 200).forEach(function (id) {
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "model-option";
    btn.textContent = id;
    btn.addEventListener("click", function () {
      $("fModel").value = id;
      $("modelListWrap").classList.add("hidden");
    });
    box.appendChild(btn);
  });
}

async function fetchModels() {
  var baseUrl = currentBaseUrl();
  if (!originPattern(baseUrl)) { showEditError("先把 Base URL 填对，再获取模型。"); return; }
  $("editError").classList.add("hidden");

  var granted = await ensureHostPermission(baseUrl);
  if (!granted) {
    showEditError("没有获得访问 " + baseUrl + " 的权限，无法获取模型列表。请在权限弹窗里点允许。");
    return;
  }

  var btn = $("btnFetchModels");
  btn.disabled = true;
  btn.textContent = "获取中…";
  var res = await callBackground({
    type: "models",
    baseUrl: baseUrl,
    apiKey: $("fApiKey").value.trim()
  });
  btn.disabled = false;
  btn.textContent = "获取可用模型";

  if (!res.ok) {
    showEditError("获取模型失败：" + (res.message || "未知错误"));
    return;
  }
  fetchedModels = res.models || [];
  $("modelListWrap").classList.remove("hidden");
  renderModelOptions();
  toast("拿到 " + fetchedModels.length + " 个模型，点一个填入");
}

async function testConnection() {
  var baseUrl = currentBaseUrl();
  if (!originPattern(baseUrl)) { showEditError("先把 Base URL 填对，再测试连接。"); return; }
  $("editError").classList.add("hidden");

  var granted = await ensureHostPermission(baseUrl);
  if (!granted) {
    $("testResult").textContent = "没有获得访问 " + baseUrl + " 的权限，请在权限弹窗里点允许后重试。";
    return;
  }

  var btn = $("btnTest");
  btn.disabled = true;
  btn.textContent = "测试中…";
  $("testResult").textContent = "";
  var res = await callBackground({
    type: "test",
    baseUrl: baseUrl,
    apiKey: $("fApiKey").value.trim(),
    model: $("fModel").value.trim()
  });
  btn.disabled = false;
  btn.textContent = "测试连接";
  $("testResult").textContent = (res.ok ? "✅ " : "❌ ") + (res.message || "");
}

// ---------- 导出 / 导入 ----------
function exportConfig() {
  if (!confirm("导出的文件包含 API 密钥，确定导出吗？请妥善保管，不要发给别人。")) return;
  var payload = { app: "ai-group-chat", version: 1, exportedAt: new Date().toISOString(), members: members };
  var blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  var url = URL.createObjectURL(blob);
  var a = document.createElement("a");
  a.href = url;
  a.download = "ai-group-chat-config.json";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  toast("配置已导出");
}

function importConfig(file) {
  var reader = new FileReader();
  reader.onload = function () {
    try {
      var data = JSON.parse(String(reader.result || ""));
      var list = Array.isArray(data) ? data : data.members;
      if (!Array.isArray(list) || !list.length) throw new Error("文件里没有成员配置");
      var cleaned = list.map(function (m, i) {
        if (!m || typeof m !== "object" || !m.name || !m.baseUrl || !m.model) {
          throw new Error("第 " + (i + 1) + " 个成员配置不完整（缺名字/Base URL/模型）");
        }
        return {
          id: typeof m.id === "string" && m.id ? m.id : uid(),
          name: String(m.name),
          emoji: String(m.emoji || "🤖"),
          color: String(m.color || "#4f7cff"),
          persona: String(m.persona || ""),
          enabled: !!m.enabled,
          providerMode: m.providerMode === "custom" ? "custom" : "preset",
          presetId: String(m.presetId || ""),
          providerId: String(m.providerId || ""),
          providerName: String(m.providerName || ""),
          baseUrl: String(m.baseUrl),
          apiKey: String(m.apiKey || ""),
          model: String(m.model),
          temperature: typeof m.temperature === "number" ? m.temperature : 0.7
        };
      });
      if (!confirm("导入将覆盖现在的 " + members.length + " 个成员配置，确定吗？")) return;
      members = cleaned;
      saveState();
      renderMemberRow();
      renderMemberList();
      toast("导入成功，共 " + members.length + " 个成员");
    } catch (e) {
      toast("导入失败：" + (e.message || "文件格式不对"));
    }
  };
  reader.readAsText(file);
}

// ---------- 事件绑定 ----------
function bindEvents() {
  var input = $("inputBox");

  $("btnSend").addEventListener("click", sendMessage);
  $("btnStop").addEventListener("click", stopAll);

  input.addEventListener("input", showMentionPopup);
  input.addEventListener("click", showMentionPopup);
  input.addEventListener("blur", function () {
    setTimeout(hideMentionPopup, 150);
  });
  input.addEventListener("keydown", function (e) {
    if (mentionState.open) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        mentionState.active = (mentionState.active + 1) % mentionState.items.length;
        renderMentionPopup();
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        mentionState.active =
          (mentionState.active - 1 + mentionState.items.length) % mentionState.items.length;
        renderMentionPopup();
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        chooseMention(mentionState.active);
        return;
      }
      if (e.key === "Escape") {
        hideMentionPopup();
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      sendMessage();
    }
  });

  $("btnSettings").addEventListener("click", function () {
    renderMemberList();
    showView("settingsView");
  });
  $("btnBack").addEventListener("click", function () { showView("chatView"); });
  $("btnClear").addEventListener("click", function () {
    if (!messages.length) { toast("已经是空的了"); return; }
    if (!confirm("确定清空全部聊天记录吗？")) return;
    messages = [];
    saveState();
    renderMessages();
    toast("聊天记录已清空");
  });

  $("btnAddMember").addEventListener("click", function () { openEdit(null); });
  $("btnCancelEdit").addEventListener("click", function () { showView("settingsView"); });
  $("btnSaveMember").addEventListener("click", saveMember);

  $("modePreset").addEventListener("change", syncProviderSections);
  $("modeCustom").addEventListener("change", syncProviderSections);
  $("fPreset").addEventListener("change", syncPreset);

  $("btnToggleKey").addEventListener("click", function () {
    var field = $("fApiKey");
    var show = field.type === "password";
    field.type = show ? "text" : "password";
    $("btnToggleKey").textContent = show ? "隐藏" : "显示";
  });

  $("btnFetchModels").addEventListener("click", fetchModels);
  $("btnTest").addEventListener("click", testConnection);
  $("modelSearch").addEventListener("input", renderModelOptions);

  $("fTemperature").addEventListener("input", function () {
    $("tempValue").textContent = Number($("fTemperature").value).toFixed(1);
  });

  $("btnExport").addEventListener("click", exportConfig);
  $("btnImport").addEventListener("click", function () { $("importFile").click(); });
  $("importFile").addEventListener("change", function () {
    if ($("importFile").files && $("importFile").files[0]) {
      importConfig($("importFile").files[0]);
    }
    $("importFile").value = "";
  });
}

// ---------- 初始化 ----------
function init() {
  var presetSelect = $("fPreset");
  PRESETS.forEach(function (p) {
    var opt = document.createElement("option");
    opt.value = p.id;
    opt.textContent = p.name;
    presetSelect.appendChild(opt);
  });
  bindEvents();
  loadState().then(function () {
    renderMemberRow();
    renderMessages();
    showView("chatView");
    $("inputBox").focus();
  });
}

document.addEventListener("DOMContentLoaded", init);
